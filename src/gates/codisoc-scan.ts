/**
 * The Codisoc Semgrep rules, and a built-in scanner that applies the same four rules (M09.07).
 *
 * `semgrep/*.yml` hold the rules. The gate runs them through semgrep when it is installed; when it is
 * not (semgrep has no native Windows build), `scanSource` applies the same checks, so the gate never
 * silently skips them. This mirrors `src/gates/sunset-css.ts`.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

/** `rules/codisoc/checkers/semgrep`, from `src/gates` and from `dist/gates`. */
export const SEMGREP_DIR = path.resolve(
  import.meta.dirname,
  "..",
  "..",
  "rules",
  "codisoc",
  "checkers",
  "semgrep",
);

export interface CodisocFinding {
  file: string;
  line: number;
  /** The checker name: `codisoc/raw-sql`. */
  checker: string;
  message: string;
}

const MESSAGES = {
  "codisoc/raw-sql":
    "Raw SQL is built from strings. Pass values through `replacements` or `bind`, and keep raw SQL in a repo.",
  "codisoc/zod-strict": "A Zod request schema must end in `.strict()`, so unknown keys are rejected.",
  "codisoc/rtk-tags": "Every RTK Query query needs `providesTags` and every mutation `invalidatesTags`.",
  "codisoc/no-data-slot": "Never target `data-slot` in app CSS or selectors (UI-05).",
} as const;

/** Replace comments with spaces so line numbers stay the same. */
const blank = (text: string): string =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, lead: string) => lead + " ".repeat(m.length - lead.length));

/** The text between the `(` at `open` and its matching `)`, skipping strings and template literals. */
function balanced(text: string, open: number): { inner: string; end: number } | undefined {
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (quote !== undefined) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return { inner: text.slice(open + 1, i), end: i };
    }
  }
  return undefined;
}

/** Split call arguments at top-level commas. */
function splitArgs(inner: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i] ?? "";
    if (quote !== undefined) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = undefined;
    } else if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth -= 1;
    else if (ch === "," && depth === 0) {
      args.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  args.push(inner.slice(start));
  return args.map((arg) => arg.trim()).filter((arg) => arg !== "");
}

/** Is this expression a string built from parts: a template with `${}`, or `+` with a non-literal side? */
function buildsString(expression: string): boolean {
  if (/^`[\s\S]*\$\{[\s\S]*`$/.test(expression)) return true;
  const parts: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < expression.length; i += 1) {
    const ch = expression[i] ?? "";
    if (quote !== undefined) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = undefined;
    } else if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth -= 1;
    else if (ch === "+" && depth === 0) {
      parts.push(expression.slice(start, i));
      start = i + 1;
    }
  }
  if (parts.length === 0) return false;
  parts.push(expression.slice(start));
  return parts.some((part) => !/^\s*(?:'[^']*'|"[^"]*"|`[^`$]*`)\s*$/.test(part));
}

const isTest = (file: string): boolean => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);

/** Apply the Codisoc Semgrep rules to one file's text. */
export function scanSource(file: string, source: string): CodisocFinding[] {
  const text = blank(source);
  const lineAt = (index: number): number => text.slice(0, index).split("\n").length;
  const found: CodisocFinding[] = [];
  const add = (checker: keyof typeof MESSAGES, index: number): void => {
    found.push({ file, line: lineAt(index), checker, message: MESSAGES[checker] });
  };

  if (/\.(?:css|scss)$/.test(file)) {
    for (const match of text.matchAll(/\[data-slot/g)) add("codisoc/no-data-slot", match.index);
    return found;
  }
  if (!/\.[cm]?[jt]sx?$/.test(file) || isTest(file)) return found;

  for (const match of text.matchAll(/\.query\s*(?:<[^>]*>)?\s*\(/g)) {
    const call = balanced(text, match.index + match[0].length - 1);
    const [first = "", ...rest] = call === undefined ? [] : splitArgs(call.inner);
    if (!buildsString(first)) continue;
    if (rest.some((arg) => /\b(?:replacements|bind)\b/.test(arg))) continue;
    add("codisoc/raw-sql", match.index);
  }

  if (/\.type\.[jt]s$/.test(file)) {
    for (const match of text.matchAll(/\bz\.object\s*\(/g)) {
      const call = balanced(text, match.index + match[0].length - 1);
      if (call === undefined || !/^\s*\.strict\s*\(\s*\)/.test(text.slice(call.end + 1))) {
        add("codisoc/zod-strict", match.index);
      }
    }
  }

  if (/injectEndpoints|createApi/.test(text)) {
    const tags = { query: "providesTags", mutation: "invalidatesTags" } as const;
    for (const match of text.matchAll(/\.(query|mutation)\s*(?:<[^>]*>)?\s*\(\s*\{/g)) {
      const kind = match[1] as keyof typeof tags;
      const call = balanced(text, match.index + match[0].lastIndexOf("(", match[0].length - 2));
      if (call !== undefined && !new RegExp(`\\b${tags[kind]}\\b`).test(call.inner)) {
        add("codisoc/rtk-tags", match.index);
      }
    }
  }
  return found;
}

/** Is semgrep on the PATH? */
export function hasSemgrep(): boolean {
  return spawnSync("semgrep", ["--version"], { stdio: "ignore", windowsHide: true }).status === 0;
}

/** Run the rules through semgrep over `dir`. Returns the findings, with the checker name from each rule's metadata. */
export function runSemgrep(dir: string): CodisocFinding[] {
  const run = spawnSync("semgrep", ["--config", SEMGREP_DIR, "--json", "--quiet", "--metrics=off", dir], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (run.error !== undefined || (run.status !== 0 && run.status !== 1)) {
    throw new Error(`semgrep failed: ${run.stderr || String(run.error)}`);
  }
  const parsed = JSON.parse(run.stdout) as {
    results: {
      path: string;
      start: { line: number };
      extra: { message: string; metadata?: { checker?: string } };
    }[];
  };
  return parsed.results.map((result) => ({
    file: path.relative(dir, result.path).split(path.sep).join("/"),
    line: result.start.line,
    checker: result.extra.metadata?.checker ?? "codisoc/unknown",
    message: result.extra.message,
  }));
}
