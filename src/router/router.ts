/**
 * The model router (M02, spec §4): every model call in the factory goes through `Router.call`.
 *
 * pick -> send -> fall back on 429 / 5xx / timeout -> validate with Zod -> repair once on `fast` ->
 * if still invalid, the next model -> log. It never sleeps: a model that fails is skipped and the
 * next one in the pool is tried at once.
 *
 * Fast failover (hackathon: a dead model must not cost a minute per call):
 * - a model that times out or answers 5xx is marked down for `downMs` (default 5 min); every call
 *   skips it meanwhile, and uses it only when nothing else is left;
 * - while another model is left to try, an attempt waits at most `failoverTimeoutMs` (default 45 s;
 *   the slowest good call in the rehearsals took 59 s, most under 20 s); the last one gets the full
 *   timeout;
 * - output that is still invalid after the repair goes to the next model (up to
 *   `schemaModels`, default 3); each bad reply is kept in `logs/bad-output/`.
 *
 * Single-model mode (`registry.single`, FACTORY_MODEL_MODE=single) is the one exception to "never sleeps":
 * with nothing to fall back to, a failed call waits (SINGLE_RETRY_DELAYS_MS) and retries the same model,
 * which is never marked down; invalid output gets further rounds on it too.
 */
import { z } from "zod";
import type { StationName } from "../core/schemas.js";
import { estimateTokens, hasImages, stripUnsupported, type ChatMessage } from "./capabilities.js";
import { chat, ModelCallError, type ApiFormat, type ChatResult, type ChatToolCall } from "./client.js";
import { CLAUDE_CLI_BASE, claudeCliChat } from "./claude-cli.js";
import type { Budgets } from "./budgets.js";
import type { Cap, ModelEntry, ModelRegistry } from "./models.js";
import { pick, type PickOptions } from "./pick.js";
import type { RouterLog } from "./usage.js";
import { logModelExchange } from "../telemetry/index.js";

/** Every model in the pool is out of budget, has no key, or failed in this call. */
export class NoModelAvailable extends Error {
  constructor(
    readonly pool: string,
    readonly failures: readonly { model: string; reason: string }[] = [],
  ) {
    const why = failures.map((failure) => `${failure.model}: ${failure.reason}`).join("; ");
    super(`No model available in pool "${pool}"${why ? ` (${why})` : ""}`);
    this.name = "NoModelAvailable";
  }
}

/** The output was invalid after the repair retry. `raw` is the last output. */
export class SchemaError extends Error {
  constructor(
    message: string,
    readonly raw: string,
    readonly issues: readonly string[] = [],
  ) {
    super(message);
    this.name = "SchemaError";
  }
}

export interface CallOptions {
  pool: string;
  station: StationName;
  cardId?: string;
  messages: ChatMessage[];
  /** Family or families the model must not belong to. */
  notFamily?: string | readonly string[];
  /** Caps the model must have. Images in `messages` add `vision`. */
  needs?: readonly Cap[];
  /** Extra request fields (`tools`, `tool_choice`, `temperature`, `max_tokens` ...). Unsupported ones are stripped. */
  params?: Record<string, unknown>;
  timeoutMs?: number;
}

export interface CallResult<T> {
  output: T;
  /** The `<id>@<provider>` of the model that answered. */
  model: string;
  family: string;
  /** Tokens and wall-clock time, repair call included. */
  usage: { tokensIn: number; tokensOut: number; ms: number };
  /** Tool calls the model made, if any. */
  toolCalls: ChatToolCall[];
}

export interface RouterOptions {
  registry: ModelRegistry;
  budgets: Budgets;
  log: RouterLog;
  /** API keys by env var name (`GEMINI_API_KEY` ...). A model whose provider has no key is skipped. */
  env: Readonly<Record<string, string | undefined>>;
  /** Per-attempt timeout. Default 60 s. */
  timeoutMs?: number;
  /** Use another fetch (tests). */
  fetch?: typeof fetch;
  /** How long a provider that answered 429 is left alone. Default 30 s. */
  rateCooldownMs?: number;
  /** Per-attempt timeout while another model is left to try. Default 45 s. */
  failoverTimeoutMs?: number;
  /** How long a model that timed out or answered 5xx is skipped. Default 5 min. */
  downMs?: number;
  /** How many models may try to produce valid output for one call. Default 3. */
  schemaModels?: number;
  /** Time source (tests). */
  now?: () => number;
  /** Wait (single-model retries with backoff). Default a real timer; tests pass a fake. */
  sleep?: (ms: number) => Promise<void>;
}

