/**
 * Redaction for the verbose log and the log shipper (event rule: "logs as verbose as possible").
 *
 * Nothing reaches `verbose.jsonl` or the log endpoint before it passes through a `Redactor`:
 * - every value of a secret-looking env var (the names in `.env.example`, `*_API_KEY`, `*_TOKEN`,
 *   `*SECRET*`, `*PASSWORD*`, `*_KEY`) is replaced by `[REDACTED:<NAME>]`;
 * - generic token shapes (Bearer, sk-, ghp_, github_pat_, AIza, nvapi-, gsk_, xox?-, JWTs, `key=` in
 *   URLs) are replaced by `[REDACTED:<shape>]`, whatever their value.
 *
 * Values are read from `process.env` once, when the redactor is built. `.env` is never read here
 * (only `.env.example`, for the NAMES), so its contents can never be logged by this module.
 */
import { existsSync, readFileSync } from "node:fs";

/** Values shorter than this are not masked on their own: they would shred ordinary text. */
export const MIN_SECRET_LENGTH = 6;

/** Env var names whose values are settings, not secrets, even when `.env.example` lists them. */
const NOT_SECRET =
  /^(?:ENV|NODE_ENV|.*_FORMAT|.*_ENABLED|.*_MODEL|.*_MODE|.*_MINUTES|.*_SECONDS|.*_CONCURRENCY|.*_PARALLEL|.*_MAIN|.*_PR|.*_ISSUES|.*_VERBOSE|.*_SINCE|FACTORY_TEST_CLAUDE|FACTORY_TEST_CLAUDE_MAX_USD)$/;

/** Name shapes that always count as secret. */
const SECRET_NAME = /(?:_API_KEY|_KEY|_TOKEN|SECRET|PASSWORD|_PAT|_URL)$|SECRET|PASSWORD|TOKEN/i;

/** Token shapes masked whatever their value. The capture group 1 (if any) is kept. */
const PATTERNS: readonly { name: string; re: RegExp }[] = [
  { name: "bearer", re: /(\bBearer\s+)[A-Za-z0-9\-._~+/]{8,}=*/gi },
  { name: "basic", re: /(\bBasic\s+)[A-Za-z0-9+/]{12,}=*/g },
  { name: "github_pat", re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { name: "github", re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
  { name: "openai", re: /\bsk-[A-Za-z0-9_-]{16,}/g },
  { name: "google", re: /\bAIza[0-9A-Za-z_-]{30,}/g },
  { name: "nvidia", re: /\bnvapi-[A-Za-z0-9_-]{20,}/g },
  { name: "llm_token", re: /\bllm_[A-Za-z0-9_-]{12,}/g },
  { name: "groq", re: /\bgsk_[A-Za-z0-9]{20,}/g },
  { name: "slack", re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { name: "jwt", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { name: "private_key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  {
    name: "query",
    re: /([?&](?:key|api_key|apikey|token|access_token|auth|password|secret|client_secret)=)[^&\s"'#]+/gi,
  },
  { name: "email", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g },
  {
    name: "assignment",
    re: /(\b(?:refresh_token|access_token|id_token|client_secret|api_key|apikey|password|_authToken)["']?\s*[:=]\s*["']?)[^\s"'&,;}]{4,}/gi,
  },
];

/**
 * Organisation names that must never reach a log, the endpoint or the public repo, in any casing
 * and inside longer words (e.g. a scoped package name). Kept base64-encoded so the names never
 * appear in this repo's own source; add more (e.g. a client name) with `FACTORY_MASK_WORDS=a,b`.
 */
const MASKED_ORG_WORDS_B64 = ["Y29kaXRhcw==", "Y29kaXNvYw=="];

let orgPattern: RegExp | undefined;
let orgPatternKey = "";

function orgRegex(env: Readonly<Record<string, string | undefined>> = process.env): RegExp | undefined {
  const extra = (env["FACTORY_MASK_WORDS"] ?? "")
    .split(",")
    .map((word) => word.trim())
    .filter((word) => word.length >= 3);
  const words = [...MASKED_ORG_WORDS_B64.map((b64) => Buffer.from(b64, "base64").toString("utf8")), ...extra];
  const key = words.join("\u0000");
  if (key !== orgPatternKey) {
    orgPatternKey = key;
    orgPattern = words.length
      ? new RegExp(words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi")
      : undefined;
  }
  return orgPattern;
}

/** Replace every organisation name (any casing, also inside words) with `[org]`. */
export function maskOrg(text: string, env?: Readonly<Record<string, string | undefined>>): string {
  const re = orgRegex(env);
  if (!re) return text;
  re.lastIndex = 0;
  return text.replace(re, "[org]");
}

/** The names listed in a `.env.example` style file (`NAME=` lines, comments skipped). */
export function envNamesIn(file: string): string[] {
  if (!existsSync(file)) return [];
  const names: string[] = [];
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (match?.[1]) names.push(match[1]);
  }
  return names;
}

/** Is `name` a var whose value must never be logged? */
/** Names that hold settings (model, mode, minutes, on/off), never secrets: shown as they are. */
export function isSettingName(name: string): boolean {
  return NOT_SECRET.test(name);
}

export function isSecretName(name: string, listed: ReadonlySet<string> = new Set()): boolean {
  if (NOT_SECRET.test(name)) return false;
  return listed.has(name) || SECRET_NAME.test(name);
}

export class Redactor {
  /** [value, NAME], longest value first, so a value that contains another wins. */
  private readonly values: readonly [string, string][];

  constructor(secrets: Readonly<Record<string, string>>) {
    const byValue = new Map<string, string>();
    for (const [name, value] of Object.entries(secrets)) {
      if (value.length < MIN_SECRET_LENGTH || byValue.has(value)) continue;
      byValue.set(value, name);
    }
    this.values = [...byValue].sort((a, b) => b[0].length - a[0].length);
  }

  /** Build from an env (default `process.env`) and the names in `.env.example`. */
  static fromEnv(
    env: Readonly<Record<string, string | undefined>> = process.env,
    exampleNames: readonly string[] = [],
  ): Redactor {
    const listed = new Set(exampleNames);
    const secrets: Record<string, string> = {};
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined || value.trim() === "") continue;
      if (isSecretName(name, listed)) secrets[name] = value.trim();
    }
    return new Redactor(secrets);
  }

  /** How many distinct secret values this redactor knows (for a startup log line; never the values). */
  get size(): number {
    return this.values.length;
  }

  /** The NAMES of the vars it masks (safe to log). */
  names(): string[] {
    return [...new Set(this.values.map(([, name]) => name))].sort();
  }

  redact(text: string): string {
    let out = text;
    for (const [value, name] of this.values) {
      if (out.includes(value)) out = out.split(value).join(`[REDACTED:${name}]`);
    }
    for (const { name, re } of PATTERNS) {
      re.lastIndex = 0;
      out = out.replace(re, (...args: unknown[]) => {
        const keep = typeof args[1] === "string" ? args[1] : "";
        return `${keep}[REDACTED:${name}]`;
      });
    }
    return maskOrg(out);
  }

  /** Redact every string (keys included) inside a JSON-like value. */
  redactDeep(value: unknown, depth = 0): unknown {
    if (typeof value === "string") return this.redact(value);
    if (depth > 40) return "[too deep]";
    if (Array.isArray(value)) return value.map((item) => this.redactDeep(item, depth + 1));
    if (value instanceof Error) {
      return { name: value.name, message: this.redact(value.message), stack: this.redact(value.stack ?? "") };
    }
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, inner]) => [this.redact(key), this.redactDeep(inner, depth + 1)]),
      );
    }
    return value;
  }
}
