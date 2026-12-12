// Unattended runs: open questions take their default answer after humans.autoAnswerSeconds.
import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { at, sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import type { Question } from "../core/schemas.js";
import { defaultAnswerFor, FALLBACK_DEFAULT_ANSWER } from "../orchestrator/questions.js";
import { answerAndResume, type ActionDeps, type LaunchRequest } from "./actions.js";
import { autoAnswerSettings, autoAnswerTick, startAutoAnswer } from "./auto-answer.js";
import { EventLog } from "./events.js";

describe("defaultAnswerFor", () => {
  it("prefers the recommended answer, then the first option, then the fallback", () => {
    expect(defaultAnswerFor({ defaultAnswer: " Use Postgres ", options: ["SQLite"] })).toBe("Use Postgres");
    expect(defaultAnswerFor({ options: ["", "SQLite", "Postgres"] })).toBe("SQLite");
    expect(defaultAnswerFor({})).toBe(FALLBACK_DEFAULT_ANSWER);
  });
});

describe("autoAnswerSettings", () => {
  it("is on from config or FACTORY_UNATTENDED=1; default wait 300 s", () => {
    expect(autoAnswerSettings(undefined, {})).toEqual({ unattended: false, autoAnswerSeconds: 300 });
    expect(autoAnswerSettings({ autoAnswerSeconds: 60 }, { FACTORY_UNATTENDED: "1" })).toEqual({
      unattended: true,
      autoAnswerSeconds: 60,
    });
    expect(autoAnswerSettings({ unattended: true, autoAnswerSeconds: 0 }, {}).unattended).toBe(true);
  });
});

describe("auto-answer watcher", () => {
  let run: SampleRun;
  const launched: LaunchRequest[] = [];
  const actions: ActionDeps = {
    launcher: (request) => {
      launched.push(request);
      return { pid: 61_000 + launched.length, command: "fake" };
    },
    isAlive: () => false,
  };
  const question = (id: string, extra: Partial<Question> = {}): Question => ({
    id,
    station: "build",
    reason: "ladder-exhausted",
    text: `${id}: skip it?`,
    askedAt: at(0).toISOString(),
    blocks: [],
    ...extra,
  });
  const q = (id: string): Question | undefined => run.store.loadState().questions.find((x) => x.id === id);
  const events = (): { type: string; data: unknown }[] => {
    const log = EventLog.open(run.store.eventsFile);
    try {
      return log.tail(50).map((e) => ({ type: e.type, data: e.data }));
    } finally {
      log.close();
    }
  };
  const on = { unattended: true, autoAnswerSeconds: 300 };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(at(0));
    run = await sampleRun();
    launched.length = 0;
    run.store.updateState((s) => ({
      ...s,
      station: "build",
      questions: [question("q-1", { defaultAnswer: "Skip the card." }), question("q-2")],
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    rmSync(run.target, { recursive: true, force: true });
  });

  it("waits autoAnswerSeconds, then applies the defaults, emits question.auto_answered and resumes once", () => {
    const deps = { stores: () => [run.store], actions };
    const watcher = startAutoAnswer(on, deps, 10_000);
    vi.advanceTimersByTime(290_000);
    expect(q("q-1")?.answer).toBeUndefined();
    expect(launched).toHaveLength(0);

    vi.advanceTimersByTime(20_000);
    watcher.stop();
    expect(q("q-1")).toMatchObject({ answer: "Skip the card.", autoAnswered: true });
    expect(q("q-2")).toMatchObject({ answer: FALLBACK_DEFAULT_ANSWER, autoAnswered: true });
    expect(launched).toEqual([expect.objectContaining({ runId: run.runId, mode: "resume" })]);
    const auto = events().filter((e) => e.type === "question.auto_answered");
    expect(auto.map((e) => e.data)).toEqual([
      { questionId: "q-1", answer: "Skip the card." },
      { questionId: "q-2", answer: FALLBACK_DEFAULT_ANSWER },
    ]);
  });

  it("leaves a question a human answered in time alone", () => {
    vi.setSystemTime(at(1));
    answerAndResume(run.store, { questionId: "q-1", text: "Human says go." }, actions);
    vi.setSystemTime(at(10));
    autoAnswerTick(on, { stores: () => [run.store], actions });
    expect(q("q-1")).toMatchObject({ answer: "Human says go." });
    expect(q("q-1")?.autoAnswered).toBeUndefined();
    expect(q("q-2")?.autoAnswered).toBe(true);
  });

  it("records a late human answer but keeps the default", () => {
    vi.setSystemTime(at(10));
    autoAnswerTick(on, { stores: () => [run.store], actions });
    launched.length = 0;
    const result = answerAndResume(run.store, { questionId: "q-1", text: "Too late." }, actions);
    expect(result).toMatchObject({ resumed: false });
    expect(q("q-1")).toMatchObject({ answer: "Skip the card.", lateAnswer: "Too late.", autoAnswered: true });
    expect(launched).toHaveLength(0);
    expect(events().some((e) => e.type === "question.late_answer")).toBe(true);
  });

  it("does nothing when off, when autoAnswerSeconds is 0, or on a finished run", () => {
    vi.setSystemTime(at(60));
    const deps = { stores: () => [run.store], actions };
    expect(autoAnswerTick({ unattended: false, autoAnswerSeconds: 300 }, deps)).toEqual([]);
    expect(autoAnswerTick({ unattended: true, autoAnswerSeconds: 0 }, deps)).toEqual([]);
    run.store.updateState((s) => ({ ...s, station: "done" }));
    expect(autoAnswerTick(on, deps)).toEqual([]);
    expect(q("q-1")?.answer).toBeUndefined();
  });
});
