/**
 * One coder attempt (M03, §2 station 4): pack -> OpenCode session -> envelope -> trust the diff.
 *
 * The coder's closing JSON becomes an Envelope; the factory fills `agent`, `model`, `station` and
 * `cardId` itself. A format slip is repaired once through the router's repair path, in place,
 * with no reset (§1 idea 4). A `done` envelope with an empty diff fails the attempt (§1 idea 5).
 */
import { z } from "zod";
import { mask } from "../context/truncate.js";
import { EnvelopeError, parseEnvelope, type Card, type Envelope } from "../core/schemas.js";
import type { ModelEntry, ModelRegistry } from "../router/models.js";
import { runClaudeCoder } from "../router/claude-cli.js";
import { parseTranscript, runOpenCode } from "../router/opencode.js";
import { SchemaError, type Router } from "../router/router.js";
import type { RouterLog } from "../router/usage.js";
import { diff as gitDiff, type Diff, type Worktree } from "./git.js";
import { hooks } from "./hooks.js";

export const CODER_AGENT = "coder";

/** What the coder prints; the rest of the Envelope comes from the factory. */
export const CoderReplySchema = z.object({
  status: z.enum(["done", "failed", "blocked"]),
  why: z.string().min(1).transform((s) => (s.length > 300 ? `${s.slice(0, 297)}...` : s)),
  evidence: z
    .object({ files: z.array(z.string()).default([]), testOutput: z.string().optional() })
    .optional(),
  payload: z.unknown().optional(),
});
export type CoderReply = z.infer<typeof CoderReplySchema>;

export type CoderFailure =
  | "no-fit"
  | "timeout"
  | "coder-exit"
  | "envelope-invalid"
  | "coder-failed"
  | "coder-blocked"
  | "no-diff-after-done";

export interface CoderStepOptions {
  router: Router;
  /** Where the OpenCode call is logged (`cost.jsonl` + `model.call`). */
  usage: RouterLog;
  /** Wall-clock limit for one session. A timeout counts as a stall (§5). */
  sessionTimeoutMs: number;
  opencode?: {
    agent?: string;
    bin?: string;
    binArgs?: readonly string[];
    env?: Record<string, string | undefined>;
  };
}

export interface CoderStepInput {
  card: Card;
  worktree: Worktree;
  model: ModelEntry;
  attempt: number;
  notes: readonly string[];
}

interface Common {
  /** Tokens spent, OpenCode session plus any repair call. */
  tokens: number;
  transcript: string;
  repaired: boolean;
}

export type CoderStepResult =
  | ({ ok: true; envelope: Envelope; diff: Diff } & Common)
  | ({ ok: false; reason: CoderFailure; detail: string; envelope?: Envelope; diff?: Diff } & Common);

/** `<provider>/<model>` as OpenCode names it: the provider's `opencode` id (default its name). */
export function openCodeModel(registry: ModelRegistry, model: ModelEntry): string {
  const provider = registry.provider(model.provider);
  return `${provider.opencode ?? provider.name}/${model.id}`;
}

