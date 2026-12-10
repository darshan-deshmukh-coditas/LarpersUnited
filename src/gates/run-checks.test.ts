// M03.T08: run-checks runs typecheck, lint (against the baseline) and the card's tests.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gateFixture, type GateFixture } from "../../test/support/gate-fixture.js";
import { fixturePath } from "../../test/support/paths.js";
import { emptyBaseline, type Baseline } from "./baseline-schema.js";
import { runChecksGate } from "./run-checks.js";

let fx: GateFixture;
const appTs = readFileSync(fixturePath("sample-app/server/app.ts"), "utf8");
const appTest = readFileSync(fixturePath("sample-app/server/app.test.ts"), "utf8");
const T = 180_000;

function baseline(overrides: Partial<Baseline> = {}): Baseline {
  return {
    ...emptyBaseline(fx.repo.sha),
    commands: { typecheck: "npm run typecheck", lint: "npm run lint", test: "npm test" },
    ...overrides,
  };
}

beforeAll(async () => {
  fx = await gateFixture("sample-app", { deps: "link" });
}, 300_000);

afterAll(async () => {
  await fx.cleanup();
});

const run = async (edits: Record<string, string | null>, base?: Baseline) =>
  runChecksGate.run({ ...(await fx.attempt(edits, { baseline: base ?? baseline() })), previous: [] });

describe("M03.T08 run-checks", () => {
  it(
    "passes a clean change and reports the card's test counts",
    async () => {
      const result = await run({ "server/app.ts": `${appTs}\nexport const ok = 1;\n` });
      expect(result.log).toContain("all green");
      expect(result.ok).toBe(true);
      expect(result.data).toMatchObject({ passing: 1, total: 1, testsByFile: { "server/app.test.ts": 1 } });
    },
    T,
  );

  it(
    "fails a type error at typecheck",
    async () => {
      const result = await run({ "server/app.ts": `${appTs}\nexport const n: number = "nope";\n` });
      expect(result.ok).toBe(false);
      expect(result.log).toMatch(/^run-checks: typecheck failed/);
      expect(result.log).toContain("server/app.ts");
    },
    T,
  );

  it(
    "fails a new lint error and cites it",
    async () => {
      const result = await run({ "server/app.ts": `${appTs}\nexport function f(x: any) { return x; }\n` });
      expect(result.ok).toBe(false);
      expect(result.log).toMatch(/^run-checks: lint failed/);
      expect(result.log).toContain("no-explicit-any");
      expect(result.evidence.files).toEqual(["server/app.ts"]);
      expect(result.evidence.citations?.[0]?.file).toBe("server/app.ts");
    },
    T,
  );

  it(
    "doesn't fail a lint problem already in the baseline",
    async () => {
      const result = await run(
        { "server/app.ts": `${appTs}\nexport function f(x: any) { return x; }\n` },
        baseline({ lintCount: 1, lintByFile: { "server/app.ts": 1 } }),
      );
      expect(result.log).not.toMatch(/lint failed/);
      expect(result.ok).toBe(true);
    },
    T,
  );

  it(
    "fails a failing card test",
    async () => {
      const result = await run({ "server/app.test.ts": appTest.replace("toBe(200)", "toBe(201)") });
      expect(result.ok).toBe(false);
      expect(result.log).toMatch(/^run-checks: test failed/);
      expect(result.log).toContain("server/app.test.ts");
      expect(result.data).toMatchObject({ failed: 1 });
      const failedTests = (result.data as { failedTests: string[] }).failedTests;
      expect(failedTests).toHaveLength(1);
      expect(failedTests[0]).toMatch(/^server\/app\.test\.ts > /);
    },
    T,
  );
});