/** Single-model mode: waits before each retry of the one model (rate limits wait twice as long). */
export const SINGLE_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000, 10_000, 20_000];

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_COOLDOWN_MS = 30_000;
// 45 s cut every plan call short (a whole plan is several thousand tokens); FACTORY_FAILOVER_SECONDS overrides.
const DEFAULT_FAILOVER_TIMEOUT_MS = Math.max(30, Number(process.env["FACTORY_FAILOVER_SECONDS"] ?? 180) || 180) * 1000;
const DEFAULT_DOWN_MS = 5 * 60_000;
const DEFAULT_SCHEMA_MODELS = 3;
const REPAIR_POOL = "fast";

export class Router {
  readonly registry: ModelRegistry;
  readonly budgets: Budgets;
  private readonly log: RouterLog;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly cooldownMs: number;
  private readonly unhealthy = new Set<string>();
  private readonly failoverTimeoutMs: number;
  private readonly downMs: number;
  private readonly schemaModels: number;
  private readonly now: () => number;
  /** Models skipped until a time (ms), after a timeout or a 5xx. */
  private readonly downUntil = new Map<string, number>();
  private readonly sleep: (ms: number) => Promise<void>;
  private warnedSameFamily = false;

  constructor(options: RouterOptions) {
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.registry = options.registry;
    this.budgets = options.budgets;
    this.log = options.log;
    this.env = options.env;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetch;
    this.cooldownMs = options.rateCooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.failoverTimeoutMs = options.failoverTimeoutMs ?? DEFAULT_FAILOVER_TIMEOUT_MS;
    this.downMs = options.downMs ?? DEFAULT_DOWN_MS;
    this.schemaModels = Math.max(1, options.schemaModels ?? DEFAULT_SCHEMA_MODELS);
    this.now = options.now ?? Date.now;
  }

  /** Models marked down right now (timed out or answered 5xx recently). */
  downModels(): string[] {
    const now = this.now();
    return [...this.downUntil].filter(([, until]) => until > now).map(([ref]) => ref);
  }

  /** The family of a model (`<id>@<provider>` or a bare id). */
  family(modelId: string): string {
    return this.registry.family(modelId);
  }

  /** Is there an API key for this model's provider? */
  hasKey(ref: string): boolean {
    const provider = this.registry.provider(this.registry.model(ref).provider);
    return provider.anonymous === true || Boolean(this.env[provider.keyEnv]);
  }

  /** Is there a real API key in the environment for this model's provider? (Not just anonymous access.) */
  hasEnvKey(ref: string): boolean {
    return Boolean(this.env[this.registry.provider(this.registry.model(ref).provider).keyEnv]);
  }

  /** Drop a model from its pools for the rest of this run (a failed probe). */
  markUnhealthy(ref: string): void {
    this.unhealthy.add(this.registry.model(ref).ref);
  }

  isHealthy(ref: string): boolean {
    return !this.unhealthy.has(this.registry.model(ref).ref);
  }

  /** The smallest context among a pool's healthy models, so cards are sized to fit all of them. */
  poolContext(pool: string): number {
    const live = this.registry.pool(pool).filter((model) => !this.unhealthy.has(model.ref));
    if (live.length === 0) throw new NoModelAvailable(pool);
    return Math.min(...live.map((model) => model.context));
  }

  /** The first model in the pool that can take the call right now, or null. */
  pick(pool: string, options: PickOptions = {}): ModelEntry | null {
    const single = this.registry.single;
    if (single?.allowSameFamilyReview === true && options.notFamily !== undefined && !this.warnedSameFamily) {
      this.warnedSameFamily = true;
      const message = `single-model mode: ${single.ref} reviews its own family's work (family rule relaxed)`;
      process.stderr.write(`[router] warning: ${message}\n`);
    }
    return pick(this.registry, this.budgets, pool, {
      ...options,
      exclude: new Set([...this.unhealthy, ...this.keyless(), ...(options.exclude ?? [])]),
    });
  }

