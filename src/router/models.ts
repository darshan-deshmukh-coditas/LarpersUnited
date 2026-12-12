/**
 * Loads and validates `models.yaml` (M02, spec §4): providers, models, pools and rules.
 *
 * The allowlist guard lives here: any provider or model that looks like Anthropic is refused
 * with `ForbiddenProvider` (spec §0, "Free or open models only. No Claude, no Opus").
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { FACTORY_ROOT, type EnvVar, ENV_VARS } from "../core/config.js";

export const POOL_NAMES = ["think-L", "think-M", "code-S", "review-M", "vision", "fast"] as const;
export type PoolName = (typeof POOL_NAMES)[number];

export const DEFAULT_MODELS_FILE = path.join(FACTORY_ROOT, "models.yaml");

/** Thrown when a provider or model matches Anthropic. */
export class ForbiddenProvider extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenProvider";
  }
}

export class ModelsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelsConfigError";
  }
}

const FORBIDDEN_URL = /anthropic\.com/i;
const FORBIDDEN_NAME = /anthropic|claude|opus|sonnet|haiku/i;

/** Throw `ForbiddenProvider` if the base URL or any of the names matches Anthropic. */
export function assertAllowed(what: { baseUrl?: string; names?: readonly string[] }): void {
  if (what.baseUrl !== undefined && FORBIDDEN_URL.test(what.baseUrl)) {
    throw new ForbiddenProvider(`Anthropic endpoints are not allowed: ${what.baseUrl}`);
  }
  for (const name of what.names ?? []) {
    if (FORBIDDEN_NAME.test(name)) throw new ForbiddenProvider(`Anthropic models are not allowed: ${name}`);
  }
}

const positiveInt = z.number().int().positive();

const CapsSchema = z.strictObject({
  tools: z.boolean().default(false),
  vision: z.boolean().default(false),
  toolChoice: z.boolean().default(false),
  jsonMode: z.boolean().default(false),
});
export type Caps = z.infer<typeof CapsSchema>;
export type Cap = keyof Caps;

/** A provider's own HTTP format (see `ApiFormat` in client.ts). */
const ApiSchema = z.strictObject({
  path: z.string().optional(),
  auth: z
    .union([z.literal("none"), z.strictObject({ header: z.string().min(1), prefix: z.string().optional() })])
    .optional(),
  headers: z.record(z.string(), z.string()).optional(),
  query: z.record(z.string(), z.string()).optional(),
  request: z.unknown().optional(),
  response: z
    .strictObject({
      content: z.string().min(1),
      toolCalls: z.string().optional(),
      tokensIn: z.string().optional(),
      tokensOut: z.string().optional(),
    })
    .optional(),
});

const ProviderSchema = z.strictObject({
  baseUrl: z.url(),
  /** Any non-OpenAI request/response format (organiser APIs): see ApiFormat in client.ts. */
  api: ApiSchema.optional(),
  /** The provider's id in OpenCode, when it differs from the name here (`opencode-zen` is `opencode`). */
  opencode: z.string().min(1).optional(),
  /**
   * Its `-free` models work through the OpenCode CLI with no key (OpenCode Zen). Such a provider counts as
   * keyed without one; its models are not probed over HTTP, which refuses anonymous callers.
   */
  anonymous: z.boolean().optional(),
  keyEnv: z.enum(ENV_VARS),
  rpm: positiveInt,
  rpd: positiveInt,
  tpm: positiveInt,
  maxPromptTokens: positiveInt,
});
export type ProviderConfig = z.infer<typeof ProviderSchema>;

const ModelSchema = z.strictObject({
  id: z.string().min(1),
  provider: z.string().min(1),
  family: z.string().min(1),
  context: positiveInt,
  caps: CapsSchema.prefault({}),
});

const RulesSchema = z.strictObject({
  reviewer_family_must_differ_from: z.string().default("coder"),
  test_author_family_must_differ_from: z.string().default("coder"),
  on_429: z.literal("next-in-pool").default("next-in-pool"),
  escalate_family_on_retry: positiveInt.default(2),
});
export type Rules = z.infer<typeof RulesSchema>;

const ModelsFileSchema = z.strictObject({
  providers: z.record(z.string().min(1), ProviderSchema),
  models: z.array(ModelSchema).min(1),
  pools: z.record(z.string(), z.array(z.string().min(1))),
  rules: RulesSchema.prefault({}),
  /** Defaults for single-model mode (used only when FACTORY_MODEL_MODE=single; env values win). */
  single: z
    .strictObject({
      model: z.string().min(1).optional(),
      baseUrl: z.url().optional(),
      keyEnv: z.enum(ENV_VARS).optional(),
      format: z.enum(["openai", "custom"]).optional(),
    })
    .optional(),
});

