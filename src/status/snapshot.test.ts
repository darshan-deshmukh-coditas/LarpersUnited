// M13.T04–T08: the snapshot reads files, the event log and git, never a model.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { at, sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import { STATION_NAMES } from "../core/schemas.js";
import { EventLog } from "./events.js";
import { renderStatus } from "./render.js";
import { buildSnapshot } from "./snapshot.js";
import { toStationWord } from "./trail.js";

// M13.T06: any router code that runs throws.
vi.mock("../router/router.js", () => {
  throw new Error("the status snapshot must not load the router");
});
vi.mock("../router/client.js", () => {
  throw new Error("the status snapshot must not load the model client");
});

let run: SampleRun;
beforeAll(async () => {
  run = await sampleRun();
});
afterAll(async () => {
  await run.cleanup();
});

describe("M13.T04 station is an [S4] word", () => {
  it("maps internal names to the eight words", () => {
    expect(toStationWord("ship")).toBe("deploy");
    expect(toStationWord("preflight")).toBe("understand");
    expect(toStationWord("integration")).toBe("test");
    expect(toStationWord("acceptance")).toBe("review");
    for (const word of STATION_NAMES) expect(toStationWord(word)).toBe(word);
    for (const name of ["spec", "smoke", "nonsense", "done"]) {
      expect(STATION_NAMES).toContain(toStationWord(name));
    }
  });

  it("takes the snapshot's station from the last station.start event", () => {
    const s = buildSnapshot(run.target, run.runId, at(12));
    expect(s.station).toBe("build");
  });
});

describe("M13.T05 honest numbers", () => {
  it("reads tests, commits and cost from events, git and cost.jsonl", () => {
    const s = buildSnapshot(run.target, run.runId, at(12), { team: "t" });
    // The last test run with counts is integration.result (14/16); the later gate.fail has none.
    expect(s.tests).toEqual({ passing: 14, total: 16, source: "integration" });
    expect(s.detail.sealed).toEqual({ passing: 4, total: 5 });
    expect(s.detail.regression).toEqual({ passing: 10, total: 11 });
    expect(s.commits).toBe(run.commits);
    expect(s.costUsd).toBe(0);
    expect(s.task).toEqual({ index: 3, total: 4, title: "RTK endpoint for risk filters" });
    expect(s.detail.perModel).toEqual([
      { model: "m1@p1", calls: 2, tokens: 1800, r429: 0 },
      { model: "m2@p2", calls: 2, tokens: 3500, r429: 1 },
    ]);
    expect(s.detail.minutesPerStation).toEqual({ understand: 2, plan: 3, build: 7 });
  });

  it("takes a gate's counts when it is the newest test run", async () => {
    const other = await sampleRun();
    try {
      const log = EventLog.open(other.store.eventsFile);
      try {
        log.append({
          runId: other.runId,
          station: "build",
          cardId: "C02",
          type: "card.gate.pass",
          data: { gate: "run-checks", passing: 15, total: 17 },
          ts: at(11.5).toISOString(),
        });
      } finally {
        log.close();
      }
      expect(buildSnapshot(other.target, other.runId, at(12)).tests).toEqual({
        passing: 15,
        total: 17,
        source: "gate",
      });
    } finally {
      await other.cleanup();
    }
  });

  it("sums cost from cost.jsonl", () => {
    const lines = readFileSync(path.join(run.store.dir, "cost.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(4);
    const s = buildSnapshot(run.target, run.runId, at(12));
    expect(s.detail.perModel.reduce((sum, m) => sum + m.calls, 0)).toBe(4);
  });
});

describe("M13.T06 no model is called", () => {
  it("builds and renders with the router replaced by one that throws", () => {
    const s = buildSnapshot(run.target, run.runId, at(12));
    expect(renderStatus(s)).toMatch(/^# status · team /);
    for (const file of ["snapshot.ts", "trail.ts", "render.ts"]) {
      const source = readFileSync(path.join(import.meta.dirname, file), "utf8");
      expect(source).not.toMatch(/from "\.\.\/router\//);
    }
  });
});

describe("M13.T07 stuck on: an open question, or nothing", () => {
  it("shows the open question's text, then nothing once answered", () => {
    const parkedText = buildSnapshot(run.target, run.runId, at(12)).stuckOn;
    expect(parkedText).toMatch(/^parked: C03/);

    run.store.updateState((state) => ({
      ...state,
      cards: { ...state.cards, C03: { status: "committed", attempts: 5 } },
      questions: [
        {
          id: "Q1",
          station: "build",
          reason: "spec-conflict",
          text: "Should the filter reset on logout?",
          askedAt: at(11).toISOString(),
        },
      ],
    }));
    expect(buildSnapshot(run.target, run.runId, at(12)).stuckOn).toBe("Should the filter reset on logout?");

    run.store.updateState((state) => ({
      ...state,
      questions: state.questions.map((q) => ({ ...q, answer: "yes", answeredAt: at(12).toISOString() })),
    }));
    expect(buildSnapshot(run.target, run.runId, at(12)).stuckOn).toBe("nothing");
  });
});

describe("M13.T08 staleness", () => {
  it("reads 'no progress for 5 min (last: build)' when the last event is 5 minutes old", () => {
    // The fixture's last event is at minute 11.
    const s = buildSnapshot(run.target, run.runId, at(16));
    expect(s.stuckOn).toBe("no progress for 5 min (last: build)");
    expect(renderStatus(s)).toContain("stuck on:  no progress for 5 min (last: build)");
    expect(buildSnapshot(run.target, run.runId, at(14)).stuckOn).not.toMatch(/no progress/);
  });
});