  call(options: CallOptions & { schema?: undefined }): Promise<CallResult<string>>;
  call<T>(options: CallOptions & { schema: z.ZodType<T> }): Promise<CallResult<T>>;
  async call(options: CallOptions & { schema?: z.ZodType | undefined }): Promise<CallResult<unknown>> {
    const schema = options.schema;
    if (!schema) {
      const only = await this.attempt(options);
      return { ...only, output: only.content };
    }
    const badModels = new Set<string>();
    let lastError: SchemaError | undefined;
    for (let round = 0; round < this.schemaModels; round++) {
      let first: CallResult<string> & { content: string };
      try {
        first = await this.attempt(options, badModels);
      } catch (error) {
        // No other model left: report the last invalid output rather than "no model".
        if (lastError && error instanceof NoModelAvailable) throw lastError;
        throw error;
      }
      const parsed = validate(first.content, schema);
      if (parsed.ok) return { ...first, output: parsed.value };

      this.log.raw?.(
        `${new Date(this.now()).toISOString()}-${options.station}-${first.model}`,
        first.content,
      );
      this.log.event({
        type: "model.schema_invalid",
        station: options.station,
        ...(options.cardId === undefined ? {} : { cardId: options.cardId }),
        data: { model: first.model, issues: parsed.issues },
      });
      try {
        return await this.repair(options, first, parsed.issues, schema);
      } catch (error) {
        if (!(error instanceof SchemaError)) throw error;
        lastError = error;
        // Single-model mode: the one model gets another round (a fresh answer, then the repair again).
        if (!this.registry.single) badModels.add(first.model);
        if (round + 1 < this.schemaModels) {
          this.emit(options, "model.next_after_invalid", { model: first.model, issues: parsed.issues });
        }
      }
    }
    throw lastError ?? new SchemaError("Output is invalid", "", []);
  }

  /** One model call with fallback: no validation. */
  private async attempt(
    options: CallOptions,
    skip: ReadonlySet<string> = new Set(),
  ): Promise<CallResult<string> & { content: string }> {
    const est = estimateTokens(options.messages);
    const needs = new Set<Cap>(options.needs ?? []);
    if (hasImages(options.messages)) needs.add("vision");
    const tried = new Set<string>(skip);
    const failures: { model: string; reason: string }[] = [];
    let failedModel: ModelEntry | undefined;
    let failedReason = "";
    let singleRetries = 0;
    const pickOptions = (exclude: ReadonlySet<string>): PickOptions => ({
      ...(options.notFamily === undefined ? {} : { notFamily: options.notFamily }),
      needs: [...needs],
      estTokens: est,
      exclude,
    });
    // Healthy models first; a model marked down only when nothing else is left.
    const next = (exclude: ReadonlySet<string>): ModelEntry | null =>
      this.pick(options.pool, pickOptions(new Set([...exclude, ...this.downModels()]))) ??
      this.pick(options.pool, pickOptions(exclude));

    for (;;) {
      const model = next(tried);
      if (!model) throw new NoModelAvailable(options.pool, failures);
      if (failedModel) {
        this.emit(options, "model.fallback", { from: failedModel.ref, to: model.ref, reason: failedReason });
      }
      tried.add(model.ref);
      const fullTimeout = options.timeoutMs ?? this.timeoutMs;
      const timeoutMs = next(tried) ? Math.min(fullTimeout, this.failoverTimeoutMs) : fullTimeout;

      try {
        const sent = await this.send(model, { ...options, timeoutMs });
        return {
          output: sent.result.content,
          content: sent.result.content,
          model: model.ref,
          family: model.family,
          usage: { tokensIn: sent.tokensIn, tokensOut: sent.tokensOut, ms: sent.ms },
          toolCalls: sent.result.toolCalls,
        };
      } catch (error) {
        if (!(error instanceof ModelCallError)) throw error;
        // Single-model mode: no other model to fall back to, so wait and retry the same one
        // (no 30 s provider cooldown, no 5 min mark-down).
        const single = this.registry.single;
        if (single && error.kind !== "bad-request" && singleRetries < SINGLE_RETRY_DELAYS_MS.length) {
          const wait = (SINGLE_RETRY_DELAYS_MS[singleRetries] ?? 0) * (error.kind === "rate" ? 2 : 1);
          singleRetries += 1;
          this.emit(options, "model.retry", {
            model: model.ref,
            reason: error.kind,
            waitMs: wait,
            attempt: singleRetries,
          });
          failures.push({ model: model.ref, reason: `${error.kind}: ${error.message}` });
          await this.sleep(wait);
          tried.delete(model.ref);
          continue;
        }
        if (error.kind === "rate" && !single) {
          this.budgets.cooldown(model.provider, this.cooldownMs);
          this.emit(options, "model.429", { model: model.ref, provider: model.provider });
        }
        if ((error.kind === "timeout" || error.kind === "server") && single?.noMarkdown !== true) {
          this.downUntil.set(model.ref, this.now() + this.downMs);
          this.emit(options, "model.down", {
            model: model.ref,
            reason: error.kind,
            minutes: Math.round(this.downMs / 60_000),
          });
        }
        failures.push({ model: model.ref, reason: `${error.kind}: ${error.message}` });
        failedModel = model;
        failedReason = error.kind;
      }
    }
  }

