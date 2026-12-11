/**
 * Every checker a rule card may name (M09.05, spec §7a: "If nobody checks a rule, it is a wish").
 * Built from what the other modules export, so a renamed or removed gate, harness check or lint
 * rule makes the registry test fail instead of leaving a rule quietly unchecked.
 *
 * - gates (M03, M06): `CHECKERS` and the Sunset gates;
 * - harness sections (M04, M05, M06) and the login tests and screen checks inside them;
 * - the shipped `sunset/*` ESLint rules and the CSS rules of the Sunset gate;
 * - the Codisoc pack's checkers (M09.07, M09.08);
 * - `reviewer`, which is a checker only in the sense that a person reads the diff.
 */
import { CHECKERS, codisocGate, SUNSET_GATES } from "../gates/index.js";
import { CSS_RULES } from "../gates/sunset-css.js";
import { BUILT_IN_CHECKS } from "../harness/registry.js";
import { LOGIN_TESTS } from "../harness/login.spec.js";
import { REVIEWER } from "./types.js";

/** The ESLint rules `@coditas-ai/sunset-ui/eslint` ships (spec §7d). */
export const SUNSET_LINT_RULES = [
  "sunset/no-seal-bypass",
  "sunset/no-raw-color",
  "sunset/no-arbitrary-values",
  "sunset/no-token-override",
  "sunset/no-foreign-ui-imports",
  "sunset/require-provider",
  "sunset/controlled-pair",
  "sunset/trigger-child",
  "sunset/overlay-stacking",
  "sunset/icon-weight",
  "sunset/no-own-gap",
  "sunset/card-size",
] as const;

/** Sections the harness adds beyond the built-ins: perf and journeys (M04), then M05 and M06's. */
export const HARNESS_SECTIONS = [
  "perf",
  "journeys",
  "login",
  "auth-bundle",
  "sunset-console",
  "sunset-screens",
] as const;

/** The Sunset screen checks S-1 to S-8 (M06). */
export const SCREEN_CHECKS = ["S-1", "S-2", "S-3", "S-4", "S-5", "S-6", "S-7", "S-8"] as const;

/** Preflight and other one-off checks that are not gates. */
export const PREFLIGHT_CHECKS = ["potato-check"] as const;

/** The Codisoc pack (M09.07, M09.08). They live in `rules/codisoc/checkers/` and run on Codisoc targets only. */
export const CODISOC_CHECKERS = [
  // Semgrep rules
  "codisoc/raw-sql",
  "codisoc/zod-strict",
  "codisoc/rtk-tags",
  "codisoc/no-data-slot",
  // formatting and migrations
  "codisoc/prettier",
  "codisoc/migrate-roundtrip",
  // dependency-cruiser, with a legacy baseline
  "codisoc/depcruise",
  // ESLint additions
  "@typescript-eslint/no-floating-promises",
  "@typescript-eslint/no-misused-promises",
  "eslint-comments/no-unlimited-disable",
  "vitest/no-focused-tests",
  "vitest/no-disabled-tests",
  "vitest/expect-expect",
  "import/no-restricted-paths",
  // tests and probes
  "codisoc/permission-keys",
  "codisoc/bola",
  "codisoc/headers",
  "codisoc/limits",
  "codisoc/msw-states",
] as const;

/** The set `checkRegistry` compares against. */
export function knownCheckers(): Set<string> {
  return new Set<string>([
    REVIEWER,
    ...CHECKERS,
    ...SUNSET_GATES.map((gate) => gate.name),
    codisocGate.name,
    ...BUILT_IN_CHECKS,
    ...HARNESS_SECTIONS,
    ...LOGIN_TESTS.map((test) => `login-test-${String(test.n)}`),
    ...SCREEN_CHECKS,
    ...SUNSET_LINT_RULES,
    ...Object.values(CSS_RULES).map((rule) => rule.id),
    ...PREFLIGHT_CHECKS,
    ...CODISOC_CHECKERS,
  ]);
}
