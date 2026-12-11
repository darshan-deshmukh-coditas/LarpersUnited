// M14.T10, M14.T16: failure loops through fix cards, and a parked card reported "not done".
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 180_000 });
import { lineFixture, mkCard, type LineFixture } from "../../test/support/line-fixture.js";
import { fakeLine } from "../../test/support/line-deps.js";
import { git } from "./git.js";
import { runPipeline } from "./state-machine.js";
import { buildStationList } from "./stations.js";

let fx: LineFixture | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
});

const branchLog = async (f: LineFixture) =>
  (await git(f.store.target, ["log", "--format=%s", `factory/${f.store.runId}`])).trim().split("\n");

describe("failure loop (M14.T10)", () => {
  it("an integration failure becomes a fix card, and the line re-runs build → integration → acceptance", async () => {
    fx = await lineFixture();
    const line = fakeLine({
      cards: [mkCard("C-1", { criteria: ["AC-1", "AC-2"] })],
      integration: (round) =>
        round === 1
          ? {
              failures: [
                {
                  source: "sealed",
                  test: "AC-2 filters by q",
                  message: "expected 1 item",
                  criteria: ["AC-2"],
                },
              ],
            }
          : { failures: [] },
    });
    const result = await runPipeline(fx.ctx, buildStationList(fx.config.factory, line.deps));
    expect(result).toEqual({ status: "done" });
    const tail = line.calls.slice(line.calls.indexOf("build:C-1"));
    expect(tail).toEqual([
      "build:C-1",
      "integration",
      "build:F-1",
      "integration",
      "acceptance",
      "merge-gate",
      "deploy",
      "watch",
      "report",
    ]);
    expect(line.fixCalls[0]?.[0]?.criteria).toEqual(["AC-2"]);
    // Only cards commit: nothing landed from the failed integration state.
    expect((await branchLog(fx)).slice(0, 2)).toEqual(["F-1", "C-1"]);
    expect(fx.store.loadState().cards["F-1"]?.status).toBe("committed");
    expect(fx.events.countBy()["line.loop"]).toBe(1);
  });

  it("acceptance gaps and a deploy rollback loop back to build too", async () => {
    fx = await lineFixture();
    const line = fakeLine({
      gaps: (round) => (round === 1 ? [{ criterion: "AC-4", message: "no empty state" }] : []),
      smokeFails: (round) => round === 1,
    });
    const result = await runPipeline(fx.ctx, buildStationList(fx.config.factory, line.deps));
    expect(result).toEqual({ status: "done" });
    expect(line.built).toEqual(["C-1", "F-1", "F-2"]);
    expect(line.calls.filter((c) => c === "deploy")).toHaveLength(2);
  });

  it("stops looping after run.maxFixLoops and ships what is green", async () => {
    fx = await lineFixture({ factory: { run: { maxFixLoops: 1 } } });
    const line = fakeLine({
      integration: () => ({
        failures: [{ source: "sealed", test: "AC-5", message: "x", criteria: ["AC-5"] }],
      }),
    });
    const result = await runPipeline(fx.ctx, buildStationList(fx.config.factory, line.deps));
    expect(result).toEqual({ status: "done" });
    expect(line.calls.filter((c) => c === "integration")).toHaveLength(2);
    const report = readFileSync(path.join(fx.store.dir, "RUN_REPORT.md"), "utf8");
    expect(report).toMatch(/\| AC-5:[^|]*\| not done \|/);
  });
});

describe("parked card (M14.T16)", () => {
  it("is never merged, the run finishes green, and its criteria are 'not done'", async () => {
    fx = await lineFixture();
    const line = fakeLine({
      cards: [
        mkCard("C-1", { criteria: ["AC-1"], priority: 2 }),
        mkCard("C-2", { criteria: ["AC-2"], priority: 1 }),
      ],
      outcome: (card) => (card.id === "C-2" ? "parked" : "committed"),
    });
    const result = await runPipeline(fx.ctx, buildStationList(fx.config.factory, line.deps));
    expect(result).toEqual({ status: "done" });
    const state = fx.store.loadState();
    expect(state.cards["C-2"]?.status).toBe("parked");
    expect(state.questions.map((q) => q.reason)).toEqual(["ladder-exhausted"]);
    expect(state.gates["integration"]?.ok).toBe(true);
    expect(await branchLog(fx)).not.toContain("C-2");
    const report = readFileSync(path.join(fx.store.dir, "RUN_REPORT.md"), "utf8");
    expect(report).toMatch(/\| AC-1:[^|]*\| done \|/);
    expect(report).toMatch(/\| AC-2:[^|]*\| not done \|/);
    expect(report).toMatch(/C-2 parked/);
  });
});
