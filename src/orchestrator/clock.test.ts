// M14.T14, M14.T15: the run clock phases, focus filtering and the freeze.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 180_000 });
import { lineFixture, mkCard, type LineFixture } from "../../test/support/line-fixture.js";
import { fakeLine } from "../../test/support/line-deps.js";
import { git } from "./git.js";
import { mayStart, phase } from "./clock.js";
import { CardQueue } from "./queue.js";
import { runPipeline } from "./state-machine.js";
import { buildStationList } from "./stations.js";

const start = "2026-12-12T12:00:00.000Z";
const at = (minutes: number) => new Date(Date.parse(start) + minutes * 60_000);

describe("phase (M14.T14)", () => {
  const clock = { startedAt: start, windowMinutes: 100 };
  it("normal below 70%, focus 70–90%, freeze at 90% or more", () => {
    expect(phase(at(0), clock)).toBe("normal");
    expect(phase(at(69.9), clock)).toBe("normal");
    expect(phase(at(70), clock)).toBe("focus");
    expect(phase(at(89.9), clock)).toBe("focus");
    expect(phase(at(90), clock)).toBe("freeze");
    expect(phase(at(500), clock)).toBe("freeze");
    expect(phase(at(500), { startedAt: start })).toBe("normal");
  });

  it("in focus only fix cards for failing sealed tests may start", () => {
    const failing = new Set(["AC-2"]);
    expect(mayStart(mkCard("A"), "normal", failing)).toBe(true);
    expect(mayStart(mkCard("A"), "focus", failing)).toBe(false);
    expect(mayStart(mkCard("F", { kind: "fix", criteria: ["AC-1"] }), "focus", failing)).toBe(false);
    expect(mayStart(mkCard("F", { kind: "fix", criteria: ["AC-2"] }), "focus", failing)).toBe(true);
    expect(mayStart(mkCard("F", { kind: "fix", criteria: ["AC-2"] }), "freeze", failing)).toBe(false);
  });

  let fx: LineFixture | undefined;
  afterEach(async () => {
    await fx?.cleanup();
    fx = undefined;
  });

  it("the queue in focus starts only the sealed fix card", async () => {
    fx = await lineFixture();
    const started: string[] = [];
    const queue = new CardQueue({
      store: fx.store,
      events: fx.events,
      runCard: (card) => {
        started.push(card.id);
        return Promise.resolve({ status: "committed", commit: "x", attempts: 1 });
      },
      phase: () => "focus",
      failingCriteria: () => new Set(["AC-3"]),
      pollMs: 5,
    });
    queue.add(mkCard("A", { priority: 5 }));
    queue.add(mkCard("F-1", { kind: "fix", criteria: ["AC-3"] }));
    queue.add(mkCard("F-2", { kind: "fix", criteria: ["AC-1"] }));
    const result = await queue.runUntilEmpty();
    expect(started).toEqual(["F-1"]);
    expect(result.notStarted.sort()).toEqual(["A", "F-2"]);
  });
});

describe("freeze (M14.T15)", () => {
  let fx: LineFixture | undefined;
  afterEach(async () => {
    await fx?.cleanup();
    fx = undefined;
  });

  it("cancels queued cards, lets the running card finish, then integration, merge gate, deploy and report", async () => {
    fx = await lineFixture({ windowMinutes: 100 });
    const f = fx;
    const line = fakeLine({
      cards: [mkCard("A", { priority: 3 }), mkCard("B", { priority: 2 }), mkCard("C", { priority: 1 })],
      onBuild: (card) => {
        if (card.id === "A") f.clock.advanceMinutes(95); // the clock passes 90% while A builds
      },
    });
    const result = await runPipeline(f.ctx, buildStationList(f.config.factory, line.deps));
    expect(result).toEqual({ status: "done" });
    expect(line.built).toEqual(["A"]);
    const state = f.store.loadState();
    expect(state.cards["B"]?.status).toBe("parked");
    expect(state.cards["C"]?.parkedReason).toMatch(/freeze/);
    const after = line.calls.slice(line.calls.indexOf("build:A") + 1);
    expect(after).toEqual(["integration", "acceptance", "merge-gate", "deploy", "report"]);
    expect(state.gates["integration"]?.ok).toBe(true);
    const tags = await git(f.store.target, ["tag", "--list", "factory/good/*"]);
    expect(tags).toContain(`factory/good/${f.store.runId}/`);
    const report = readFileSync(path.join(f.store.dir, "RUN_REPORT.md"), "utf8");
    expect(report).toMatch(/B parked \(freeze/);
    expect(existsSync(path.join(f.store.dir, "release", "deploy.json"))).toBe(true);
  });
});
