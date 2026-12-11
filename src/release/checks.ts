/**
 * Check results in `state.json.gates`, which the merge gate (M12, spec §2 station 8) compares with
 * the list of required checks.
 *
 * Writers: the build loop records each gate when a card lands (`recordGateRun`), M08's integration
 * station records `integration`, and M14's `stations.ts` writes `integration` and `acceptance` itself. The
 * merge gate in the integrated line requires every registered gate plus those two.
 */
import type { RunStore } from "../core/run-store.js";
import type { GateRun } from "../gates/gate.js";

/** The integration station's entry: regression plus sealed tests (M08). */
export const INTEGRATION_CHECK = "integration";

/** Checks that run tests. They must report a test count, and 0 fails ("green because deleted"). */
export const TEST_CHECKS: ReadonlySet<string> = new Set(["run-checks", INTEGRATION_CHECK]);

export interface CheckRecord {
  ok: boolean;
  /** Tests the check ran. Required for `TEST_CHECKS`. */
  tests?: number;
  log?: string;
  at?: Date;
}

/** How many tests a gate ran, from the `{ total }` its result carries (run-checks does). */
const testsOf = (data: Record<string, unknown> | undefined): number | undefined =>
  typeof data?.["total"] === "number" ? data["total"] : undefined;

/**
 * Record every gate of a run that let a card land, so the merge gate can see that each check ran this
 * run and was green. A card only lands when all its gates passed, so a later red attempt that never
 * lands does not overwrite these.
 */
export function recordGateRun(store: RunStore, run: GateRun, at: Date = new Date()): void {
  for (const result of run.results) {
    const tests = testsOf(result.data);
    recordCheck(store, result.gate, {
      ok: result.ok,
      log: result.log.split(/\r?\n/)[0] ?? "",
      at,
      ...(tests === undefined ? {} : { tests }),
    });
  }
}

/** Record the latest result of a check in `state.json.gates`. */
export function recordCheck(store: RunStore, name: string, record: CheckRecord): void {
  store.updateState((state) => ({
    ...state,
    gates: {
      ...state.gates,
      [name]: {
        ok: record.ok,
        at: (record.at ?? new Date()).toISOString(),
        ...(record.log === undefined ? {} : { log: record.log }),
        ...(record.tests === undefined ? {} : { tests: record.tests }),
      },
    },
  }));
}
