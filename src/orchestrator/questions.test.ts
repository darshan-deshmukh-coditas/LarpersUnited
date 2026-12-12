// M14.T11, M14.T12: questions only for cases a, b, c; a question pauses only its cards.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 180_000 });
import { lineFixture, mkCard, sleep, type LineFixture } from "../../test/support/line-fixture.js";
import { main } from "../cli.js";
import { setConfig } from "../core/config.js";
import { ask, answerQuestion, QuestionCaseError } from "./questions.js";
import { CardQueue, type CardRunner } from "./queue.js";

let fx: LineFixture | undefined;
afterEach(async () => {
  setConfig(undefined);
  await fx?.cleanup();
  fx = undefined;
});

describe("ask (M14.T11)", () => {
  it("accepts cases a, b and c and throws on anything else", async () => {
    fx = await lineFixture();
    for (const c of ["a", "b", "c"] as const) {
      expect(ask(fx.ctx, { case: c, text: `q ${c}`, blocks: [] }).reason).toBeDefined();
    }
    for (const bad of ["d", "", "A", "x"]) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- set in beforeEach
      expect(() => ask(fx!.ctx, { case: bad as "a", text: "q", blocks: [] })).toThrow(QuestionCaseError);
    }
    const state = fx.store.loadState();
    expect(state.questions.map((q) => q.reason)).toEqual([
      "spec-conflict",
      "ladder-exhausted",
      "missing-secret",
    ]);
    expect(fx.events.countBy()["question.asked"]).toBe(3);
  });
});

describe("a question pauses only its cards (M14.T12)", () => {
  it("others keep committing; factory answer re-queues the blocked one", async () => {
    fx = await lineFixture();
    const f = fx;
    const order: string[] = [];
    const runCard: CardRunner = async (card) => {
      await sleep(10);
      order.push(card.id);
      return { status: "committed", commit: card.id, attempts: 1 };
    };
    const queue = new CardQueue({ store: f.store, events: f.events, runCard, pollMs: 20 });
    for (const id of ["A", "B", "C"]) queue.add(mkCard(id));
    const question = ask(f.ctx, { case: "b", text: "Which way for B?", blocks: ["B"] });
    expect(f.store.loadState().cards["B"]?.status).toBe("paused");

    const done = queue.runUntilEmpty();
    for (let i = 0; i < 100 && order.length < 2; i++) await sleep(20);
    expect(order.sort()).toEqual(["A", "C"]);
    expect(f.store.loadState().cards["B"]?.status).toBe("paused");

    // `factory answer` through the CLI, as the human would.
    const out: string[] = [];
    const code = await main(["answer", question.id, "go left", "--target", f.store.target, "--no-resume"], {
      out: (t) => out.push(t),
      err: (t) => out.push(t),
    });
    expect(code, out.join("")).toBe(0);
    expect(out.join("")).toContain("re-queued B");
    const result = await done;
    expect(result.committed.sort()).toEqual(["A", "B", "C"]);
    expect(f.store.loadState().questions[0]?.answer).toBe("go left");
  });

  it("answerQuestion keeps a card paused while another open question still blocks it", async () => {
    fx = await lineFixture();
    const queue = new CardQueue({
      store: fx.store,
      events: fx.events,
      runCard: () => Promise.reject(new Error("x")),
    });
    queue.add(mkCard("B"));
    const q1 = ask(fx.ctx, { case: "a", text: "one", blocks: ["B"] });
    ask(fx.ctx, { case: "b", text: "two", blocks: ["B"] });
    expect(answerQuestion(fx.ctx, q1.id, "ok").requeued).toEqual([]);
    expect(fx.store.loadState().cards["B"]?.status).toBe("paused");
  });
});
