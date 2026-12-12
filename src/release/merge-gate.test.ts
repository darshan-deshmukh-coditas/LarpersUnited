// M12.T01–T06: the merge gate (spec §2 station 8, §0 "Leave a trail", [S8], [S12], §5).
import { rmSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { releaseFixture, type ReleaseFixture } from "../../test/support/release-fixture.js";
import type { Gate } from "../gates/gate.js";
import { GateRegistry } from "../gates/gate.js";
import { recordCheck, recordGateRun } from "./checks.js";
import { checkResults, requiredChecks, runMergeGate, TRAIL_FILES } from "./merge-gate.js";

const REQUIRED = ["scope", "run-checks", "integration"];
const cleanLeaks: Gate = {
  name: "gitleaks",
  run: () => Promise.resolve({ ok: true, log: "clean", evidence: { files: [] } }),
};

let fx: ReleaseFixture | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
});

/** Every required check green, with tests, and one card commit that changes source and a test. */
async function greenRun(): Promise<ReleaseFixture> {
  const f = await releaseFixture();
  fx = f;
  recordCheck(f.store, "scope", { ok: true });
  recordCheck(f.store, "run-checks", { ok: true, tests: 3 });
  recordCheck(f.store, "integration", { ok: true, tests: 3 });
  f.store.updateState((s) => ({ ...s, cards: { "C-1": { status: "committed", attempts: 1 } } }));
  await f.commit(
    {
      "server/extra.ts": "export const extra = 1;\n",
      "server/extra.test.ts": 'import { it } from "vitest";\nit("x", () => undefined);\n',
    },
    "C-1: add extra",
  );
  return f;
}

const gate = (f: ReleaseFixture, gitleaks: Gate = cleanLeaks) =>
  runMergeGate(f.ctx, { required: REQUIRED, gitleaks });

describe("M12.T01 a clean run passes", () => {
  it("passes with every check green, tests >= baseline and the trail complete", async () => {
    const f = await greenRun();
    const result = await gate(f);
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
    expect(f.events.tail(5).map((e) => e.type)).toContain("merge.passed");
  });

  it("requires the registered gates plus integration by default", async () => {
    const f = await greenRun();
    const registry = new GateRegistry();
    const run: Gate["run"] = () => Promise.resolve({ ok: true, log: "", evidence: { files: [] } });
    registry.register({ name: "scope", run });
    registry.register({ name: "sunset-lint", service: "sunset", run });
    expect(requiredChecks(f.ctx, { registry })).toEqual(["scope", "integration"]);
  });
});

describe("M12.T02 the trail must be complete", () => {
  for (const file of TRAIL_FILES) {
    it(`fails and names ${file} when it is missing`, async () => {
      const f = await greenRun();
      if (file === "events.db") f.events.close();
      rmSync(path.join(f.store.dir, file), { force: true });
      if (file === "events.db") {
        for (const extra of ["events.db-wal", "events.db-shm"])
          rmSync(path.join(f.store.dir, extra), { force: true });
        // Re-open a log elsewhere so the gate can still record its own event.
        const { EventLog } = await import("../status/events.js");
        const log = EventLog.open(path.join(f.root, "elsewhere.db"));
        const result = await runMergeGate(
          { ...f.ctx, events: log },
          { required: REQUIRED, gitleaks: cleanLeaks },
        );
        log.close();
        expect(result.ok).toBe(false);
        expect(result.note).toContain("events.db");
        return;
      }
      const result = await gate(f);
      expect(result.ok).toBe(false);
      expect(result.problems).toEqual([{ kind: "trail", message: `${file} is missing from the run folder` }]);
    });
  }
});

describe("M12.T03 every required check ran and ran tests", () => {
  it("fails when a required check has no result this run", async () => {
    const f = await greenRun();
    f.store.updateState((s) => {
      const rest = Object.fromEntries(Object.entries(s.gates).filter(([name]) => name !== "scope"));
      return { ...s, gates: rest };
    });
    const result = await gate(f);
    expect(result.ok).toBe(false);
    expect(result.note).toMatch(/scope: no result this run/);
  });

  it("fails a check that reports 0 tests (green because deleted)", async () => {
    const f = await greenRun();
    recordCheck(f.store, "run-checks", { ok: true, tests: 0 });
    const result = await gate(f);
    expect(result.ok).toBe(false);
    expect(result.note).toMatch(/run-checks: ran 0 tests/);
  });

  it("fails a test-running check that reports no test count at all", async () => {
    const f = await greenRun();
    recordCheck(f.store, "integration", { ok: true });
    expect((await gate(f)).note).toMatch(/integration: ran 0 tests/);
  });

  it("fails a check whose result is red", async () => {
    const f = await greenRun();
    recordCheck(f.store, "scope", { ok: false });
    expect((await gate(f)).note).toMatch(/scope: failed/);
  });
});

