/**
 * Check results in `state.json.gates`, which the merge gate (M12, spec §2 station 8) compares with
 * the list of required checks.
 *
 * Writers: the build loop records each gate and M08's integration station records `integration`.
 * In the integrated line, M14's `stations.ts` writes `integration` and `acceptance` itself and the
 * merge gate is given `required: ["integration", "acceptance"]`; `recordCheck` is used by tests.
 */
import type { RunStore } from "../core/run-store.js";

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
