/**
 * Tool-output truncation and secret masking (M01, spec §3 "Tool output is truncated … masks secrets").
 *
 * Everything that reaches a prompt or a log passes through `mask`. Long output keeps its head and
 * its last 40 lines; the full (masked) text is stored under `<dir>/full/<handle>.txt`.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { secretValues } from "../core/config.js";

const MASK = "***";

/** Values shorter than this aren't masked on their own: they would shred ordinary text. */
const MIN_SECRET_LENGTH = 4;

/** Token shapes masked whatever their value; the first group is kept. */
const PATTERNS: RegExp[] = [
  /(\bBearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
  /(\b(?:refresh_token|access_token|id_token|client_secret)["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi,
  /(_authToken\s*=\s*)[^\s"']+/g,
];

/** Replace every secret value and every known token shape with `***`. */
export function mask(text: string, secrets: readonly string[] = secretValues()): string {
  let out = text;
  const values = [...new Set(secrets)]
    .filter((value) => value.length >= MIN_SECRET_LENGTH)
    .sort((a, b) => b.length - a.length);
  for (const value of values) out = out.split(value).join(MASK);
  for (const pattern of PATTERNS) out = out.replace(pattern, `$1${MASK}`);
  return out;
}

export interface TruncateOptions {
  /** Folder that holds `full/<handle>.txt`, normally the run's `logs/` folder. */
  dir: string;
  /** Lines kept from the start. Default 20. */
  head?: number;
  /** Lines kept from the end. Default 40. */
  tail?: number;
  /** Override the secrets to mask (tests). Default: `secretValues()`. */
  secrets?: readonly string[];
}

export interface Truncated {
  text: string;
  /** Present only when lines were cut; `expand(handle)` returns the full text. */
  handle?: string;
}

const HANDLE = /^[0-9a-f]{16}$/;

/** Mask `text`, then keep its head and tail lines with a `[… N lines …]` marker between them. */
export function truncate(text: string, options: TruncateOptions): Truncated {
  const head = options.head ?? 20;
  const tail = options.tail ?? 40;
  const masked = mask(text, options.secrets);
  const lines = masked.split("\n");
  if (lines.length <= head + tail) return { text: masked };

  const handle = createHash("sha256").update(masked).digest("hex").slice(0, 16);
  const fullDir = path.join(options.dir, "full");
  mkdirSync(fullDir, { recursive: true });
  writeFileSync(path.join(fullDir, `${handle}.txt`), masked);

  const cut = lines.length - head - tail;
  const kept = [...lines.slice(0, head), `[… ${String(cut)} lines …]`, ...lines.slice(lines.length - tail)];
  return { text: kept.join("\n"), handle };
}

/** The full (masked) text behind a handle from `truncate`. */
export function expand(handle: string, options: { dir: string }): string {
  if (!HANDLE.test(handle)) throw new Error(`Not a truncation handle: ${handle}`);
  return readFileSync(path.join(options.dir, "full", `${handle}.txt`), "utf8");
}
