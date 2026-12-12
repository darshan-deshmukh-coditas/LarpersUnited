// Dashboard A2/A9/A12: the live status line, the card's "now doing" line, a stage that stopped the run.
import { describe, expect, it } from "vitest";
import type { FactoryEvent, RunState } from "../core/schemas.js";
import { activityOf, oneSentence, stopReason } from "./activity.js";
import { nowDoing, stageViews } from "./run-view.js";

const T0 = Date.parse("2026-12-12T10:00:00.000Z");
const ts = (seconds: number): string => new Date(T0 + seconds * 1000).toISOString();
const now = new Date(T0 + 100_000);

const ev = (
  seconds: number,
  type: string,
  station: FactoryEvent["station"],
  data: unknown = null,
  cardId?: string,
): FactoryEvent => ({
  ts: ts(seconds),
  runId: "r1",
  station,
  type,
  data,
  ...(cardId === undefined ? {} : { cardId }),
});

const state = (over: Partial<RunState> = {}): RunState => ({
  runId: "r1",
  target: "/t",
  startedAt: ts(0),
  station: "plan",
  completed: [],
  cards: {},
  gates: {},
  questions: [],
  clock: { startedAt: ts(0) },
  ...over,
});

describe("activityOf", () => {
  it("working: names the agent and model of the call in flight and how long it has run", () => {
    const events = [
      ev(0, "run.start", "understand"),
      ev(10, "model.start", "plan", { model: "gpt-oss-120b@groq" }),
      ev(40, "model.call", "plan", { model: "gpt-oss-120b@groq", status: "ok" }),
      ev(88, "model.start", "plan", { model: "gpt-oss-120b@groq", pool: "think-L" }),
    ];
    const a = activityOf({ state: state(), events, lifecycle: "running", now, step: "Planning the work" });
    expect(a).toMatchObject({
      state: "working",
      agent: "Planner",
      model: "gpt-oss-120b@groq",
      step: "Planning the work",
      inFlight: 1,
      sinceSeconds: 12,
      lastActivitySeconds: 12,
    });
  });

  it("working with no call in flight falls back to the step and the last event", () => {
    const events = [ev(0, "run.start", "understand"), ev(70, "model.call", "plan", { model: "a@p" })];
    const a = activityOf({ state: state(), events, lifecycle: "running", now, step: "Planning the work" });
    expect(a).toMatchObject({ state: "working", step: "Planning the work", inFlight: 0, sinceSeconds: 30 });
    expect(a.agent).toBeUndefined();
  });

  it("a model.start from before a restart, or older than ten minutes, is not in flight", () => {
    const later = new Date(T0 + 20 * 60_000);
    const events = [ev(0, "model.start", "plan", { model: "a@p" })];
    expect(activityOf({ state: state(), events, lifecycle: "running", now: later }).inFlight).toBe(0);
    const resumed = [ev(0, "model.start", "plan", { model: "a@p" }), ev(5, "run.resume", "plan")];
    expect(activityOf({ state: state(), events: resumed, lifecycle: "running", now }).inFlight).toBe(0);
  });

  it("counts parallel calls and matches answers by model and card", () => {
    const events = [
      ev(10, "model.start", "build", { model: "a@p" }, "C1"),
      ev(11, "model.start", "build", { model: "a@p" }, "C2"),
      ev(20, "model.call", "build", { model: "a@p" }, "C1"),
    ];
    const a = activityOf({ state: state(), events, lifecycle: "running", now });
    expect(a).toMatchObject({ inFlight: 1, cardId: "C2", agent: "Coder" });
  });

  it("waiting: shows the open question, also when the process is gone", () => {
    const q = {
      id: "Q1",
      station: "specify" as const,
      reason: "spec-conflict" as const,
      text: "Debounce how long? Pick one.",
      askedAt: ts(50),
    };
    const events = [ev(50, "question.asked", "specify")];
    for (const lifecycle of ["waiting", "stopped"] as const) {
      expect(activityOf({ state: state({ questions: [q] }), events, lifecycle, now })).toMatchObject({
        state: "waiting",
        question: "Debounce how long?",
        sinceSeconds: 50,
      });
    }
  });

  it("stopped: the reason is the last station.end with ok:false, in one sentence", () => {
    const events = [
      ev(0, "run.start", "understand"),
      ev(60, "station.end", "plan", {
        ok: false,
        ms: 1,
        note: "plan rejected: AC-2 has no card. Fix the plan and resume.",
      }),
    ];
    const a = activityOf({ state: state(), events, lifecycle: "stopped", now });
    expect(a).toMatchObject({ state: "stopped", reason: "plan rejected: AC-2 has no card." });
  });

  it("stopped: run.failed and station.error count; a failure before a resume does not", () => {
    expect(
      stopReason([ev(1, "run.failed", "build", { note: "more than 200 station steps; stopping" })]),
    ).toBe("more than 200 station steps; stopping");
    expect(stopReason([ev(1, "station.error", "build", { message: "boom" })])).toBe("boom");
    expect(
      stopReason([ev(1, "station.end", "plan", { ok: false, note: "old" }), ev(2, "run.resume", "plan")]),
    ).toBeUndefined();
    const a = activityOf({
      state: state(),
      events: [ev(1, "run.resume", "plan")],
      lifecycle: "stopped",
      now,
    });
    expect(a.reason).toMatch(/not running/);
  });

  it("done and idle", () => {
    expect(
      activityOf({ state: state(), events: [ev(0, "run.done", "watch")], lifecycle: "done", now }).state,
    ).toBe("done");
    expect(activityOf({ state: state(), events: [], lifecycle: "not-started", now }).state).toBe("idle");
  });

  it("oneSentence cuts at the first full stop and caps the length", () => {
    expect(oneSentence("Version 1.2 is out. More.")).toBe("Version 1.2 is out.");
    expect(oneSentence("a".repeat(500), 20)).toHaveLength(20);
  });
});

describe("nowDoing (A9)", () => {
  it("describes the card's newest event, ignoring finished model calls", () => {
    expect(nowDoing([ev(1, "card.attempt", "build", { attempt: 2, model: "z-ai/glm-5.3@nvidia" })])).toBe(
      "Attempt 2 started on glm-5.3",
    );
    expect(
      nowDoing([
        ev(1, "model.start", "build", { model: "opencode/deepseek-v4-free" }),
        ev(2, "model.call", "build", { model: "opencode/deepseek-v4-free" }),
      ]),
    ).toBe("Coder editing on deepseek-v4-free");
    expect(nowDoing([ev(1, "card.gate.pass", "build", { gate: "scope" })])).toBe(
      "Passed scope; running the next one",
    );
    expect(nowDoing([ev(1, "card.gate.fail", "build", { gate: "lint" })])).toMatch(/^Failed lint/);
    expect(nowDoing([])).toBeUndefined();
  });
});

describe("stageViews (A12)", () => {
  it("shows Preflight as failed when its station ended with ok:false", () => {
    const events = [
      ev(0, "run.start", "understand"),
      ev(1, "station.start", "understand"),
      ev(2, "preflight.step", "understand", { step: "models" }),
      ev(60, "station.end", "understand", { ok: false, note: "a model is down" }),
    ];
    const pre = stageViews(state({ station: "understand" }), events, "stopped").find(
      (s) => s.id === "preflight",
    );
    expect(pre?.status).toBe("failed");
    const ok = [...events.slice(0, 3), ev(60, "station.end", "understand", { ok: true })];
    expect(stageViews(state(), ok, "stopped").find((s) => s.id === "preflight")?.status).toBe("done");
  });
});
