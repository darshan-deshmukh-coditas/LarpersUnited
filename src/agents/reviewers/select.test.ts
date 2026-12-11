import { describe, expect, it, vi } from "vitest";
import { Budgets } from "../../router/budgets.js";
import { Router } from "../../router/router.js";
import type { NewEvent } from "../../status/events.js";
import { fixtureRegistry, KEYS, MemoryLog } from "../../../test/support/router-fixture.js";
import { NoReviewerModel, pickReviewerModel, selectReviewers } from "./select.js";

const card = (layers: string[], allowedFiles = ["src/x.ts"]) => ({ layers, allowedFiles });
const shots = { screenshots: ["shots/p-375.png"] };

describe("M11.T07 reviewer selection by layer", () => {
  it("a service-only card runs standards, tests and security", () => {
    expect(selectReviewers(card(["service"]))).toEqual(["standards", "tests", "security"]);
  });

  it("a page card also runs UI when the harness took screenshots", () => {
    expect(selectReviewers(card(["page"]), shots)).toEqual(["standards", "tests", "ui"]);
    expect(selectReviewers(card(["page"]))).toEqual(["standards", "tests"]);
  });

  it("a test-only card skips security unless gitleaks or semgrep reported anything", () => {
    expect(selectReviewers(card(["test"]))).toEqual(["standards", "tests"]);
    expect(selectReviewers(card(["test"]), { gitleaksFindings: 1 })).toContain("security");
    expect(selectReviewers(card(["test"]), { semgrepFindings: 2 })).toContain("security");
  });

  it("an env file in allowedFiles runs security", () => {
    expect(selectReviewers(card(["test"], ["apps/backend/.env.example"]))).toContain("security");
  });
});

describe("M11.T14 cut-2: UI reviewer off", () => {
  it("a UI card is still reviewed by standards and tests, without UI", () => {
    expect(selectReviewers(card(["page", "form"]), shots, { ui: { enabled: false } })).toEqual([
      "standards",
      "tests",
    ]);
  });
});

const routerWith = (pools: Record<string, string[]> = {}): Router => {
  const registry = fixtureRegistry("http://127.0.0.1:9", pools);
  const budgets = new Budgets(new Map([...registry.providers].map(([name, provider]) => [name, provider])));
  return new Router({ registry, budgets, log: new MemoryLog(), env: KEYS });
};

describe("M11.T05 family rule", () => {
  it("never picks the coder's family for any reviewer", async () => {
    const router = routerWith();
    for (const coder of ["a1@pa", "b1@pb", "c1@pc"]) {
      for (const reviewer of ["standards", "security", "tests", "ui", "acceptance"] as const) {
        const model = await pickReviewerModel(router, reviewer, coder);
        expect(model.family).not.toBe(router.family(coder));
      }
    }
  });
});

describe("M11.T06 family rule: only the coder's family left", () => {
  it("waits with review.waiting_budget and never returns the coder's family", async () => {
    const router = routerWith({ "review-M": ["a1@pa"] });
    const events: NewEvent[] = [];
    const sleeps: number[] = [];
    const picking = pickReviewerModel(router, "security", "a1@pa", {
      events: { append: (event) => events.push(event) },
      runId: "r1",
      cardId: "c1",
      baseStepMs: 10,
      maxStepMs: 40,
      maxWaitMs: 100,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });
    await expect(picking).rejects.toBeInstanceOf(NoReviewerModel);
    expect(sleeps).toEqual([10, 20, 40, 30]);
    expect(events.map((e) => e.type)).toEqual(Array(4).fill("review.waiting_budget"));
  });

  it("picks a model once one outside the coder's family frees up", async () => {
    const router = routerWith({ "review-M": ["a1@pa", "b1@pb"] });
    // b1 is out of budget on the first look and back on the second.
    const realPick = router.pick.bind(router);
    const pick = vi.spyOn(router, "pick").mockReturnValueOnce(null).mockImplementation(realPick);
    const model = await pickReviewerModel(router, "tests", "a1@pa", { sleep: () => Promise.resolve() });
    expect(model.ref).toBe("b1@pb");
    expect(pick).toHaveBeenCalledTimes(2);
    expect(pick.mock.calls.every(([, options]) => options?.notFamily === "fam1")).toBe(true);
  });
});
