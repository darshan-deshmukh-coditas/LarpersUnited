/**
 * The failure note (§1 idea 4): at most 5 lines, written after a failed attempt and fed to the
 * next one. It names the attempt, the gate, the first error, the files and what was tried.
 * Stored at `<run>/cards/<cardId>/notes/<n>.md`.
 */
import { mask } from "../context/truncate.js";
import type { RunStore } from "../core/run-store.js";

export interface FailureInfo {
  attempt: number;
  model: string;
  /** The gate (or step) that failed: `run-checks`, `review`, `no-diff-after-done` ... */
  gate: string;
  /** That gate's log, or the reason text. */
  log: string;
  files: readonly string[];
  /** What the coder said it did (its envelope `why`), or what the factory tried. */
  tried: string;
}

const MAX_LINE = 240;

const clip = (text: string): string => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > MAX_LINE ? `${one.slice(0, MAX_LINE - 1)}…` : one;
};

/** The first line of a log that looks like an error, else its first non-empty line. */
export function firstErrorLine(log: string): string {
  const lines = log
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const body = lines.slice(1);
  const error = body.find((line) =>
    /error|fail|expected|✗|×|assert|cannot|not found|\bTS\d{4}\b/i.test(line),
  );
  return error ?? body[0] ?? lines[0] ?? "(no output)";
}

export function formatFailureNote(info: FailureInfo): string {
  const headline = info.log.split(/\r?\n/).find((line) => line.trim() !== "") ?? info.gate;
  const files =
    info.files.length === 0
      ? "(none)"
      : info.files.slice(0, 8).join(", ") + (info.files.length > 8 ? ", …" : "");
  return [
    clip(`attempt ${String(info.attempt)} failed at ${info.gate} (model ${info.model})`),
    clip(`why: ${headline}`),
    clip(`first error: ${firstErrorLine(info.log)}`),
    clip(`files: ${files}`),
    clip(`tried: ${info.tried || "(nothing reported)"}`),
  ]
    .map((line) => mask(line))
    .join("\n");
}

/** Write the note for attempt `info.attempt` and return it. */
export function writeFailureNote(
  store: RunStore,
  cardId: string,
  info: FailureInfo,
): { file: string; text: string } {
  const text = formatFailureNote(info);
  const safeId = cardId.replace(/[^A-Za-z0-9._-]/g, "_");
  const file = store.writeText(`cards/${safeId}/notes/${String(info.attempt)}.md`, `${text}\n`);
  return { file, text };
}
