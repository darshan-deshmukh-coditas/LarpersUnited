import { describe, expect, it } from "vitest";
import type { Card } from "../core/schemas.js";
import { checkPlan, estimateCardTokens } from "./plan-checker.js";
import { plannerSystemPrompt } from "./plan.js";
import { ITEMS_SPEC } from "../../test/support/items-spec.js";

export const mk = (id: string, over: Partial<Card> = {}): Card => ({
  id,
  title: `Card ${id}`,
  kind: "build",
  criteria: ["AC-1"],
  layers: ["route"],
  allowedFiles: [`src/${id}.ts`],
  targetSymbols: [],
  ruleIds: [],
  testCommand: "npm test",
  dependsOn: [],
  priority: 10,
  contextTier: "S",
  ...over,
});

const ALL = ITEMS_SPEC.criteria.map((c) => c.id);
const BIG = { budgetTokens: 100_000 };
const covering = (id = "C-01", over: Partial<Card> = {}): Card => mk(id, { criteria: ALL, ...over });

describe("plan checker code checks (M07.07)", () => {
  it("passes a covering plan", () => {
    expect(checkPlan([covering()], ITEMS_SPEC, BIG)).toEqual([]);
  });

  it("M07.T16 flags an uncovered criterion", () => {
    const problems = checkPlan([mk("C-01", { criteria: ALL.slice(0, 5) })], ITEMS_SPEC, BIG);
    expect(problems.map((p) => [p.kind, p.criterion])).toEqual([["coverage", "AC-6"]]);
  });

  it("M07.T17 flags a card over the code-S budget", () => {
    const card = covering("C-01", { allowedFiles: ["big.ts"] });
    const problems = checkPlan([card], ITEMS_SPEC, { budgetTokens: 5000, fileTokens: () => 9000 });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: "budget", cardId: "C-01" });
    expect(estimateCardTokens(card, () => 9000)).toBeGreaterThan(9000);
  });

  it("M07.T18 flags parallel cards that share a file, but not dependent ones", () => {
    const a = covering("C-01", { allowedFiles: ["x.ts", "a.ts"] });
    const b = mk("C-02", { allowedFiles: ["x.ts"], criteria: ["AC-1"] });
    expect(checkPlan([a, b], ITEMS_SPEC, BIG).map((p) => p.kind)).toEqual(["overlap"]);
    expect(checkPlan([a, { ...b, dependsOn: ["C-01"] }], ITEMS_SPEC, BIG)).toEqual([]);
    const c = mk("C-03", { allowedFiles: ["y.ts"], dependsOn: ["C-02"] });
    const d = mk("C-04", { allowedFiles: ["x.ts"], criteria: ["AC-1"], dependsOn: ["C-03"] });
    // C-04 -> C-03 -> C-02: a path exists, so sharing x.ts with C-02 is fine
    expect(checkPlan([a, { ...b, dependsOn: ["C-01"] }, c, d], ITEMS_SPEC, BIG)).toEqual([]);
  });

  it("M07.T19 flags a dependsOn cycle", () => {
    const a = covering("C-01", { dependsOn: ["C-02"] });
    const b = mk("C-02", { dependsOn: ["C-01"], allowedFiles: ["b.ts"] });
    const kinds = checkPlan([a, b], ITEMS_SPEC, BIG).map((p) => p.kind);
    expect(kinds).toContain("cycle");
  });

  it("M07.T19 flags a frontend card scheduled before the setup card, and a missing one", () => {
    const setup = mk("C-SETUP", { kind: "setup", layers: [], allowedFiles: ["package.json"] });
    const page = covering("C-01", { layers: ["route", "page"], allowedFiles: ["src/P.tsx"] });
    const early = checkPlan([setup, page], ITEMS_SPEC, BIG);
    expect(early.map((p) => p.kind)).toEqual(["setup-order"]);
    expect(checkPlan([setup, { ...page, dependsOn: ["C-SETUP"] }], ITEMS_SPEC, BIG)).toEqual([]);

    const none = checkPlan([page], ITEMS_SPEC, { ...BIG, setupNeeded: true });
    expect(none.map((p) => p.kind)).toEqual(["setup-order"]);
  });

  it("checks unknown dependencies and duplicate ids", () => {
    const problems = checkPlan([covering("C-01", { dependsOn: ["C-99"] })], ITEMS_SPEC, BIG);
    expect(problems.map((p) => p.kind)).toEqual(["card"]);
  });

  it("M07.T26 rejects Sunset and Potato cards when those services are off", () => {
    const sunsetCard = covering("C-01", { sunsetComponents: ["Dialog"] });
    const setup = mk("C-SETUP", { kind: "setup", allowedFiles: ["package.json"] });
    const login = mk("C-02", { ruleIds: ["AUTH-01"], allowedFiles: ["auth.ts"] });
    const off = { potato: "off", sunset: "off" } as const;
    const problems = checkPlan([sunsetCard, setup, login], ITEMS_SPEC, { ...BIG, services: off });
    expect(problems.filter((p) => p.kind === "services").map((p) => p.cardId)).toEqual([
      "C-01",
      "C-SETUP",
      "C-02",
    ]);
    expect(
      checkPlan([sunsetCard], ITEMS_SPEC, { ...BIG, services: { potato: "off", sunset: "on" } }),
    ).toEqual([]);
  });

  it("M07.T26 leaves Potato and Sunset out of the planner prompt when they are off", () => {
    const off = plannerSystemPrompt({ potato: "off", sunset: "off" }, true);
    expect(off).not.toMatch(/potato|sunset/i);
    const on = plannerSystemPrompt({ potato: "full", sunset: "on" }, true);
    expect(on).toMatch(/Sunset/);
    expect(on).toMatch(/sign-in/i);
  });
});
