// M14.T06–T09: the card queue (ready order, file-disjoint parallelism, cut-4, one merge at a time).
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 180_000 });
import { commitCard, lineFixture, mkCard, sleep, type LineFixture } from "../../test/support/line-fixture.js";
import { git } from "./git.js";
import { canRunTogether, CardQueue, patternsOverlap, type CardRunner } from "./queue.js";

let fx: LineFixture | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
});

describe("ready cards (M14.T06)", () => {
  it("only cards whose dependsOn are all committed are ready, by priority", async () => {
    fx = await lineFixture();
    const queue = new CardQueue({
      store: fx.store,
      events: fx.events,
      runCard: () => Promise.reject(new Error("unused")),
    });
    queue.add(mkCard("A", { priority: 1 }));
    queue.add(mkCard("B", { priority: 50, dependsOn: ["A"] }));
    queue.add(mkCard("C", { priority: 10 }));
    queue.add(mkCard("D", { priority: 100 }));
    expect(queue.ready().map((c) => c.id)).toEqual(["D", "C", "A"]);
    fx.store.updateState((s) => ({ ...s, cards: { ...s.cards, A: { status: "committed", attempts: 1 } } }));
    expect(queue.ready().map((c) => c.id)).toEqual(["D", "B", "C"]);
  });
});

describe("parallel cards (M14.T07, M14.T08)", () => {
  it("glob-aware overlap", () => {
    expect(patternsOverlap("src/a/**", "src/a/x.ts")).toBe(true);
    expect(patternsOverlap("src/a/**", "src/b/**")).toBe(false);
    expect(patternsOverlap("src/**/*.ts", "src/a/b.ts")).toBe(true);
    expect(patternsOverlap("src/a.ts", "src/b.ts")).toBe(false);
    expect(canRunTogether({ allowedFiles: ["server/**"] }, { allowedFiles: ["src/x.tsx"] })).toBe(true);
    expect(canRunTogether({ allowedFiles: ["server/**"] }, { allowedFiles: ["server/app.ts"] })).toBe(false);
  });

  async function runWith(parallel: boolean, cards: ReturnType<typeof mkCard>[]) {
    fx = await lineFixture();
    let active = 0;
    let peak = 0;
    const together: string[][] = [];
    const running = new Set<string>();
    const runCard: CardRunner = async (card) => {
      running.add(card.id);
      together.push([...running].sort());
      active += 1;
      peak = Math.max(peak, active);
      await sleep(60);
      active -= 1;
      running.delete(card.id);
      return { status: "committed", commit: "x", attempts: 1 };
    };
    const queue = new CardQueue({
      store: fx.store,
      events: fx.events,
      runCard,
      parallel,
      concurrency: 4,
      pollMs: 10,
    });
    for (const card of cards) queue.add(card);
    const result = await queue.runUntilEmpty();
    return { result, peak, together };
  }

  it("overlapping cards never run together; disjoint ones do when queue.parallel is on", async () => {
    const { result, peak, together } = await runWith(true, [
      mkCard("A", { allowedFiles: ["server/**"] }),
      mkCard("B", { allowedFiles: ["server/app.ts"] }),
      mkCard("C", { allowedFiles: ["src/ItemsPage.tsx"] }),
    ]);
    expect(result.committed.sort()).toEqual(["A", "B", "C"]);
    expect(peak).toBe(2);
    for (const set of together) expect(set.includes("A") && set.includes("B")).toBe(false);
    expect(together.some((set) => set.includes("A") && set.includes("C"))).toBe(true);
  });

  it("cut-4: with queue.parallel off, concurrency is 1", async () => {
    const { result, peak } = await runWith(false, [
      mkCard("A", { allowedFiles: ["a/**"] }),
      mkCard("B", { allowedFiles: ["b/**"] }),
      mkCard("C", { allowedFiles: ["c/**"] }),
    ]);
    expect(result.committed).toHaveLength(3);
    expect(peak).toBe(1);
  });
});

describe("merges (M14.T09)", () => {
  it("land one at a time even when cards finish together", async () => {
    fx = await lineFixture();
    const f = fx;
    const intervals: [number, number][] = [];
    const runCard: CardRunner = async (card, io) => {
      await sleep(20); // all three finish building at about the same time
      const commit = await io.mergeLock(async () => {
        const start = performance.now();
        const sha = await commitCard(f.store, card);
        intervals.push([start, performance.now()]);
        return sha;
      });
      return { status: "committed", commit, attempts: 1 };
    };
    const queue = new CardQueue({
      store: f.store,
      events: f.events,
      runCard,
      parallel: true,
      concurrency: 3,
      pollMs: 10,
    });
    for (const id of ["A", "B", "C"]) queue.add(mkCard(id, { allowedFiles: [`${id}/**`] }));
    const result = await queue.runUntilEmpty();
    expect(result.committed.sort()).toEqual(["A", "B", "C"]);
    intervals.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < intervals.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- i is in range
      expect(intervals[i]![0]).toBeGreaterThanOrEqual(intervals[i - 1]![1]);
    }
    const log = await git(f.store.target, ["log", "--format=%s %P", `factory/${f.store.runId}`]);
    const lines = log.trim().split("\n");
    expect(
      lines
        .slice(0, 3)
        .map((l) => l.split(" ")[0])
        .sort(),
    ).toEqual(["A", "B", "C"]);
    expect(lines.every((l) => l.split(" ").length <= 2)).toBe(true); // no merge commits: linear
  });
});
