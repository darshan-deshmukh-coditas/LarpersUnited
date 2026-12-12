/**
 * Run a target's check commands (`npm run lint`, `card.testCommand` ...) and parse the JSON
 * reports that ESLint and Vitest/Jest write (M03).
 *
 * Commands come from the target's `package.json` or the card, so they run through the shell.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { logCommand } from "../telemetry/index.js";

export interface ExecResult {
  code: number;
  /** stdout and stderr, interleaved as they arrived. */
  output: string;
  ms: number;
  timedOut: boolean;
}

export async function exec(
  command: string,
  cwd: string,
  timeoutMs = 10 * 60_000,
  env: Record<string, string> = {},
): Promise<ExecResult> {
  const started = Date.now();
  const child = spawn(command, {
    cwd,
    shell: true,
    windowsHide: true,
    env: { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1", ...env },
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));

  let timedOut = false as boolean;
  const timer = setTimeout(() => {
    timedOut = true;
    killTree(child.pid);
  }, timeoutMs);
  const code = await new Promise<number>((resolve) => {
    child.on("error", (error) => {
      output += `\n[spawn error] ${error.message}\n`;
      resolve(1);
    });
    child.on("close", (exitCode) => {
      resolve(exitCode ?? 1);
    });
  });
  clearTimeout(timer);
  const result = { code: timedOut ? 124 : code, output, ms: Date.now() - started, timedOut };
  logCommand("gate.command", { command, cwd, ...result }); // telemetry hook: gate command, exit code, output
  return result;
}

export function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* gone */
      }
    }
  }
}

/** A repo-relative path with forward slashes. Copes with Windows short (8.3) and long forms of `root`. */
export function relative(root: string, file: string): string {
  const roots = [path.resolve(root)];
  try {
    roots.push(realpathSync.native(root));
  } catch {
    // root may not exist (tests)
  }
  const target = path.resolve(root, file);
  let best = path.relative(roots[0] ?? root, target);
  for (const candidate of roots) {
    const rel = path.relative(candidate, target);
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) best = rel;
  }
  return best.split(path.sep).join("/");
}

// ---------- ESLint ----------

export interface LintReport {
  count: number;
  byFile: Record<string, number>;
  /** First messages, `file:line rule message`, for the failure note. */
  messages: { file: string; line: number; rule: string; message: string }[];
}

interface EslintFileResult {
  filePath: string;
  errorCount: number;
  warningCount: number;
  messages: { ruleId: string | null; line?: number; message: string }[];
}

/** Parse an ESLint `--format json` report. Returns undefined when the file is missing or not JSON. */
export function readLintReport(file: string, root: string): LintReport | undefined {
  const data = readJson(file);
  if (!Array.isArray(data)) return undefined;
  const report: LintReport = { count: 0, byFile: {}, messages: [] };
  for (const entry of data as EslintFileResult[]) {
    const n = entry.errorCount + entry.warningCount;
    if (n === 0) continue;
    const rel = relative(root, entry.filePath);
    report.count += n;
    report.byFile[rel] = n;
    for (const message of entry.messages) {
      report.messages.push({
        file: rel,
        line: message.line ?? 0,
        rule: message.ruleId ?? "",
        message: message.message,
      });
    }
  }
  return report;
}

/** `npm run lint` plus the flags that make ESLint write a JSON report to `outFile`. */
export function lintCommandWithJson(command: string, outFile: string): string {
  const flags = `--format json --output-file "${outFile}"`;
  return /^npm (run )?\S+$/.test(command.trim()) ? `${command} -- ${flags}` : `${command} ${flags}`;
}

// ---------- Vitest / Jest ----------

export interface TestReport {
  total: number;
  passing: number;
  failed: number;
  byFile: Record<string, number>;
  /** `file > test name: first line of the failure`. */
  failures: string[];
  /** `file > test name` of every failed test (a suite that failed with no assertions is just `file`). */
  failedTests: string[];
}

interface JestLikeReport {
  numTotalTests?: number;
  numPassedTests?: number;
  numFailedTests?: number;
  testResults?: {
    name: string;
    message?: string;
    status?: string;
    assertionResults?: { status: string; fullName?: string; title?: string; failureMessages?: string[] }[];
  }[];
}

/** Parse a Vitest `--reporter=json` or Jest `--json` report. Undefined when missing or not JSON. */
export function readTestReport(file: string, root: string): TestReport | undefined {
  const data = readJson(file) as JestLikeReport | undefined;
  if (!data || typeof data !== "object" || !Array.isArray(data.testResults)) return undefined;
  const report: TestReport = {
    total: data.numTotalTests ?? 0,
    passing: data.numPassedTests ?? 0,
    failed: data.numFailedTests ?? 0,
    byFile: {},
    failures: [],
    failedTests: [],
  };
  for (const suite of data.testResults) {
    const rel = relative(root, suite.name);
    const assertions = suite.assertionResults ?? [];
    report.byFile[rel] = assertions.filter(
      (a) => a.status !== "skipped" && a.status !== "pending" && a.status !== "todo",
    ).length;
    for (const a of assertions) {
      if (a.status !== "failed") continue;
      const first = (a.failureMessages?.[0] ?? "").split("\n")[0] ?? "";
      const name = `${rel} > ${a.fullName ?? a.title ?? "?"}`;
      report.failures.push(`${name}: ${first}`);
      report.failedTests.push(name);
    }
    if (assertions.length === 0 && suite.status === "failed") {
      report.failures.push(
        `${rel}: ${(suite.message ?? "suite failed").split("\n").find((l) => l.trim()) ?? ""}`,
      );
      report.failedTests.push(rel);
      report.failed += 1;
    }
  }
  return report;
}

export type TestRunner = "vitest" | "jest" | "unknown";

/** Which runner a test command uses, looking through `npm test` / `npm run x` to the script. */
export function detectRunner(command: string, scripts: Record<string, string>): TestRunner {
  const npm = /^npm (?:run )?(\S+)/.exec(command.trim());
  const text = npm?.[1] ? `${command} ${scripts[npm[1]] ?? ""}` : command;
  if (/\bvitest\b/.test(text)) return "vitest";
  if (/\bjest\b/.test(text)) return "jest";
  return "unknown";
}

/** The test command plus the flags that make the runner write a JSON report to `outFile`. */
export function testCommandWithJson(command: string, runner: TestRunner, outFile: string): string {
  if (runner === "unknown") return command;
  const flags =
    runner === "vitest"
      ? `--reporter=default --reporter=json --outputFile.json="${outFile}"`
      : `--json --outputFile="${outFile}"`;
  return /^npm (run )?\S+$/.test(command.trim()) || /^npm test\b/.test(command.trim())
    ? `${command} -- ${flags}`
    : `${command} ${flags}`;
}

export function readScripts(dir: string): Record<string, string> {
  const pkg = readJson(path.join(dir, "package.json")) as { scripts?: Record<string, string> } | undefined;
  return pkg?.scripts ?? {};
}

function readJson(file: string): unknown {
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    return undefined;
  }
}
