/**
 * Run-checks gate (§2 station 4): the target's typecheck and lint, then `card.testCommand`,
 * run in the card's worktree.
 *
 * - typecheck must pass (when it passed on the baseline);
 * - lint is compared per file with the baseline, so only new problems fail;
 * - the card's tests must pass. Their counts go in `data` (`{ passing, total, failed, testsByFile }`)
 *   for tests-required and for the status reporter (M13).
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Citation } from "../core/schemas.js";
import {
  detectRunner,
  exec,
  lintCommandWithJson,
  readLintReport,
  readScripts,
  readTestReport,
  testCommandWithJson,
} from "./exec.js";
import type { Gate, GateResult } from "./gate.js";

export interface RunChecksOptions {
  /** Per-command timeout. Default 10 minutes. */
  timeoutMs?: number;
}

export function createRunChecksGate(options: RunChecksOptions = {}): Gate {
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  return {
    name: "run-checks",
    async run({ worktree, card, baseline }): Promise<GateResult> {
      const dir = worktree.dir;
      const scratch = mkdtempSync(path.join(os.tmpdir(), "factory-checks-"));
      const steps: string[] = [];
      try {
        // 1. typecheck
        const typecheck = baseline.commands.typecheck;
        if (typecheck) {
          const result = await exec(typecheck, dir, timeoutMs);
          steps.push(`typecheck: exit ${String(result.code)} in ${String(result.ms)} ms`);
          if (result.code !== 0 && baseline.green.typecheck) {
            return fail("typecheck", `${typecheck} failed`, result.output, steps);
          }
        }

        // 2. lint, per file against the baseline
        const lint = baseline.commands.lint;
        if (lint) {
          const report = path.join(scratch, "lint.json");
          const result = await exec(lintCommandWithJson(lint, report), dir, timeoutMs);
          const parsed = readLintReport(report, dir);
          if (parsed) {
            const worse = Object.entries(parsed.byFile).filter(
              ([file, n]) => n > (baseline.lintByFile[file] ?? 0),
            );
            steps.push(
              `lint: ${String(parsed.count)} problem(s), ${String(worse.length)} file(s) worse than baseline`,
            );
            if (worse.length > 0) {
              const files = new Set(worse.map(([file]) => file));
              const messages = parsed.messages.filter((m) => files.has(m.file));
              const citations: Citation[] = messages.map((m) => ({ file: m.file, line: m.line }));
              return fail(
                "lint",
                `new lint problems in ${[...files].join(", ")}`,
                messages.map((m) => `${m.file}:${String(m.line)} ${m.rule} ${m.message}`).join("\n"),
                steps,
                { files: [...files], citations },
              );
            }
          } else {
            steps.push(`lint: exit ${String(result.code)} (no JSON report)`);
            if (result.code !== 0 && baseline.green.lint)
              return fail("lint", `${lint} failed`, result.output, steps);
          }
        }

        // 3. the card's tests
        const report = path.join(scratch, "test.json");
        const runner = detectRunner(card.testCommand, readScripts(dir));
        const result = await exec(testCommandWithJson(card.testCommand, runner, report), dir, timeoutMs);
        const tests = readTestReport(report, dir);
        const data = {
          step: "test",
          exitCode: result.code,
          passing: tests?.passing ?? 0,
          total: tests?.total ?? 0,
          failed: tests?.failed ?? 0,
          testsByFile: tests?.byFile ?? {},
          failedTests: tests?.failedTests ?? [],
          counted: tests !== undefined,
        };
        steps.push(
          `tests: ${String(data.passing)} of ${String(data.total)} passing (exit ${String(result.code)})`,
        );
        if (result.code !== 0 || data.failed > 0) {
          const detail = tests?.failures.length
            ? `${tests.failures.join("\n")}\n\n${result.output}`
            : result.output;
          return { ...fail("test", `${card.testCommand} failed`, detail, steps), data };
        }
        return {
          ok: true,
          log: ["run-checks: all green", ...steps].join("\n"),
          evidence: { files: [] },
          data,
        };
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },
  };
}

function fail(
  step: string,
  headline: string,
  output: string,
  steps: string[],
  evidence: GateResult["evidence"] = { files: [] },
): GateResult {
  return {
    ok: false,
    log: [`run-checks: ${step} failed: ${headline}`, ...steps, "", output.trim()].join("\n"),
    evidence,
    data: { step },
  };
}

export const runChecksGate = createRunChecksGate();