/** A model with its provider resolved. `ref` is `<id>@<provider>`, the form pools use. */
export interface ModelEntry {
  ref: string;
  id: string;
  provider: string;
  family: string;
  context: number;
  caps: Caps;
}

export interface Provider extends ProviderConfig {
  name: string;
  /** The env var named by `keyEnv`. */
  keyEnv: EnvVar;
}

export class ModelRegistry {
  readonly providers: ReadonlyMap<string, Provider>;
  readonly models: ReadonlyMap<string, ModelEntry>;
  readonly pools: ReadonlyMap<string, readonly ModelEntry[]>;
  readonly rules: Rules;
  /** Set in single-model mode (FACTORY_MODEL_MODE=single): every pool holds this one model. */
  readonly single: SingleModelSettings | undefined;

  constructor(file: z.infer<typeof ModelsFileSchema>, single?: SingleModelSettings) {
    const providers = new Map<string, Provider>();
    for (const [name, config] of Object.entries(file.providers)) {
      assertAllowed({ baseUrl: config.baseUrl, names: [name] });
      providers.set(name, { ...config, name });
    }

    const models = new Map<string, ModelEntry>();
    for (const model of file.models) {
      assertAllowed({ names: [model.id, model.family] });
      if (!providers.has(model.provider)) {
        throw new ModelsConfigError(`Model ${model.id} names unknown provider "${model.provider}"`);
      }
      const ref = `${model.id}@${model.provider}`;
      if (models.has(ref)) throw new ModelsConfigError(`Model ${ref} is listed twice`);
      models.set(ref, { ref, ...model });
    }

    const pools = new Map<string, ModelEntry[]>();
    for (const name of POOL_NAMES) {
      if (!(name in file.pools)) throw new ModelsConfigError(`Pool "${name}" is missing`);
    }
    for (const [name, refs] of Object.entries(file.pools)) {
      if (!(POOL_NAMES as readonly string[]).includes(name)) {
        throw new ModelsConfigError(`Unknown pool "${name}" (expected ${POOL_NAMES.join(", ")})`);
      }
      if (refs.length === 0) throw new ModelsConfigError(`Pool "${name}" is empty`);
      pools.set(
        name,
        refs.map((ref) => {
          assertAllowed({ names: [ref] });
          const entry = models.get(ref);
          if (!entry) throw new ModelsConfigError(`Pool "${name}" lists ${ref}, which is not under models`);
          return entry;
        }),
      );
    }

    this.providers = providers;
    this.models = models;
    this.pools = pools;
    this.rules = file.rules;
    this.single = single;
  }

  /** The models of a pool, in order. */
  pool(name: string): readonly ModelEntry[] {
    const pool = this.pools.get(name);
    if (!pool) throw new ModelsConfigError(`Unknown pool "${name}"`);
    return pool;
  }

  provider(name: string): Provider {
    const provider = this.providers.get(name);
    if (!provider) throw new ModelsConfigError(`Unknown provider "${name}"`);
    return provider;
  }

  /** A model by `<id>@<provider>`, or by bare id when only one provider serves it. */
  model(idOrRef: string): ModelEntry {
    const direct = this.models.get(idOrRef);
    if (direct) return direct;
    const matches = [...this.models.values()].filter((model) => model.id === idOrRef);
    if (matches.length === 1 && matches[0]) return matches[0];
    throw new ModelsConfigError(
      matches.length > 1
        ? `Model id "${idOrRef}" is ambiguous; use <id>@<provider>`
        : `Unknown model "${idOrRef}"`,
    );
  }

  /** The family of a model, so the ladder and the reviewers can avoid sharing one. */
  family(idOrRef: string): string {
    return this.model(idOrRef).family;
  }
}

/** Validate already-parsed `models.yaml` content. */
/** Default context for a model listed only as `"id@provider"`. */
export const SHORT_MODEL_CONTEXT = 128_000;

/**
 * A model family guessed from its id, for models listed in the short form: the first word of the
 * name after the last `/` (`z-ai/glm-5.3-flash` -> `glm`, `openai/gpt-oss-120b` -> `gpt-oss`).
 */