export async function runCoderStep(
  input: CoderStepInput,
  options: CoderStepOptions,
): Promise<CoderStepResult> {
  const { card, worktree, model } = input;
  const packed = await hooks.pack(card, model, { notes: input.notes, attempt: input.attempt, worktree });
  if (!packed.fits) {
    return { ok: false, reason: "no-fit", detail: packed.reason, tokens: 0, transcript: "", repaired: false };
  }

  const registry = options.router.registry;
  const session = model.provider.startsWith("claude-coder")
    ? await runClaudeCoder({
        worktree: worktree.dir,
        model: model.id,
        prompt: packed.prompt,
        timeoutMs: options.sessionTimeoutMs,
        env: options.opencode?.env ?? process.env,
      })
    : await runOpenCode({
        worktree: worktree.dir,
        model: openCodeModel(registry, model),
        agent: options.opencode?.agent ?? "build",
        prompt: packed.prompt,
        timeoutMs: options.sessionTimeoutMs,
        ...(options.opencode?.bin === undefined ? {} : { bin: options.opencode.bin }),
        ...(options.opencode?.binArgs === undefined ? {} : { binArgs: options.opencode.binArgs }),
        ...(options.opencode?.env === undefined ? {} : { env: options.opencode.env }),
        usage: { log: options.usage, station: "build", cardId: card.id, provider: model.provider },
      });
  const counted = parseTranscript(session.transcript);
  let tokens =
    (counted.tokensIn ?? Math.ceil(packed.prompt.length / 4)) +
    (counted.tokensOut ?? Math.ceil(session.transcript.length / 4));
  const common = { transcript: session.transcript, repaired: false };

  if (session.timedOut) {
    return {
      ok: false,
      reason: "timeout",
      detail: `session timed out after ${String(session.ms)} ms`,
      tokens,
      ...common,
    };
  }
  if (session.exitCode !== 0) {
    return {
      ok: false,
      reason: "coder-exit",
      detail: `opencode exited with ${String(session.exitCode)}`,
      tokens,
      ...common,
    };
  }

  // The envelope: the coder's last JSON object, or one repair through the router.
  let reply: CoderReply | undefined;
  let issues: string[] = ["no JSON object found in the session output"];
  const found = lastReplyObject(session.transcript);
  if (found !== undefined) {
    const parsed = CoderReplySchema.safeParse(found);
    if (parsed.success) reply = parsed.data;
    else issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
  }
  if (!reply) {
    common.repaired = true;
    try {
      const fixed = await options.router.repairOutput(tail(session.transcript), issues, CoderReplySchema, {
        station: "build",
        cardId: card.id,
      });
      reply = fixed.output;
      tokens += fixed.usage.tokensIn + fixed.usage.tokensOut;
    } catch (error) {
      if (!(error instanceof SchemaError)) throw error;
      return {
        ok: false,
        reason: "envelope-invalid",
        detail: `${issues.join("; ")}; repair failed: ${error.message}`,
        tokens,
        ...common,
      };
    }
  }

  const changes = await gitDiff(worktree.dir, worktree.startCommit);
  let envelope: Envelope;
  try {
    envelope = parseEnvelope({
      ...reply,
      evidence: reply.evidence ?? { files: changes.files.map((file) => file.path) },
      payload: reply.payload ?? null,
      agent: CODER_AGENT,
      model: model.ref,
      station: "build",
      cardId: card.id,
    });
  } catch (error) {
    if (!(error instanceof EnvelopeError)) throw error;
    return { ok: false, reason: "envelope-invalid", detail: error.message, tokens, diff: changes, ...common };
  }

  if (envelope.status === "failed" || envelope.status === "blocked") {
    return {
      ok: false,
      reason: envelope.status === "failed" ? "coder-failed" : "coder-blocked",
      detail: `coder reported ${envelope.status}: ${envelope.why}`,
      envelope,
      diff: changes,
      tokens,
      ...common,
    };
  }
  if (changes.files.length === 0) {
    return {
      ok: false,
      reason: "no-diff-after-done",
      detail: `coder said done ("${envelope.why}") but the diff is empty`,
      envelope,
      diff: changes,
      tokens,
      ...common,
    };
  }
  return { ok: true, envelope, diff: changes, tokens, ...common };
}

/** The last 4000 characters of the transcript, masked, for the repair call. */
function tail(transcript: string): string {
  return mask(transcript.slice(-4000));
}

/** The last top-level JSON object in `text` that looks like a coder reply (has `status` or `why`). */
export function lastReplyObject(text: string): unknown {
  const objects = jsonObjects(text);
  for (let i = objects.length - 1; i >= 0; i--) {
    const value = objects[i];
    if (value && typeof value === "object" && ("status" in value || "why" in value)) return value;
  }
  return undefined;
}

/** Every top-level `{...}` in `text` that parses as JSON, in order. */
function jsonObjects(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"' && depth > 0) inString = true;
    else if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        try {
          const value = JSON.parse(text.slice(start, i + 1)) as unknown;
          if (value && typeof value === "object" && !Array.isArray(value))
            out.push(value as Record<string, unknown>);
        } catch {
          // not JSON
        }
        start = -1;
      }
    }
  }
  return out;
}
