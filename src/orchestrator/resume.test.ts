// M14.T17: kill the orchestrator mid-build; `factory resume` resets that card and finishes.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 180_000 });
import { lineFixture, mkCard, type LineFixture } from "../../test/support/line-fixture.js";
import { fakeLine } from "../../test/support/line-deps.js";
import { main } from "../cli.js";
import { setConfig } from "../core/config.js";
import { createWorktree, git } from "./git.js";
import { runPipeline } from "./state-machine.js";
import { buildStationList } from "./stations.js";

let fx: LineFixture | undefined;
let root: string | undefined;
afterEach(async () => {
  setConfig(undefined);
  await fx?.cleanup();
  if (root) rmSync(root, { recursive: true, force: true });
  fx = undefined;
});

describe("resume (M14.T17)", () => {
  it("resets the interrupted card to its startCommit, keeps committed cards, and finishes", async () => {
    fx = await lineFixture();
    const f = fx;
    root = mkdtempSync(path.join(os.tmpdir(), "factory-resume-wt-"));
    const wtRoot = root;
    const cards = [mkCard("A", { priority: 2 }), mkCard("B", { priority: 1 })];

    const first = fakeLine({
      cards,
      outcome: (card) => (card.id === "B" ? "throw" : "committed"),
      onBuild: async (card) => {
        if (card.id !== "B") return;
        const wt = await createWorktree({
          target: f.store.target,
          runId: f.store.runId,
          cardId: "B",
          root: wtRoot,
        });
        writeFileSync(path.join(wt.dir, "half-done.ts"), "export const x = 1;\n");
        f.store.updateState((s) => ({
          ...s,
          cards: { ...s.cards, B: { status: "building", attempts: 1, startCommit: wt.startCommit } },
        }));
      },
    });
    await expect(runPipeline(f.ctx, buildStationList(f.config.factory, first.deps))).rejects.toThrow(
      /killed/,
    );
    expect(f.store.loadState().cards["B"]?.status).toBe("building");
    expect(f.store.loadState().cards["A"]?.status).toBe("committed");

    const second = fakeLine({ cards, store: f.store });
    const out: string[] = [];
    const code = await main(["resume", f.store.runId, "--target", f.store.target], {
      out: (t) => out.push(t),
      err: (t) => out.push(t),
      worktreesRoot: wtRoot,
      line: () => buildStationList(f.config.factory, second.deps),
    });
    expect(code, out.join("")).toBe(0);
    expect(out.join("")).toContain("reset B to their start commit");
    expect(existsSync(path.join(wtRoot, f.store.runId, "B", "half-done.ts"))).toBe(false);
    expect(second.built).toEqual(["B"]); // A is not built again
    expect(second.calls).not.toContain("preflight");
    expect(f.store.loadState().station).toBe("done");
    const log = (await git(f.store.target, ["log", "--format=%s", `factory/${f.store.runId}`]))
      .trim()
      .split("\n");
    expect(log.slice(0, 2)).toEqual(["B", "A"]);
  });
});