export function guessFamily(id: string): string {
  const name = (id.split("/").at(-1) ?? id).toLowerCase();
  return /^[a-z]+(?:-oss)?/.exec(name)?.[0] ?? name;
}

/**
 * The two shortcuts for adding many fallbacks quickly (hackathon tiers):
 * - a `models` entry may be the string `"<id>@<provider>"` (family guessed, context 128K, no caps);
 * - a pool entry `"*@<provider>"` means every model of that provider, in file order.
 */
export function expandShortcuts(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object") return raw;
  const file = { ...(raw as Record<string, unknown>) };
  if (Array.isArray(file["models"])) {
    file["models"] = (file["models"] as unknown[]).map((entry) => {
      if (typeof entry !== "string") return entry;
      const at = entry.lastIndexOf("@");
      if (at <= 0) return entry; // the schema reports it
      const id = entry.slice(0, at);
      return { id, provider: entry.slice(at + 1), family: guessFamily(id), context: SHORT_MODEL_CONTEXT };
    });
  }
  const models = Array.isArray(file["models"])
    ? (file["models"] as { id?: unknown; provider?: unknown }[])
    : [];
  const pools = file["pools"];
  if (pools !== null && typeof pools === "object") {
    const out: Record<string, unknown> = {};
    for (const [name, list] of Object.entries(pools as Record<string, unknown>)) {
      if (!Array.isArray(list)) {
        out[name] = list;
        continue;
      }
      const refs: unknown[] = [];
      for (const ref of list) {
        const wild = typeof ref === "string" ? /^\*@(.+)$/.exec(ref) : null;
        if (wild) {
          for (const m of models)
            if (m.provider === wild[1] && typeof m.id === "string") refs.push(`${m.id}@${wild[1]}`);
        } else refs.push(ref);
      }
      out[name] = [...new Set(refs)];
    }
    file["pools"] = out;
  }
  return file;
}

/** `env` (when given) may switch on single-model mode: see `singleModelSettings`. */
export function parseModels(
  input: unknown,
  env?: Readonly<Record<string, string | undefined>>,
): ModelRegistry {
  let raw = expandShortcuts(input);
  const single = env === undefined ? undefined : singleModelSettings(env, raw);
  if (single) raw = applySingleModel(raw, single);
  else if (env !== undefined && (env["FACTORY_MODEL_MODE"] ?? "").trim().toLowerCase() === "mixed") {
    // Mixed without a main event model (FACTORY_SINGLE_MODEL / _BASE_URL / _API_KEY not all set, e.g. the
    // organisers switched theirs off): the multi roster plus any FACTORY_EVENT2..4 models.
    const ready = ["FACTORY_SINGLE_MODEL", "FACTORY_SINGLE_BASE_URL", "FACTORY_SINGLE_API_KEY"].every((k) => env[k]?.trim());
    raw = ready
      ? applyMixedModel(raw, singleModelSettings({ ...env, FACTORY_MODEL_MODE: "single" }, raw) as SingleModelSettings)
      : addExtraEventModels(raw as Record<string, unknown>, (env["FACTORY_MIXED_EVENT"] ?? "").trim().toLowerCase() || "coder");
  }
  if (env !== undefined && !/^(0|off|false|no)$/i.test(env["FACTORY_OPEN_WEIGHTS_ONLY"] ?? "")) {
    raw = openWeightsOnly(raw);
  }
  // Guard first, so an Anthropic entry gives ForbiddenProvider rather than a schema complaint.
  scanForbidden(raw);
  const result = ModelsFileSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map(
      (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
    );
    throw new ModelsConfigError(`Invalid models.yaml: ${issues.join("; ")}`);
  }
  return new ModelRegistry(result.data, single);
}

/**
 * The env the model settings read: `.env` at the factory root, with the process env winning
 * (the same order as loadConfig). Only FACTORY_MODEL_MODE / FACTORY_SINGLE_* are read from it.
 */
export function factoryEnv(
  envFile: string = path.join(FACTORY_ROOT, ".env"),
  processEnv: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  try {
    if (existsSync(envFile)) Object.assign(out, dotenv.parse(readFileSync(envFile)));
  } catch {
    // an unreadable .env is reported by loadConfig; here it just means "multi"
  }
  for (const [name, value] of Object.entries(processEnv)) {
    if (value !== undefined && value !== "") out[name] = value;
  }
  return out;
}

