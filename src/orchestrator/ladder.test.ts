// M03.T13: the §5 ladder. M03.T15: ceilings park the card.
import { describe, expect, it } from "vitest";
import type { ModelEntry } from "../router/models.js";
import {
  afterReplan,
  newLadderState,
  nextRung,
  recordAttempt,
  type LadderDecision,
  type LadderDeps,
  type LadderSignal,
  type LadderState,
} from "./ladder.js";

const caps = { tools: true, vision: false, toolChoice: true, jsonMode: true };
const model = (id: string, family: string): ModelEntry => ({
  ref: `${id}@p`,
  id,
  provider: "p",
  family,
  context: 100_000,
  caps,
});
const A = model("a", "fam1");
const B = model("b", "fam2");

function deps(overrides: Partial<LadderDeps> = {}): LadderDeps {
  return {
    pick: (_pool, options) => [A, B].find((m) => m.family !== options?.notFamily) ?? null,
    family: (ref) => [A, B].find((m) => m.ref === ref)?.family ?? "",
    canUse: () => true,
    limits: { maxTokens: 1000, maxMinutes: 20, maxAttempts: 5 },
    now: () => 0,
    ...overrides,
  };
}

/** Run the ladder: start, then fail once per call, spending `tokens` each attempt. */
function climb(d: LadderDeps, signals: LadderSignal[], tokens = 10) {
  const state = newLadderState(0);
  const decisions: LadderDecision[] = [];
  let decision = nextRung(state, { kind: "start" }, d);
  decisions.push(decision);
  for (const signal of signals) {
    if (decision.action !== "attempt") break;
    recordAttempt(state, decision, tokens);
    decision = nextRung(state, signal, d);
    decisions.push(decision);
  }
  return { state, decisions };
}

const fail: LadderSignal = { kind: "failure" };
const shape = (d: LadderDecision) =>
  d.action === "attempt" ? `${String(d.rung)}:${d.model.id}:${d.withNotes ? "notes" : "fresh"}` : d.action;

describe("nextRung", () => {
  it("M03.T13 follows the §5 table: primary, same + notes, other family + notes, replan, park", () => {
    const { state, decisions } = climb(deps(), [fail, fail, fail]);
    expect(decisions.map(shape)).toEqual(["1:a:fresh", "2:a:notes", "3:b:notes", "replan"]);

    // the stub replanner parks
    const parked = afterReplan(state, { action: "park", reason: "stub" }, deps());
    expect(parked).toMatchObject({ action: "park", rung: 5 });
  });

  it("parks when rung 4 is reached a second time", () => {
    const { state } = climb(deps(), [fail, fail, fail]);
    expect(nextRung(state, fail, deps())).toMatchObject({ action: "park", rung: 5 });
  });

  it("allows exactly one more attempt after a widen, then parks", () => {
    const d = deps();
    const { state } = climb(d, [fail, fail, fail]);
    const widened = afterReplan(state, { action: "widen", reason: "tier M" }, d);
    expect(widened).toMatchObject({ action: "attempt", rung: 4, withNotes: true });
    if (widened.action !== "attempt") return;
    recordAttempt(state, widened, 10);
    expect(nextRung(state, fail, d)).toMatchObject({ action: "park", rung: 5 });
  });

  it("parks on a split (the new cards are queued by M14)", () => {
    const { state } = climb(deps(), [fail, fail, fail]);
    expect(afterReplan(state, { action: "split", reason: "two cards" }, deps())).toMatchObject({
      action: "park",
      reason: expect.stringContaining("split") as unknown,
    });
  });

  it("skips rung 2 when the primary model cannot be used", () => {
    const d = deps({ canUse: () => false });
    const { decisions } = climb(d, [fail]);
    expect(decisions.map(shape)).toEqual(["1:a:fresh", "3:b:notes"]);
    expect(decisions[1]).toMatchObject({ skipped: expect.stringContaining("cannot") as unknown });
  });

  it("skips rung 3 when no other family is available", () => {
    const d = deps({ pick: () => A });
    const { decisions } = climb(d, [fail, fail]);
    // rung 3 would pick the same family: pick ignores notFamily here, so use an explicit none
    expect(decisions.map(shape).slice(0, 2)).toEqual(["1:a:fresh", "2:a:notes"]);
    const none = deps({ pick: (_pool, options) => (options?.notFamily ? null : A) });
    expect(climb(none, [fail, fail]).decisions.map(shape)).toEqual(["1:a:fresh", "2:a:notes", "replan"]);
  });

  it("jumps from rung 1 to 3 on a stuck signal, and moves up one rung from 2 and 3", () => {
    const stuck: LadderSignal = { kind: "stuck", signal: "same-test" };
    expect(climb(deps(), [stuck]).decisions.map(shape)).toEqual(["1:a:fresh", "3:b:notes"]);
    expect(climb(deps(), [fail, stuck]).decisions.map(shape)).toEqual([
      "1:a:fresh",
      "2:a:notes",
      "3:b:notes",
    ]);
    expect(climb(deps(), [stuck, stuck]).decisions.map(shape)).toEqual(["1:a:fresh", "3:b:notes", "replan"]);
  });

  it("jumps straight to rung 4 on a no-fit, then parks if replan fails", () => {
    const { decisions } = climb(deps(), [{ kind: "no-fit" }]);
    expect(decisions.map(shape)).toEqual(["1:a:fresh", "replan"]);
  });

  it("parks at the start when no model is available", () => {
    const state = newLadderState(0);
    expect(nextRung(state, { kind: "start" }, deps({ pick: () => null }))).toMatchObject({
      action: "park",
      reason: expect.stringContaining("no model") as unknown,
    });
  });
});

describe("ceilings", () => {
  it("M03.T15 parks when the attempt ceiling is reached mid-ladder", () => {
    const d = deps({ limits: { maxTokens: 1000, maxMinutes: 20, maxAttempts: 2 } });
    const { decisions } = climb(d, [fail, fail]);
    expect(decisions.map(shape)).toEqual(["1:a:fresh", "2:a:notes", "park"]);
    expect(decisions[2]).toMatchObject({ reason: expect.stringContaining("attempt ceiling") as unknown });
  });

  it("M03.T15 parks when the token ceiling is reached", () => {
    const d = deps({ limits: { maxTokens: 15, maxMinutes: 20, maxAttempts: 5 } });
    const { decisions } = climb(d, [fail, fail], 10);
    expect(decisions.map(shape)).toEqual(["1:a:fresh", "2:a:notes", "park"]);
    expect(decisions[2]).toMatchObject({ reason: expect.stringContaining("token ceiling") as unknown });
  });

  it("M03.T15 parks when the time ceiling is reached (fake clock)", () => {
    let now = 0;
    const d = deps({ now: () => now });
    const state: LadderState = newLadderState(0);
    const first = nextRung(state, { kind: "start" }, d);
    if (first.action !== "attempt") throw new Error("expected an attempt");
    recordAttempt(state, first, 10);
    now = 21 * 60_000;
    expect(nextRung(state, fail, d)).toMatchObject({
      action: "park",
      reason: expect.stringContaining("time ceiling") as unknown,
    });
  });

  it("parks instead of a widened attempt when a ceiling is already reached", () => {
    const d = deps({ limits: { maxTokens: 1000, maxMinutes: 20, maxAttempts: 3 } });
    const { state } = climb(d, [fail, fail]);
    state.attempts = 3;
    expect(afterReplan(state, { action: "widen", reason: "x" }, d)).toMatchObject({ action: "park" });
  });
});
