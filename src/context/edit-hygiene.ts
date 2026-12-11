/**
 * Edit hygiene for weak models (M10.08, spec §3 "Edit hygiene for weak models").
 *
 * Small free models send search blocks with the wrong line endings, tabs where the file has spaces
 * and curly quotes where the file has straight ones. These helpers make search/replace tolerant of
 * that, pick whole-file rewrites for small files on tier S, and turn malformed tool-argument JSON
 * into a feedback string for the model instead of a crash. M03's coder wrapper uses them.
 */

import type { Tier } from "./packer.js";

/** Files under this many lines are rewritten whole on tier S. */
const WHOLE_FILE_MAX_LINES = 200;

/** Longest raw-argument snippet echoed back to the model. */
const SNIPPET_MAX = 200;

const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032\u2035]/g;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u2033\u2036]/g;
const NBSP = /[\u00A0\u2007\u202F]/g;

/**
 * Normalize text for matching: CRLF/CR to LF, tabs to two spaces, trailing whitespace stripped per
 * line, curly quotes and primes to straight quotes, non-breaking spaces to plain spaces.
 */
export function normalizeForMatch(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(NBSP, " ")
    .replace(/\t/g, "  ")
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n");
}

export type SearchReplaceResult = { ok: true; content: string } | { ok: false; error: string };

/** Count non-overlapping occurrences of `needle` in `haystack`, stopping at 2. */
function countUpToTwo(haystack: string, needle: string): number {
  const first = haystack.indexOf(needle);
  if (first < 0) return 0;
  return haystack.indexOf(needle, first + needle.length) < 0 ? 1 : 2;
}

/** A line of the file with its own ending ("", "\n", "\r\n" or "\r"). */
interface Line {
  text: string;
  eol: string;
}

function splitLines(content: string): Line[] {
  const lines: Line[] = [];
  const re = /\r\n|\r|\n/g;
  let start = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    lines.push({ text: content.slice(start, match.index), eol: match[0] });
    start = match.index + match[0].length;
  }
  if (start < content.length) lines.push({ text: content.slice(start), eol: "" });
  return lines;
}

/** Key a line is compared by: normalized, with indentation ignored. */
function lineKey(text: string): string {
  return normalizeForMatch(text).trimStart();
}

/** The file's main line ending, for writing the replacement in the same style. */
function dominantEol(lines: readonly Line[]): string {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (const { eol } of lines) {
    if (eol === "\r\n") crlf++;
    else if (eol === "\n") lf++;
    else if (eol === "\r") cr++;
  }
  if (crlf >= lf && crlf >= cr && crlf > 0) return "\r\n";
  if (cr > lf) return "\r";
  return "\n";
}

/**
 * Replace `search` with `replace` in `content`. An exact match is tried first; failing that, lines
 * are compared after `normalizeForMatch` (indentation ignored) and the replacement is spliced over
 * the original lines, written with the file's own line endings. Never throws: a missing or
 * ambiguous search block comes back as an error string for the model.
 */
export function applySearchReplace(content: string, search: string, replace: string): SearchReplaceResult {
  if (search.trim() === "") {
    return { ok: false, error: "The search block is empty. Quote the exact lines to replace." };
  }

  const exact = countUpToTwo(content, search);
  if (exact === 1) return { ok: true, content: content.replace(search, () => replace) };
  if (exact > 1) {
    return {
      ok: false,
      error:
        "The search block matches more than one place in the file. Add surrounding lines so it matches once.",
    };
  }

  const searchKeys = normalizeForMatch(search).split("\n").map(lineKey);
  while (searchKeys.length > 0 && searchKeys[searchKeys.length - 1] === "") searchKeys.pop();
  while (searchKeys.length > 0 && searchKeys[0] === "") searchKeys.shift();
  const lines = splitLines(content);
  const keys = lines.map((line) => lineKey(line.text));

  const starts: number[] = [];
  for (let i = 0; i + searchKeys.length <= keys.length && starts.length < 2; i++) {
    if (searchKeys.every((key, j) => keys[i + j] === key)) starts.push(i);
  }
  const start = starts[0];
  if (start === undefined) {
    return {
      ok: false,
      error:
        "The search block was not found in the file, even ignoring whitespace and quote style. Re-read the file and quote the lines exactly.",
    };
  }
  if (starts.length > 1) {
    return {
      ok: false,
      error:
        "The search block matches more than one place in the file. Add surrounding lines so it matches once.",
    };
  }

  const end = start + searchKeys.length;
  const eol = dominantEol(lines);
  const lastEol = lines[end - 1]?.eol ?? "";
  const body = replace.replace(/\r\n?/g, "\n");
  const trailing = body.endsWith("\n");
  const bodyLines = (trailing ? body.slice(0, -1) : body).split("\n");
  const spliced = body === "" ? "" : bodyLines.join(eol) + (trailing ? eol : lastEol);

  const before = lines
    .slice(0, start)
    .map((line) => line.text + line.eol)
    .join("");
  const after = lines
    .slice(end)
    .map((line) => line.text + line.eol)
    .join("");
  return { ok: true, content: before + spliced + after };
}

/** Whether to ask for a whole-file rewrite instead of search/replace: tier S and under 200 lines. */
export function preferWholeFile(lines: number, tier: Tier): boolean {
  return tier === "S" && lines < WHOLE_FILE_MAX_LINES;
}

export type ToolArgResult = { ok: true; value: unknown } | { ok: false; error: string };

function snippet(raw: string): string {
  const flat = raw.replace(/\s+/g, " ").trim();
  return flat.length > SNIPPET_MAX ? `${flat.slice(0, SNIPPET_MAX)}…` : flat;
}

/**
 * Parse tool-argument JSON. On failure, return a short error to feed back to the model (what was
 * wrong, a snippet of what it sent, "send valid JSON") rather than throwing.
 */
export function toolArgError(raw: unknown): ToolArgResult {
  if (typeof raw !== "string") {
    return {
      ok: false,
      error: `Tool arguments must be a JSON string, got ${raw === null ? "null" : typeof raw}. Send valid JSON.`,
    };
  }
  if (raw.trim() === "") {
    return { ok: false, error: "Tool arguments were empty. Send valid JSON." };
  }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: `Tool arguments were not valid JSON (${reason}). You sent: ${snippet(raw)}. Send valid JSON.`,
    };
  }
}
