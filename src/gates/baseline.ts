/**
 * Baseline capture (M03, spec §2 station 0): run the target's own checks on the base commit and
 * record what "green" means before the factory changes anything, so "broke nothing" can be measured.
 *
 * Writes `<run>/baseline.json`. Other modules add sections with `register` (M04 screens, M06 sunset).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RunStore } from "../core/run-store.js";
import { headOf } from "../orchestrator/git.js";
import { BaselineSchema, type Baseline } from "./baseline-schema.js";
import {
  detectRunner,
  exec,
  lintCommandWithJson,
  readLintReport,
  readScripts,
  readTestReport,
  testCommandWithJson,
} from "./exec.js";

export type { Baseline } from "./baseline-schema.js";

/** A section another module adds to `baseline.json`, stored under its name. */
export type BaselineSection = (target: string, baseline: Baseline) => Promise<unknown>;

const sections = new Map<string, BaselineSection>();

/** Add a baseline section. Each runs after the core checks, in registration order. */
export function register(name: string, capture: BaselineSection): void {
  if (sections.has(name)) throw new Error(`Baseline section already registered: ${name}`);
  sections.set(name, capture);
}

/** Remove every registered section (tests). */
export function clearSections(): void {
  sections.clear();
}

export interface CaptureOptions {
  /** `if-missing` (default) installs only when `node_modules` is absent; `never` skips it. */
  install?: "if-missing" | "always" | "never";
  /** Per-command timeout. Default 10 minutes. */
  timeoutMs?: number;
  /** Where to write `baseline.json`. */
  store?: RunStore;
}

/** The command a target uses for a check, from its `package.json` scripts. */
export function commandsOf(target: string): Baseline["commands"] {
  const scripts = readScripts(target);
  const has = (name: string) => typeof scripts[name] === "string";
  return {
    install: existsSync(path.join(target, "package-lock.json")) ? "npm ci" : "npm install",
    ...(has("typecheck") ? { typecheck: "npm run typecheck" } : {}),
    ...(has("lint") ? { lint: "npm run lint" } : {}),
    ...(has("test") ? { test: "npm test" } : {}),
  };
}

export async function capture(target: string, options: CaptureOptions = {}): Promise<Baseline> {
  const root = path.resolve(target);
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  const commands = commandsOf(root);
  const scripts = readScripts(root);
  const timings: Record<string, number> = {};
  const scratch = mkdtempSync(path.join(os.tmpdir(), "factory-baseline-"));

  try {
    const mode = options.install ?? "if-missing";
    if (
      commands.install &&
      (mode === "always" || (mode === "if-missing" && !existsSync(path.join(root, "node_modules"))))
    ) {
      const result = await exec(commands.install, root, timeoutMs);
      timings.install = result.ms;
      if (result.code !== 0)
        throw new Error(`${commands.install} failed in ${root}:\n${result.output.slice(-4000)}`);
    }

    let typecheckGreen = true;
    if (commands.typecheck) {
      const result = await exec(commands.typecheck, root, timeoutMs);
      timings.typecheck = result.ms;
      typecheckGreen = result.code === 0;
    }

    let lint = { count: 0, byFile: {} as Record<string, number> };
    let lintGreen = true;
    if (commands.lint) {
      const report = path.join(scratch, "lint.json");
      const result = await exec(lintCommandWithJson(commands.lint, report), root, timeoutMs);
      timings.lint = result.ms;
      lintGreen = result.code === 0;
      const parsed = readLintReport(report, root);
      if (parsed) lint = parsed;
    }

    let tests = { total: 0, passing: 0, byFile: {} as Record<string, number> };
    let testGreen = true;
    if (commands.test) {
      const report = path.join(scratch, "test.json");
      const runner = detectRunner(commands.test, scripts);
      const result = await exec(testCommandWithJson(commands.test, runner, report), root, timeoutMs);
      timings.test = result.ms;
      testGreen = result.code === 0;
      const parsed = readTestReport(report, root);
      if (parsed) tests = parsed;
    }

    const baseline: Baseline = BaselineSchema.parse({
      commit: await headOf(root, "HEAD"),
      testCount: tests.total,
      passing: tests.passing,
      testsByFile: tests.byFile,
      lintCount: lint.count,
      lintByFile: lint.byFile,
      timings,
      commands,
      app: {
        ...(typeof scripts.dev === "string" ? { devCommand: "npm run dev" } : {}),
        ...(typeof scripts.start === "string" ? { startCommand: "npm start" } : {}),
      },
      green: { typecheck: typecheckGreen, lint: lintGreen, test: testGreen },
      sections: {},
    });

    for (const [name, section] of sections) baseline.sections[name] = await section(root, baseline);
    if (options.store) writeBaseline(options.store, baseline);
    return baseline;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function writeBaseline(store: RunStore, baseline: Baseline): string {
  return store.writeText("baseline.json", `${JSON.stringify(BaselineSchema.parse(baseline), null, 2)}\n`);
}
