// M03.T06: tests-required.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gateFixture, type GateFixture } from "../../test/support/gate-fixture.js";
import { emptyBaseline } from "./baseline-schema.js";
import type { NamedGateResult } from "./gate.js";
import { testsRequiredGate } from "./tests-required.js";

let fx: GateFixture;

beforeAll(async () => {
  fx = await gateFixture();
});

afterAll(async () => {
  await fx.cleanup();
});

function checks(testsByFile: Record<string, number>): NamedGateResult {
  return {
    gate: "run-checks",
    ok: true,
    log: "",
    ms: 1,
    evidence: { files: [] },
    data: { testsByFile, counted: true },
  };
}

const baseline = () => ({ ...emptyBaseline(fx.repo.sha), testsByFile: { "server/app.test.ts": 1 } });
const allowed = { allowedFiles: ["server/**"] };

describe("M03.T06 tests-required", () => {
  it("fails a source change with no test file change", async () => {
    const input = await fx.attempt({ "server/app.ts": "export const a = 1;\n" }, { card: allowed });
    const result = await testsRequiredGate.run({ ...input, previous: [] });
    expect(result.ok).toBe(false);
    expect(result.evidence.files).toEqual(["server/app.ts"]);
  });

  it("passes a source change with a changed test", async () => {
    const input = await fx.attempt(
      {
        "server/app.ts": "export const a = 1;\n",
        "server/app.test.ts": "it('a', () => {});\nit('b', () => {});\n",
      },
      { card: allowed, baseline: baseline() },
    );
    const result = await testsRequiredGate.run({ ...input, previous: [checks({ "server/app.test.ts": 2 })] });
    expect(result.ok).toBe(true);
  });

  it("passes a source change with a new test file", async () => {
    const input = await fx.attempt(
      { "server/app.ts": "export const a = 1;\n", "server/items.test.ts": "it('x', () => {});\n" },
      { card: allowed, baseline: baseline() },
    );
    const result = await testsRequiredGate.run({
      ...input,
      previous: [checks({ "server/app.test.ts": 1, "server/items.test.ts": 1 })],
    });
    expect(result.ok).toBe(true);
  });

  it("fails when a test file's count drops below the baseline", async () => {
    const input = await fx.attempt(
      { "server/app.ts": "export const a = 1;\n", "server/app.test.ts": "// emptied\n" },
      { card: allowed, baseline: baseline() },
    );
    const result = await testsRequiredGate.run({ ...input, previous: [checks({ "server/app.test.ts": 0 })] });
    expect(result.ok).toBe(false);
    expect(result.log).toContain("server/app.test.ts: 0 test(s), baseline 1");
  });

  it("doesn't require tests for a non-source change", async () => {
    const input = await fx.attempt({ "README.md": "# docs\n" }, { card: { allowedFiles: ["README.md"] } });
    expect((await testsRequiredGate.run({ ...input, previous: [] })).ok).toBe(true);
  });
});
