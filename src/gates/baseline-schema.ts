/**
 * The shape of `<run>/baseline.json` (M03, spec §2 station 0). `baseline.ts` writes it;
 * gates, M08 and M13 read it.
 */
import { z } from "zod";

const CountsSchema = z.record(z.string(), z.number().int().nonnegative());

export const BaselineSchema = z.object({
  /** The base commit the checks ran on. */
  commit: z.string(),
  /** Tests found by the full suite, and how many passed. */
  testCount: z.number().int().nonnegative(),
  passing: z.number().int().nonnegative(),
  /** Tests per test file (path relative to the repo, forward slashes). */
  testsByFile: CountsSchema,
  /** Lint problems (errors + warnings), total and per file. */
  lintCount: z.number().int().nonnegative(),
  lintByFile: CountsSchema,
  /** Milliseconds per step: install, typecheck, lint, test. */
  timings: z.record(z.string(), z.number().nonnegative()),
  /** The commands used, as run in the target (`npm run typecheck` ...). Unset when the script is missing. */
  commands: z.object({
    install: z.string().optional(),
    typecheck: z.string().optional(),
    lint: z.string().optional(),
    test: z.string().optional(),
  }),
  /** How to run the app, for M04 and M08. */
  app: z.object({
    devCommand: z.string().optional(),
    startCommand: z.string().optional(),
    port: z.number().int().positive().optional(),
  }),
  /** Whether each check was green on the base commit. */
  green: z.object({ typecheck: z.boolean(), lint: z.boolean(), test: z.boolean() }),
  /** Sections other modules add through `baseline.register` (M04 screens, M06 sunset). */
  sections: z.record(z.string(), z.unknown()).default({}),
});
export type Baseline = z.infer<typeof BaselineSchema>;

/** A baseline with nothing recorded, for tests and for a target with no checks. */
export function emptyBaseline(commit = ""): Baseline {
  return {
    commit,
    testCount: 0,
    passing: 0,
    testsByFile: {},
    lintCount: 0,
    lintByFile: {},
    timings: {},
    commands: {},
    app: {},
    green: { typecheck: true, lint: true, test: true },
    sections: {},
  };
}
