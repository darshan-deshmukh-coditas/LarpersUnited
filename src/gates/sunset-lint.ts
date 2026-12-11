/**
 * Sunset lint gate (M06.03, spec §7d): runs the factory's own `eslint-sunset.config.mjs` with
 * `--max-warnings 0` on the `.jsx`/`.tsx` files a card changed, and fails on violations that are
 * not in the baseline. `sunset/icon-weight`, `no-own-gap` and `card-size` ship as warnings, so
 * `--max-warnings 0` makes them fail too.
 *
 * `lintFiles` is shared with the baseline capture (M06.05); the CSS pass (M06.04) is added to
 * the same gate.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Citation } from "../core/schemas.js";
import type { Gate, GateResult } from "./gate.js";
import { readSunsetBaseline, type LintEntry } from "./sunset-baseline-schema.js";
import { checkSunsetCss, isCssFile } from "./sunset-css.js";

export interface LintViolation {
  file: string;
  line: number;
  ruleId: string;
  message: string;
  /** Hash of the line's text, so a violation still matches after its line moves. */
  lineHash: string;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

export const isLintable = (file: string): boolean => /\.(?:jsx|tsx)$/.test(file);

/** The factory's config file. After `tsc` the `.mjs` stays in `src/`, so look there too. */
export function sunsetConfigPath(): string {
  const candidates = [
    path.join(HERE, "eslint-sunset.config.mjs"),
    path.resolve(HERE, "..", "..", "src", "gates", "eslint-sunset.config.mjs"),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) throw new Error("eslint-sunset.config.mjs not found next to the gates.");
  return found;
}

export const hashLine = (text: string): string =>
  createHash("sha1").update(text.trim()).digest("hex").slice(0, 12);

interface EslintMessage {
  ruleId: string | null;
  message: string;
  line: number;
  severity: number;
}
interface EslintResult {
  filePath: string;
  messages: EslintMessage[];
}

function runNode(
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

/**
 * Run the Sunset rules on `files` (repo-relative) in `dir`, with `--max-warnings 0` semantics:
 * every message, warning or error, is a violation.
 */
export async function lintFiles(dir: string, files: readonly string[]): Promise<LintViolation[]> {
  const targets = files.filter((file) => isLintable(file) && existsSync(path.join(dir, file)));
  if (targets.length === 0) return [];
  const eslint = path.join(path.dirname(require.resolve("eslint/package.json")), "bin", "eslint.js");
  const result = await runNode(
    [
      eslint,
      "--config",
      sunsetConfigPath(),
      "--max-warnings",
      "0",
      "--no-warn-ignored",
      "-f",
      "json",
      "--",
      ...targets,
    ],
    dir,
    { ...process.env, FACTORY_SUNSET_TARGET: dir },
  );
  let parsed: EslintResult[];
  try {
    parsed = JSON.parse(result.stdout) as EslintResult[];
  } catch {
    // ESLint could not run at all (bad config, missing package): the gate must fail, not pass.
    throw new Error(
      `ESLint did not produce a report (exit ${String(result.code)}):\n${(result.stderr || result.stdout).slice(-2000)}`,
    );
  }
  const violations: LintViolation[] = [];
  for (const entry of parsed) {
    const file = path.relative(dir, entry.filePath).split(path.sep).join("/");
    const lines = readFileSync(entry.filePath, "utf8").split(/\r?\n/);
    for (const message of entry.messages) {
      violations.push({
        file,
        line: message.line,
        ruleId: message.ruleId ?? "parse-error",
        message: message.message,
        lineHash: hashLine(lines[message.line - 1] ?? ""),
      });
    }
  }
  return violations;
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage"]);

/** Every file under `dir` whose name matches `test` (repo-relative, forward slashes). */
export function listFiles(dir: string, test: (file: string) => boolean, sub = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(path.join(dir, sub))) {
    if (SKIP_DIRS.has(name)) continue;
    const rel = sub === "" ? name : `${sub}/${name}`;
    if (statSync(path.join(dir, rel)).isDirectory()) out.push(...listFiles(dir, test, rel));
    else if (test(rel)) out.push(rel);
  }
  return out;
}

const keyOf = (file: string, ruleId: string, lineHash: string): string => `${file}|${ruleId}|${lineHash}`;

/** Drop violations the baseline already has. Each baseline entry cancels one violation. */
export function subtractBaseline<T extends { file: string; ruleId: string; lineHash: string }>(
  found: readonly T[],
  baseline: readonly LintEntry[],
): T[] {
  const budget = new Map<string, number>();
  for (const entry of baseline) {
    const key = keyOf(entry.file, entry.ruleId, entry.lineHash);
    budget.set(key, (budget.get(key) ?? 0) + 1);
  }
  return found.filter((violation) => {
    const key = keyOf(violation.file, violation.ruleId, violation.lineHash);
    const left = budget.get(key) ?? 0;
    if (left === 0) return true;
    budget.set(key, left - 1);
    return false;
  });
}

export const sunsetLintGate: Gate = {
  name: "sunset-lint",
  service: "sunset",
  async run({ worktree, baseline, diff }): Promise<GateResult> {
    const changed = diff.files.filter((f) => f.status !== "D").map((f) => f.path);
    const known = readSunsetBaseline(baseline).sunsetLint;

    const found = await lintFiles(worktree.dir, changed);
    const css = await checkSunsetCss(
      worktree.dir,
      changed.filter((file) => isCssFile(file)),
    );
    const fresh = subtractBaseline([...found, ...css], known);

    if (fresh.length === 0) {
      return {
        ok: true,
        log: `sunset-lint: ${String(changed.length)} changed file(s) checked, no new Sunset violations`,
        evidence: { files: [] },
        data: { checked: changed.length, existing: found.length + css.length },
      };
    }
    const citations: Citation[] = fresh.map((v) => ({ file: v.file, line: v.line }));
    return {
      ok: false,
      log: [
        `sunset-lint: ${String(fresh.length)} new Sunset violation(s)`,
        ...fresh.map((v) => `${v.file}:${String(v.line)} ${v.ruleId} ${v.message}`),
      ].join("\n"),
      evidence: { files: [...new Set(fresh.map((v) => v.file))], citations },
      data: { violations: fresh.map(({ file, line, ruleId }) => ({ file, line, ruleId })) },
    };
  },
};
