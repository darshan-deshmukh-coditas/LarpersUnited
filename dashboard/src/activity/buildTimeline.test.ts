import { describe, expect, it } from "vitest";
import type { FactoryEvent } from "../api";
import { buildTimeline, type Review } from "./buildTimeline";

let n = 0;
const ev = (type: string, data: Record<string, unknown> = {}, station = "build"): FactoryEvent => ({
  ts: `2026-12-12T10:00:${String(n++).padStart(2, "0")}Z`,
  runId: "r1",
  station: station as FactoryEvent["station"],
  cardId: "c1",
  type,
  data,
});

describe("buildTimeline", () => {
  it("folds 3+ routine events, shows 1-2 inline", () => {
    const items = buildTimeline([
      ev("card.start"),
      ev("card.attempt", { attempt: 1 }),
      ev("card.rung", { rung: 1 }),
      ev("question.asked", { text: "Which colour?" }),
      ev("card.attempt", { attempt: 2 }),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["routine", "event", "event"]);
    expect(items[0]?.kind === "routine" && items[0].events.length).toBe(3);
  });

  it("never folds failures, and carries test output on them", () => {
    const items = buildTimeline([
      ev("card.start"),
      ev("card.attempt"),
      ev("gate.fail", {
        gate: "run-checks",
        headline: "run-checks: test failed: npm test failed",
        passing: 2,
        total: 5,
      }),
      ev("card.note"),
      ev("card.reset"),
      ev("card.attempt"),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["event", "event", "failure", "routine"]);
    const fail = items[2];
    expect(fail?.kind === "failure" && fail.output).toContain("2 of 5 tests passing");
  });

  it("makes a commit card with gate pills from the last attempt, reviews before it, and handoffs", () => {
    const reviews: Review[] = [
      { file: "r.json", reviewer: "security", status: "done", findings: [], dropped: [] },
    ];
    const items = buildTimeline(
      [
        ev("card.attempt"),
        ev("gate.fail", { gate: "run-checks", headline: "run-checks: lint failed: new lint problems" }),
        ev("card.attempt"),
        ev("gate.pass", { gate: "run-checks" }),
        ev("gate.pass", { gate: "gitleaks" }),
        ev("card.committed", { commit: "abcdef1234", attempts: 2 }),
      ],
      reviews,
    );
    const kinds = items.map((i) => i.kind);
    expect(kinds).toContain("review");
    expect(kinds.indexOf("review")).toBeLessThan(kinds.indexOf("commit"));
    const commit = items.find((i) => i.kind === "commit");
    expect(commit?.kind === "commit" && commit.gates).toEqual([
      { label: "types", ok: true },
      { label: "lint", ok: true },
      { label: "tests", ok: true },
      { label: "secrets", ok: true },
    ]);
    expect(items.some((i) => i.kind === "handoff" && i.to === "Coder Agent")).toBe(true);
  });

  it("builds spec and plan cards, attaching earlier plan warnings to the plan", () => {
    const items = buildTimeline([
      ev("spec.written", { criteria: 4, questions: 1 }, "specify"),
      ev("plan.warnings", { problems: ["card 3 is large"] }, "plan"),
      ev("plan.written", { cards: [{ title: "Add login" }, { title: "Add logout" }] }, "plan"),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["spec", "handoff", "plan"]);
    const plan = items[2];
    expect(plan?.kind === "plan" && plan.steps).toEqual(["Add login", "Add logout"]);
    expect(plan?.kind === "plan" && plan.warnings).toEqual(["card 3 is large"]);
  });
});
