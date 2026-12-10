// M03.T14: the stuck detectors.
import { describe, expect, it } from "vitest";
import { detectStuck, hashContent, STALL_MS, type AttemptRecord } from "./stuck.js";

function record(n: number, overrides: Partial<AttemptRecord> = {}): AttemptRecord {
  return {
    attempt: n,
    model: "a@p",
    gate: "run-checks",
    failedTests: [],
    fileHashes: {},
    noDiffAfterDone: false,
    timedOut: false,
    ...overrides,
  };
}

describe("detectStuck", () => {
  it("is quiet for ordinary failures", () => {
    expect(detectStuck([record(1, { failedTests: ["a.test.ts > x"] })])).toBeUndefined();
    expect(detectStuck([])).toBeUndefined();
  });

  it("flags the same failing test in each of the last 3 attempts", () => {
    const t = "server/app.test.ts > GET /health";
    const two = [record(1, { failedTests: [t] }), record(2, { failedTests: [t] })];
    expect(detectStuck(two)).toBeUndefined();
    const three = [...two, record(3, { failedTests: ["other", t] })];
    expect(detectStuck(three)).toMatchObject({ signal: "same-test" });
    // a different test in the middle breaks the streak
    const broken = [
      record(1, { failedTests: [t] }),
      record(2, { failedTests: ["other"] }),
      record(3, { failedTests: [t] }),
    ];
    expect(detectStuck(broken)).toBeUndefined();
  });

  it("flags a file that goes A -> B -> A by content hash", () => {
    const [a, b] = [hashContent("one"), hashContent("two")];
    const history = [
      record(1, { fileHashes: { "x.ts": a, "y.ts": a } }),
      record(2, { fileHashes: { "x.ts": b, "y.ts": a } }),
      record(3, { fileHashes: { "x.ts": a, "y.ts": a } }),
    ];
    expect(detectStuck(history)).toMatchObject({
      signal: "ping-pong",
      detail: expect.stringContaining("x.ts") as unknown,
    });
    // A -> B -> C is progress, not a loop
    const progress = [
      record(1, { fileHashes: { "x.ts": a } }),
      record(2, { fileHashes: { "x.ts": b } }),
      record(3, { fileHashes: { "x.ts": hashContent("three") } }),
    ];
    expect(detectStuck(progress)).toBeUndefined();
  });

  it("flags no diff after done", () => {
    expect(detectStuck([record(1, { noDiffAfterDone: true })])).toMatchObject({
      signal: "no-diff-after-done",
    });
  });

  it("flags a stall: a timed-out session, or no card event for 4 minutes on a fake clock", () => {
    expect(detectStuck([record(1, { timedOut: true })])).toMatchObject({ signal: "stall" });

    const now = 10 * 60_000;
    const history = [record(1)];
    expect(detectStuck(history, { lastEventAt: now - STALL_MS + 1, now: () => now })).toBeUndefined();
    expect(detectStuck(history, { lastEventAt: now - STALL_MS, now: () => now })).toMatchObject({
      signal: "stall",
    });
    expect(detectStuck(history, { now: () => now })).toBeUndefined();
  });
});