/**
 * Load and validate a `models.yaml` (default: the one at the factory root). `env` (default: `.env` plus
 * the process env) decides single-model mode; pass `{}` to force the multi-model roster.
 */
export function loadModels(
  file: string = DEFAULT_MODELS_FILE,
  env: Readonly<Record<string, string | undefined>> = factoryEnv(),
): ModelRegistry {
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(file, "utf8"));
  } catch (error) {
    throw new ModelsConfigError(
      `${file} could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseModels(raw, env);
}

// ---- Single-model mode (event day: the organisers give exactly one model) ----

export interface SingleModelSettings {
  /** `<id>@<provider>`: the one model, in every pool. */
  ref: string;
  id: string;
  provider: string;
  /** `openai`: OpenAI-compatible (built at run time when `baseUrl` is set); `custom`: the provider's `api` block in models.yaml. */
  format: "openai" | "custom";
  /** The endpoint, when the provider is built from env rather than models.yaml. */
  baseUrl?: string;
  keyEnv: EnvVar;
  /** The reviewer and the test author may share the coder's family (there is only one). Default on. */
  allowSameFamilyReview: boolean;
  /** Never mark the model down for 5 min; retry it with backoff instead. Default on. */
  noMarkdown: boolean;
}

const isOff = (value: string | undefined): boolean =>
  value !== undefined && /^(0|false|no|off)$/i.test(value.trim());

/**
 * Single-model settings from env (FACTORY_MODEL_MODE=single, FACTORY_SINGLE_*), with the `single:` block of
 * models.yaml as defaults. Undefined in the normal multi-model mode (the default).
 */
export function singleModelSettings(
  env: Readonly<Record<string, string | undefined>>,
  raw?: unknown,
): SingleModelSettings | undefined {
  const mode = (env["FACTORY_MODEL_MODE"] ?? "").trim().toLowerCase();
  if (mode !== "single") {
    if (mode !== "multi" && mode !== "mixed" && mode !== "") {
      throw new ModelsConfigError(`FACTORY_MODEL_MODE must be multi, mixed or single, not "${mode}"`);
    }
    return undefined;
  }
  const file = (
    raw !== null && typeof raw === "object" ? (raw as { single?: unknown }).single : undefined
  ) as { model?: string; baseUrl?: string; keyEnv?: string; format?: string } | undefined;
  const ref = env["FACTORY_SINGLE_MODEL"] || file?.model;
  if (!ref)
    throw new ModelsConfigError("FACTORY_MODEL_MODE=single needs FACTORY_SINGLE_MODEL=<id>@<provider>");
  const at = ref.lastIndexOf("@");
  if (at <= 0 || at === ref.length - 1) {
    throw new ModelsConfigError(`FACTORY_SINGLE_MODEL must be <id>@<provider>, not "${ref}"`);
  }
  const format = (env["FACTORY_SINGLE_FORMAT"] || file?.format || "openai").toLowerCase();
  if (format !== "openai" && format !== "custom") {
    throw new ModelsConfigError(`FACTORY_SINGLE_FORMAT must be openai or custom, not "${format}"`);
  }
  const keyEnv = env["FACTORY_SINGLE_API_KEY"]
    ? "FACTORY_SINGLE_API_KEY"
    : (file?.keyEnv ?? "ORGANISER_API_KEY");
  if (!(ENV_VARS as readonly string[]).includes(keyEnv))
    throw new ModelsConfigError(`Unknown keyEnv "${keyEnv}"`);
  const baseUrl = env["FACTORY_SINGLE_BASE_URL"] || file?.baseUrl;
  assertAllowed({ ...(baseUrl ? { baseUrl } : {}), names: [ref] });
  return {
    ref,
    id: ref.slice(0, at),
    provider: ref.slice(at + 1),
    format,
    ...(baseUrl ? { baseUrl } : {}),
    keyEnv: keyEnv as EnvVar,
    allowSameFamilyReview: !isOff(env["FACTORY_SINGLE_ALLOW_SAME_FAMILY_REVIEW"]),
    noMarkdown: !isOff(env["FACTORY_SINGLE_NO_MARKDOWN"]),
  };
}

/** Rewrite the parsed file so the one model (and its provider) is all there is, in every pool. */
function applySingleModel(raw: unknown, single: SingleModelSettings): unknown {
  const file = (raw !== null && typeof raw === "object" ? raw : {}) as {
    providers?: Record<string, Record<string, unknown>>;
    models?: unknown[];
    rules?: unknown;
  };
  const existing = file.providers?.[single.provider];
  let provider: Record<string, unknown>;
  if (single.format === "custom") {
    if (!existing || existing["api"] === undefined) {
      throw new ModelsConfigError(
        `FACTORY_SINGLE_FORMAT=custom needs provider "${single.provider}" with an "api" block in models.yaml`,
      );
    }
    provider = { ...existing, ...(single.baseUrl ? { baseUrl: single.baseUrl } : {}) };
    if (single.keyEnv === "FACTORY_SINGLE_API_KEY") provider["keyEnv"] = single.keyEnv;
  } else if (single.baseUrl) {
    // Built at run time from env, so no models.yaml edit is needed. Generous limits: the organiser's 429s still count.
    provider = {
      // No limit of our own for the event model: as many calls as the server takes (its 429s still count).
      rpm: 1_000,
      rpd: 1_000_000,
      tpm: 100_000_000,
      maxPromptTokens: 128_000,
      ...existing,
      baseUrl: single.baseUrl,
      keyEnv: single.keyEnv,
    };
    delete provider["api"];
    delete provider["opencode"];
    delete provider["anonymous"];
  } else {
    if (!existing) {
      throw new ModelsConfigError(
        `Single model ${single.ref}: provider "${single.provider}" is not in models.yaml; set FACTORY_SINGLE_BASE_URL`,
      );
    }
    provider = existing;
  }
  const listed = (Array.isArray(file.models) ? file.models : []).find((m) => {
    const entry = m as { id?: unknown; provider?: unknown } | null;
    return entry?.id === single.id && entry.provider === single.provider;
  });
  const model = listed ?? {
    id: single.id,
    provider: single.provider,
    family: guessFamily(single.id),
    context: SHORT_MODEL_CONTEXT,
    // An OpenAI-compatible endpoint is assumed to take tools (the OpenCode coder needs them).
    caps: { tools: single.format === "openai", vision: false, toolChoice: false, jsonMode: false },
  };
  return {
    providers: { [single.provider]: provider },
    models: [model],
    pools: Object.fromEntries(POOL_NAMES.map((name) => [name, [single.ref]])),
    ...(file.rules === undefined ? {} : { rules: file.rules }),
  };
}

/**
 * Mixed mode (FACTORY_MODEL_MODE=mixed): the full multi-model roster plus the event model (FACTORY_SINGLE_*).
 * The event model goes LAST in every pool by default: the faster free models answer first, and once their
 * small budgets run out (or they fail) every call falls to the event model. FACTORY_MIXED_EVENT=first puts
 * it first instead.
 */
function applyMixedModel(raw: unknown, single: SingleModelSettings): unknown {
  const file = (raw !== null && typeof raw === "object" ? raw : {}) as {
    providers?: Record<string, unknown>;
    models?: unknown[];
    pools?: Record<string, unknown>;
  };
  const one = applySingleModel(raw, single) as { providers: Record<string, unknown>; models: unknown[] };
  // "first": the event model leads every pool. "coder" (default): it leads only the coder pool (code-S),
  // where it is the most reliable OpenCode coder; the free models lead thinking, review and fast calls.
  // "last": it is only the overflow everywhere.
  const where = (process.env["FACTORY_MIXED_EVENT"] ?? "").trim().toLowerCase() || "coder";
  const pools: Record<string, unknown> = {};
  for (const name of new Set([...Object.keys(file.pools ?? {}), ...POOL_NAMES])) {
    const list = (Array.isArray(file.pools?.[name]) ? (file.pools?.[name] as unknown[]) : []).filter(
      (ref) => ref !== single.ref,
    );
    const lead = where === "first" || (where === "coder" && name === "code-S");
    // Paid OpenRouter entries (the organisers' key) stay ahead of it; the free roster comes after.
    let at = 0;
    while (at < list.length && typeof list[at] === "string" && (list[at] as string).endsWith("@openrouter") && !(list[at] as string).includes(":free")) at++;
    pools[name] = lead || at > 0 ? [...list.slice(0, at), single.ref, ...list.slice(at)] : [...list, single.ref];
  }
  const models = (Array.isArray(file.models) ? file.models : []).filter((m) => {
    const entry = m as { id?: unknown; provider?: unknown } | null;
    return !(entry?.id === single.id && entry.provider === single.provider);
  });
  const out = { ...file, providers: { ...file.providers, ...one.providers }, models: [...models, ...one.models], pools };
  return addExtraEventModels(out, where);
}

/**
 * More organiser-hosted models: FACTORY_EVENT2_MODEL=<id>@<provider>, FACTORY_EVENT2_BASE_URL,
 * FACTORY_EVENT2_API_KEY (and EVENT3, EVENT4). Each one that has all three values is added right after the
 * main event model in every pool; one with a value missing is skipped. A model that does not answer is
 * marked down by the router and the next one in the pool takes over.
 */
function addExtraEventModels(raw: Record<string, unknown>, where: string): unknown {
  const env = process.env;
  const providers = { ...(raw["providers"] as Record<string, unknown>) };
  const models = [...((raw["models"] as unknown[]) ?? [])];
  const pools = { ...(raw["pools"] as Record<string, unknown[]>) };
  const refs: string[] = [];
  for (const n of [2, 3, 4]) {
    const ref = env[`FACTORY_EVENT${n}_MODEL`]?.trim();
    const baseUrl = env[`FACTORY_EVENT${n}_BASE_URL`]?.trim();
    const keyEnv = `FACTORY_EVENT${n}_API_KEY`;
    if (!ref || !baseUrl || !env[keyEnv]?.trim()) continue;
    const at = ref.lastIndexOf("@");
    if (at <= 0 || at === ref.length - 1) continue;
    const id = ref.slice(0, at);
    const provider = ref.slice(at + 1);
    assertAllowed({ baseUrl, names: [ref] });
    providers[provider] = { rpm: 1_000, rpd: 1_000_000, tpm: 100_000_000, maxPromptTokens: 128_000, baseUrl, keyEnv };
    models.push({
      id,
      provider,
      family: guessFamily(id),
      context: SHORT_MODEL_CONTEXT,
      caps: { tools: true, vision: false, toolChoice: false, jsonMode: false },
    });
    refs.push(ref);
  }
  if (refs.length === 0) return raw;
  for (const [name, list] of Object.entries(pools)) {
    const rest = (list ?? []).filter((r) => !refs.includes(r as string));
    const firstEvent = rest.findIndex((r) => typeof r === "string" && r.endsWith("@event"));
    const at = firstEvent >= 0 ? firstEvent + 1 : where === "first" ? 0 : rest.length;
    pools[name] = [...rest.slice(0, at), ...refs, ...rest.slice(at)];
  }
  return { ...raw, providers, models, pools };
}

/**
 * Event rule: open-weight models only. Drops closed models (Gemini, OpenAI GPT-4.x/4o/5) from every pool;
 * open ones (Gemma, gpt-oss, Qwen, DeepSeek, GLM, Kimi, Nemotron, Mistral) stay. On by default;
 * FACTORY_OPEN_WEIGHTS_ONLY=off keeps the full roster.
 */
export function isClosedModel(ref: string): boolean {
  const id = ref.slice(0, ref.lastIndexOf("@") > 0 ? ref.lastIndexOf("@") : ref.length).toLowerCase();
  if (/(^|\/)gemini/.test(id)) return true;
  if (/(^|\/)(gpt-4|gpt-5|gpt-4o|o\d)(?!.*oss)/.test(id) && !id.includes("gpt-oss")) return true;
  return false;
}

function openWeightsOnly(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object") return raw;
  const file = raw as { pools?: Record<string, unknown>; models?: unknown[] };
  const pools: Record<string, unknown> = {};
  for (const [name, list] of Object.entries(file.pools ?? {})) {
    pools[name] = Array.isArray(list) ? list.filter((ref) => typeof ref !== "string" || !isClosedModel(ref)) : list;
  }
  const models = (Array.isArray(file.models) ? file.models : []).filter((m) => {
    const entry = m as { id?: unknown } | null;
    return typeof entry?.id !== "string" || !isClosedModel(entry.id);
  });
  return { ...file, pools, models };
}

function scanForbidden(raw: unknown): void {
  if (raw === null || typeof raw !== "object") return;
  const file = raw as {
    providers?: Record<string, { baseUrl?: unknown } | null>;
    models?: ({ id?: unknown } | null)[];
  };
  for (const [name, provider] of Object.entries(file.providers ?? {})) {
    const baseUrl = typeof provider?.baseUrl === "string" ? provider.baseUrl : undefined;
    assertAllowed({ ...(baseUrl === undefined ? {} : { baseUrl }), names: [name] });
  }
  for (const model of Array.isArray(file.models) ? file.models : []) {
    if (typeof model?.id === "string") assertAllowed({ names: [model.id] });
  }
}
