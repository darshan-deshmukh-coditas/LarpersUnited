// M07.T24: fixer.replan is registered on hooks.replan, and a card that reaches ladder rung 4 in the
// build loop is replaced by the fixer's cards.
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { cardFixture, reply, type CardFixture } from "../support/card-fixture.js";
import { makeCard } from "../support/gate-fixture.js";
import { fixturePath } from "../support/paths.js";
import { createFixer, registerReplanHook } from "../../src/agents/fixer.js";
import { emptyBaseline } from "../../src/gates/baseline-schema.js";
import { gitleaksAvailable } from "../../src/gates/gitleaks.js";
import { BUILTIN_GATES } from "../../src/gates/index.js";
import { runCard } from "../../src/orchestrator/card-loop.js";
import { resetHooks } from "../../src/orchestrator/hooks.js";

const T = 300_000;
const appTs = readFileSync(fixturePath("sample-app/server/app.ts"), "utf8");
let fx: CardFixture;

beforeAll(async () => {
  fx = await cardFixture("sample-app", { deps: "link" });
}, T);
afterAll(async () => {
  await fx.cleanup();
});
afterEach(() => {
  resetHooks();
});

const brokenEdits = {
  "server/app.ts": `${appTs}\nexport const BROKEN: number = "not a number";\n`,
};

it(
  "M07.T24 a card that reaches rung 4 is replaced by the fixer's smaller cards",
  async () => {
    const part = (id: string, file: string) => ({
      id,
      title: `Part ${id}`,
      criteria: ["AC-1"],
      layers: ["route"],
      allowedFiles: [file],
      targetSymbols: [],
      testCommand: "npx vitest run server",
      priority: 10,
    });
    fx.llm.script("a1", {
      content: JSON.stringify({ cards: [part("x", "server/app.ts"), part("y", "server/health.test.ts")] }),
    });
    registerReplanHook(createFixer({ router: fx.router, store: fx.store, budgetTokens: 50_000 }));

    const hasGitleaks = await gitleaksAvailable();
    const card = makeCard({
      id: "C24",
      criteria: ["AC-1"],
      allowedFiles: ["server/app.ts", "server/health.test.ts"],
      testCommand: "npx vitest run server",
    });
    const script = fx.script([
      { edits: brokenEdits, reply: reply("done", "Added BROKEN.", ["server/app.ts"]) },
    ]);
    const outcome = await runCard(
      {
        store: fx.store,
        events: fx.events,
        usage: fx.usage,
        router: fx.router,
        baseline: {
          ...emptyBaseline(fx.repo.sha),
          commands: { typecheck: "npm run typecheck", lint: "npm run lint", test: "npm test" },
        },
        worktreesRoot: fx.worktreesRoot,
        opencode: script,
        sessionTimeoutMs: 60_000,
        gates: BUILTIN_GATES.filter((gate) => hasGitleaks || gate.name !== "gitleaks"),
        limits: { maxTokens: 1_000_000, maxMinutes: 60, maxAttempts: 5 },
      },
      card,
    );

    expect(outcome.status).toBe("parked");
    if (outcome.status !== "parked") return;
    expect(outcome.reason).toContain("split");
    expect(outcome.split?.map((c) => c.id)).toEqual(["C24.1", "C24.2"]);
    expect(fx.store.loadState().cards.C24?.status).toBe("parked");
  },
  T,
);