  /** Send to one named model, with no fallback. Logs the attempt. Used by the probe. */
  async callModel(ref: string, options: Omit<CallOptions, "pool">): Promise<ChatResult & { ms: number }> {
    const model = this.registry.model(ref);
    const sent = await this.send(model, { ...options, pool: "" });
    return { ...sent.result, ms: sent.ms };
  }

  /** The send-and-log step shared by `attempt` and `callModel`. Throws `ModelCallError`. */
  private async send(
    model: ModelEntry,
    options: CallOptions,
  ): Promise<{ result: ChatResult; tokensIn: number; tokensOut: number; ms: number }> {
    const provider = this.registry.provider(model.provider);
    const request = stripUnsupported(
      { ...options.params, model: model.id, messages: options.messages },
      model.caps,
    );
    const started = Date.now();
    // Before the call, so the dashboard can say which model is working right now (the matching
    // `model.call` is written when it answers).
    this.emit(options, "model.start", {
      model: model.ref,
      provider: model.provider,
      ...(options.pool === "" ? {} : { pool: options.pool }),
    });
    try {
      const result =
        provider.baseUrl === CLAUDE_CLI_BASE
          ? await claudeCliChat(
              model.id,
              request,
              Math.max(options.timeoutMs ?? this.timeoutMs, 180_000),
              this.env,
            )
          : await chat({
              baseUrl: provider.baseUrl,
              apiKey: this.env[provider.keyEnv],
              request,
              ...(provider.api ? { api: provider.api as ApiFormat } : {}),
              timeoutMs: options.timeoutMs ?? this.timeoutMs,
              ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
            });
      const ms = Date.now() - started;
      const tokensIn = result.usage?.tokensIn ?? estimateTokens(options.messages);
      const tokensOut = result.usage?.tokensOut ?? Math.ceil(result.content.length / 4);
      this.budgets.spend(model.provider, tokensIn + tokensOut);
      this.record(options, model, { tokensIn, tokensOut, ms, status: "ok" });
      // telemetry hook: the full request and reply into logs/verbose.jsonl
      logModelExchange({
        station: options.station,
        cardId: options.cardId,
        pool: options.pool,
        model: model.ref,
        provider: model.provider,
        request,
        reply: result.content,
        toolCalls: result.toolCalls,
        tokensIn,
        tokensOut,
        ms,
        status: "ok",
        timeoutMs: options.timeoutMs ?? this.timeoutMs,
      });
      return { result, tokensIn, tokensOut, ms };
    } catch (error) {
      if (error instanceof ModelCallError) {
        this.record(options, model, {
          tokensIn: 0,
          tokensOut: 0,
          ms: Date.now() - started,
          status: error.kind,
        });
      }
      // telemetry hook: the failed request and why it failed (the failover reason)
      logModelExchange({
        station: options.station,
        cardId: options.cardId,
        pool: options.pool,
        model: model.ref,
        provider: model.provider,
        request,
        tokensIn: 0,
        tokensOut: 0,
        ms: Date.now() - started,
        status: error instanceof ModelCallError ? error.kind : "error",
        error:
          error instanceof Error
            ? `${error.message}
${error.stack ?? ""}`
            : String(error),
        timeoutMs: options.timeoutMs ?? this.timeoutMs,
      });
      throw error;
    }
  }

