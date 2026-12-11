/**
 * Code gates (M03, M06, M08): the built-in gates in their fixed order, and `CHECKERS`, the gate
 * names, which M09's registry test uses to prove every rule's checker exists.
 *
 * Importing this module registers the built-ins in the build loop's registry: scope,
 * protected-paths, no-silencing, gitleaks, run-checks, tests-required (tests-required reads the
 * run-checks result, so it comes after it). M06 adds the Sunset gates with `register`.
 */
import { gates, type Gate, type GateRegistry } from "./gate.js";
import { createGitleaksGate } from "./gitleaks.js";
import { noSilencingGate } from "./no-silencing.js";
import { protectedPathsGate } from "./protected-paths.js";
import { runChecksGate } from "./run-checks.js";
import { scopeGate } from "./scope.js";
import { sunsetLintGate } from "./sunset-lint.js";
import { sunsetSetupGate } from "./sunset-setup.js";
import { testsRequiredGate } from "./tests-required.js";

export const MODULE_NAME = "gates" as const;

export const BUILTIN_GATES: readonly Gate[] = [
  scopeGate,
  protectedPathsGate,
  noSilencingGate,
  createGitleaksGate(),
  runChecksGate,
  testsRequiredGate,
];

/**
 * The Sunset gates (M06). They are not built-ins: `registerSunset` (harness/sunset.ts) adds them
 * with `register` when `services.sunset` is `on`, so with it off they are never registered.
 */
export const SUNSET_GATES: readonly Gate[] = [sunsetSetupGate, sunsetLintGate];

/** The built-in gate names, in run order. */
export const CHECKERS: readonly string[] = BUILTIN_GATES.map((gate) => gate.name);

/** Register the built-ins in `registry`, skipping any already there. */
export function registerBuiltinGates(registry: GateRegistry = gates): void {
  const have = new Set(registry.names());
  for (const gate of BUILTIN_GATES) {
    if (!have.has(gate.name)) registry.register(gate);
  }
}

/** Register the Sunset gates in `registry`, skipping any already there. */
export function registerSunsetGates(registry: GateRegistry = gates): void {
  const have = new Set(registry.names());
  for (const gate of SUNSET_GATES) {
    if (!have.has(gate.name)) registry.register(gate);
  }
}

registerBuiltinGates();

export { gates, register, runGates } from "./gate.js";
export type { Gate, GateInput, GateResult, GateRun, NamedGateResult } from "./gate.js";
export { sunsetLintGate, lintFiles } from "./sunset-lint.js";
export {
  captureCodisocBaseline,
  codisocGate,
  isCodisocTarget,
  registerCodisocBaseline,
  registerCodisocGate,
} from "./codisoc.js";
export { sunsetSetupGate, checkSunsetSetup, readPinnedVersion, type SetupResult } from "./sunset-setup.js";
export { captureSunsetBaseline, registerSunsetBaseline } from "./sunset-baseline.js";
