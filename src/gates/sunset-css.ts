/**
 * The CSS pass of `sunsetLintGate` (M06.04, spec §7d). ESLint reads only `.jsx`/`.tsx`, so changed
 * `.css` files are checked for UI-07 (setting `--sunset-*`/`--sn-*`), UI-08 (own `gap`, card
 * width or height) and UI-05 (`data-slot` selectors).
 *
 * The rules live in `semgrep/sunset-css.yaml` and run through semgrep when it is installed. When
 * it is not, `scanCss` applies the same four rules, so the gate never silently skips CSS.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LintViolation } from "./sunset-lint.js";
import { hashLine } from "./sunset-lint.js";

export const isCssFile = (file: string): boolean => /\.(?:css|scss)$/.test(file);

export const CSS_RULES = {
  tokenOverride: {
    id: "sunset-css/no-token-override",
    message: "Never set a --sunset-* or --sn-* variable (UI-07).",
  },
  ownGap: { id: "sunset-css/no-own-gap", message: "No own gap: blocks are 12px apart (UI-08)." },
  cardSize: { id: "sunset-css/card-size", message: "No card heights or widths (UI-08)." },
  dataSlot: { id: "sunset-css/no-data-slot", message: "Never target Sunset's data-slot attributes (UI-05)." },
} as const;

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function semgrepRulesPath(): string {
  const candidates = [
    path.join(HERE, "semgrep", "sunset-css.yaml"),
    path.resolve(HERE, "..", "..", "src", "gates", "semgrep", "sunset-css.yaml"),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) throw new Error("semgrep/sunset-css.yaml not found next to the gates.");
  return found;
}

/** Replace comments with spaces so line numbers stay the same. */
const blank = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));

/** The built-in scanner: the same four rules as `semgrep/sunset-css.yaml`. */
export function scanCss(file: string, source: string): LintViolation[] {
  const text = blank(source);
  const lines = source.split(/\r?\n/);
  const lineAt = (index: number): number => text.slice(0, index).split("\n").length;
  const found: LintViolation[] = [];
  const add = (rule: { id: string; message: string }, index: number): void => {
    const line = lineAt(index);
    found.push({
      file,
      line,
      ruleId: rule.id,
      message: rule.message,
      lineHash: hashLine(lines[line - 1] ?? ""),
    });
  };

  for (const block of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = block[1] ?? "";
    const body = block[2] ?? "";
    const bodyStart = block.index + selector.length + 1;
    for (const slot of selector.matchAll(/\[data-slot/g)) add(CSS_RULES.dataSlot, block.index + slot.index);
    for (const declaration of body.matchAll(/([\w-]+)\s*:/g)) {
      const prop = declaration[1] ?? "";
      const at = bodyStart + declaration.index;
      if (/^--(?:sunset|sn)-/.test(prop)) add(CSS_RULES.tokenOverride, at);
      else if (/^(?:row-|column-)?gap$/.test(prop)) add(CSS_RULES.ownGap, at);
      else if (/card/i.test(selector) && /^(?:min-|max-)?(?:width|height)$/.test(prop))
        add(CSS_RULES.cardSize, at);
    }
  }
  return found;
}

interface SemgrepOutput {
  results?: { check_id: string; path: string; start: { line: number }; extra: { message: string } }[];
}

function semgrep(dir: string, files: readonly string[]): Promise<SemgrepOutput | undefined> {
  return new Promise((resolve) => {
    const child = spawn(
      "semgrep",
      ["--config", semgrepRulesPath(), "--json", "--quiet", "--metrics", "off", "--", ...files],
      { cwd: dir, windowsHide: true },
    );
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.on("error", () => {
      resolve(undefined);
    });
    child.on("close", () => {
      try {
        resolve(JSON.parse(stdout) as SemgrepOutput);
      } catch {
        resolve(undefined); // not installed, or it failed: use the built-in scanner
      }
    });
  });
}

/** Check changed `.css` files (repo-relative) in `dir`. */
export async function checkSunsetCss(dir: string, files: readonly string[]): Promise<LintViolation[]> {
  const targets = files.filter((file) => isCssFile(file) && existsSync(path.join(dir, file)));
  if (targets.length === 0) return [];

  // The built-in scanner always runs: semgrep can return an empty result on Windows (path
  // filters), which must not pass a file the scanner would fail. Semgrep hits are added on top.
  const builtIn = targets.flatMap((file) => scanCss(file, readFileSync(path.join(dir, file), "utf8")));
  const output = await semgrep(dir, targets);
  if (output?.results !== undefined) {
    const extra = output.results.map((hit) => {
      const file = hit.path.split(path.sep).join("/");
      const lines = readFileSync(path.join(dir, file), "utf8").split(/\r?\n/);
      return {
        file,
        line: hit.start.line,
        ruleId: hit.check_id.split(".").pop() ?? hit.check_id,
        message: hit.extra.message,
        lineHash: hashLine(lines[hit.start.line - 1] ?? ""),
      };
    });
    const seen = new Set(builtIn.map((v) => `${v.file}:${String(v.line)}:${v.ruleId}`));
    return [...builtIn, ...extra.filter((v) => !seen.has(`${v.file}:${String(v.line)}:${v.ruleId}`))];
  }
  return builtIn;
}
