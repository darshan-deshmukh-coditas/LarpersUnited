/**
 * Login test failures as findings (M05.06). A failure says which test and which rule broke and
 * what was expected and seen. It never carries the test source or a stack frame from inside
 * `login.spec.ts`, so M08 can hand it to a coder who must not learn what the sealed test does.
 * Everything goes through `mask` as well.
 */
import path from "node:path";
import { mask } from "../context/truncate.js";
import { secretValues } from "../core/config.js";
import type { PotatoMode } from "../core/services.js";
import { runLoginTests, type LoginOutcome } from "./login.spec.js";
import type { LoginTarget } from "./login-target.js";
import { harness, type Check, type CheckFinding } from "./registry.js";

export interface LoginFailure {
  test: number;
  rule: string;
  expected: string;
  observed: string;
}

/** Drop stack frames, code frames and any line that names the test file or a dependency. */
export function stripSource(text: string): string {
  return text
    .split("\n")
    .filter(
      (line) =>
        !/^\s*at\s/.test(line) &&
        !/login\.spec|login-report|node_modules/.test(line) &&
        !/^\s*(>\s*)?\d+\s*\|/.test(line),
    )
    .join("\n")
    .trim();
}

export function toLoginFailures(
  outcomes: readonly LoginOutcome[],
  secrets: readonly string[] = [],
): LoginFailure[] {
  const clean = (text: string): string => mask(stripSource(text), [...secretValues(), ...secrets]);
  return outcomes.flatMap((o) =>
    o.ok || o.failure === undefined
      ? []
      : [
          {
            test: o.n,
            rule: o.failure.rule,
            expected: clean(o.failure.expected),
            observed: clean(o.failure.observed),
          },
        ],
  );
}

export function loginFindings(
  outcomes: readonly LoginOutcome[],
  secrets: readonly string[] = [],
): CheckFinding[] {
  return toLoginFailures(outcomes, secrets).map((f) => ({
    rule: f.rule,
    selector: `login-test-${String(f.test)}`,
    message: `Login test ${String(f.test)} (${f.rule}) failed: expected ${f.expected}; observed ${f.observed}.`,
  }));
}

export interface LoginCheckOptions {
  /** Extra values to mask (tests). */
  secrets?: readonly string[];
  /** Run only these test numbers. */
  only?: readonly number[];
}

/**
 * The `login` section. The harness calls a check once per page and width; the login tests run
 * once, on the first call, and the section holds their findings and one `{ n, ok }` per test.
 */
export function loginCheck(target: LoginTarget, options: LoginCheckOptions = {}): Check {
  let result: Promise<LoginOutcome[]> | undefined;
  return {
    name: "login",
    async run(_page, ctx) {
      if (result !== undefined) return { ok: true, findings: [] };
      const screensDir = target.screensDir ?? path.join(path.dirname(ctx.shotsDir), "screens");
      result = runLoginTests({ ...target, screensDir }, ctx.browser, options.only);
      const outcomes = await result;
      const findings = loginFindings(outcomes, options.secrets);
      return { ok: findings.length === 0, findings, data: outcomes.map((o) => ({ test: o.n, ok: o.ok })) };
    },
  };
}

/**
 * Add the `login` section to the harness, unless Potato is `off` (spec §0 "Optional Coditas
 * services"). Returns a function that takes it out again.
 */
export function registerLoginCheck(
  potato: PotatoMode,
  target: LoginTarget,
  options: LoginCheckOptions = {},
): () => void {
  if (potato === "off") return () => undefined;
  return harness.register(loginCheck(target, options));
}