describe("M12.T04 the suite must not shrink", () => {
  it("fails when the test count is below the baseline", async () => {
    const f = await greenRun();
    recordCheck(f.store, "integration", { ok: true, tests: 1 });
    const result = await gate(f);
    expect(result.ok).toBe(false);
    expect(result.problems).toContainEqual({
      kind: "test-count",
      message: "test count 1 is below the baseline's 2",
    });
  });
});

describe("M12.T05 card commits that change source change tests", () => {
  it("fails a card commit that changes source with no test file", async () => {
    const f = await greenRun();
    f.store.updateState((s) => ({
      ...s,
      cards: { ...s.cards, "C-2": { status: "committed", attempts: 1 } },
    }));
    await f.commit({ "server/untested.ts": "export const untested = 2;\n" }, "C-2: no tests");
    const result = await gate(f);
    expect(result.ok).toBe(false);
    expect(result.problems.map((p) => p.kind)).toEqual(["tests-required"]);
    expect(result.note).toMatch(/card C-2 .* changed server\/untested\.ts with no test change/);
  });

  it("does not mistake card C-1 for card C-10", async () => {
    const f = await greenRun();
    f.store.updateState((s) => ({
      ...s,
      cards: { ...s.cards, "C-10": { status: "committed", attempts: 1 } },
    }));
    await f.commit({ "README.md": "docs only\n" }, "C-10: docs");
    expect((await gate(f)).ok).toBe(true);
  });
});

describe("M12.T06 parked cards never merge", () => {
  it("fails when a parked card's commit is on the branch", async () => {
    const f = await greenRun();
    f.store.updateState((s) => ({
      ...s,
      cards: { ...s.cards, "C-3": { status: "parked", attempts: 5, parkedReason: "ladder" } },
    }));
    await f.commit(
      {
        "server/p.ts": "export const p = 1;\n",
        "server/p.test.ts": 'import { it } from "vitest";\nit("p", () => undefined);\n',
      },
      "C-3: parked work",
    );
    const result = await gate(f);
    expect(result.ok).toBe(false);
    expect(result.problems.map((p) => p.kind)).toEqual(["parked"]);
  });
});

describe("gitleaks across the branch", () => {
  it("fails when the scan of the whole branch diff finds a secret, and passes it the branch's added lines", async () => {
    const f = await greenRun();
    let scanned: string[] = [];
    const leaky: Gate = {
      name: "gitleaks",
      run: ({ diff }) => {
        scanned = diff.files.map((file) => file.path).sort();
        return Promise.resolve({
          ok: false,
          log: "gitleaks: 1 possible secret(s) added",
          evidence: { files: [] },
        });
      },
    };
    const result = await gate(f, leaky);
    expect(scanned).toEqual(["server/extra.test.ts", "server/extra.ts"]);
    expect(result.problems).toEqual([{ kind: "gitleaks", message: "gitleaks: 1 possible secret(s) added" }]);
  });
});

describe("recordGateRun", () => {
  it("records every gate of a landed card with its test count, and the merge gate then finds no missing check", async () => {
    const f = await releaseFixture();
    fx = f;
    const at = new Date("2026-12-12T01:00:00Z");
    recordGateRun(
      f.store,
      {
        ok: true,
        results: [
          { gate: "scope", ok: true, log: "scope: ok\nmore", evidence: { files: [] }, ms: 1 },
          {
            gate: "run-checks",
            ok: true,
            log: "tests: 3 of 3 passing",
            evidence: { files: [] },
            data: { passing: 3, total: 3 },
            ms: 1,
          },
        ],
      },
      at,
    );
    expect(f.store.loadState().gates).toMatchObject({
      scope: { ok: true, log: "scope: ok", at: at.toISOString() },
      "run-checks": { ok: true, tests: 3 },
    });
    expect(checkResults(f.store.loadState(), ["scope", "run-checks"])).toEqual([]);
  });
});