  /** One repair call on the `fast` pool; if the result is still invalid, throw `SchemaError`. */
  private async repair<T>(
    options: CallOptions,
    first: CallResult<string> & { content: string },
    issues: readonly string[],
    schema: z.ZodType<T>,
  ): Promise<CallResult<T>> {
    const fixed = await this.repairOutput(first.content, issues, schema, options);
    return {
      output: fixed.output,
      model: first.model,
      family: first.family,
      toolCalls: first.toolCalls,
      usage: {
        tokensIn: first.usage.tokensIn + fixed.usage.tokensIn,
        tokensOut: first.usage.tokensOut + fixed.usage.tokensOut,
        ms: first.usage.ms + fixed.usage.ms,
      },
    };
  }

  /**
   * The repair path on its own: one call on the `fast` pool that turns `raw` into JSON matching
   * `schema`. Throws `SchemaError` if that fails or is still invalid. Used by `call` and by the
   * build loop for a coder's malformed envelope (M03).
   */
  async repairOutput<T>(
    raw: string,
    issues: readonly string[],
    schema: z.ZodType<T>,
    context: { station: StationName; cardId?: string | undefined; timeoutMs?: number | undefined },
  ): Promise<CallResult<T>> {
    let fixed: CallResult<string> & { content: string };
    try {
      fixed = await this.attempt({
        pool: REPAIR_POOL,
        station: context.station,
        ...(context.cardId === undefined ? {} : { cardId: context.cardId }),
        timeoutMs: context.timeoutMs ?? this.timeoutMs,
        messages: [
          {
            role: "system",
            content: "You repair JSON. Reply with the corrected JSON only: no prose, no code fences.",
          },
          {
            role: "user",
            content: [
              "This output does not match the schema.",
              `Schema (JSON Schema):\n${JSON.stringify(jsonSchemaOf(schema))}`,
              `Problems:\n${issues.join("\n")}`,
              `Output to fix:\n${raw}`,
            ].join("\n\n"),
          },
        ],
      });
    } catch (error) {
      if (error instanceof NoModelAvailable) {
        throw new SchemaError(`Output is invalid and the repair call failed: ${error.message}`, raw, issues);
      }
      throw error;
    }
    const parsed = validate(fixed.content, schema);
    if (!parsed.ok) {
      throw new SchemaError(
        `Output is still invalid after one repair: ${parsed.issues.join("; ")}`,
        fixed.content,
        parsed.issues,
      );
    }
    return { ...fixed, output: parsed.value };
  }

  /** Models whose provider has no API key set. */
  private keyless(): string[] {
    return [...this.registry.models.values()]
      .filter((model) => !this.hasKey(model.ref))
      .map((model) => model.ref);
  }

  private record(
    options: CallOptions,
    model: ModelEntry,
    result: {
      tokensIn: number;
      tokensOut: number;
      ms: number;
      status: "ok" | "rate" | "server" | "timeout" | "bad-request";
    },
  ): void {
    this.log.call({
      ts: new Date().toISOString(),
      station: options.station,
      ...(options.cardId === undefined ? {} : { cardId: options.cardId }),
      model: model.ref,
      provider: model.provider,
      ...result,
      cost: 0,
    });
  }

  private emit(options: CallOptions, type: string, data: unknown): void {
    this.log.event({
      type,
      station: options.station,
      ...(options.cardId === undefined ? {} : { cardId: options.cardId }),
      data,
    });
  }
}

type Parsed<T> = { ok: true; value: T } | { ok: false; issues: string[] };

/** Parse JSON out of a reply (code fences stripped) and validate it. */
function validate<T>(content: string, schema: z.ZodType<T>): Parsed<T> {
  let json: unknown;
  try {
    json = JSON.parse(stripFences(content));
  } catch (error) {
    return {
      ok: false,
      issues: [`not valid JSON: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  const result = schema.safeParse(json);
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
  };
}

function stripFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```[a-zA-Z0-9]*\s*\n([\s\S]*?)\n?```$/.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

function jsonSchemaOf(schema: z.ZodType): unknown {
  try {
    return z.toJSONSchema(schema);
  } catch {
    return "(schema not expressible as JSON Schema)";
  }
}
