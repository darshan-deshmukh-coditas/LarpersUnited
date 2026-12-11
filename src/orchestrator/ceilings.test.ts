// M14.T13: ceilings per card (next rung, then park) and per run (freeze).
import { afterEach, describe, expect, it } from "vitest";
import { lineFixture, type LineFixture } from "../../test/support/line-fixture.js";
import { attemptShare, cardVerdict, runOver, runSpend } from "./ceilings.js";
import { linePhase } from "./stations.js";

const limits = { maxTokens: 100_000, maxMinutes: 20, maxAttempts: 4 };

describe("card ceilings (M14.T13)", () => {
  it("an attempt over its share moves the card up the ladder; the whole budget parks it", () => {
    expect(attemptShare(limits)).toEqual({ tokens: 25_000, minutes: 5 });
    const base = { rung: 1, attemptTokens: 1000, attemptMinutes: 1, totalTokens: 1000, totalMinutes: 1 };
    expect(cardVerdict(base, limits)).toEqual({ action: "continue" });
    expect(cardVerdict({ ...base, attemptTokens: 30_000, totalTokens: 30_000 }, limits).action).toBe(
      "next-rung",
    );
    expect(cardVerdict({ ...base, attemptMinutes: 6, totalMinutes: 6 }, limits).action).toBe("next-rung");
    expect(cardVerdict({ ...base, rung: 4, attemptMinutes: 6, totalMinutes: 16 }, limits).action).toBe(
      "park",
    );
    expect(cardVerdict({ ...base, totalTokens: 100_000 }, limits).action).toBe("park");
    expect(cardVerdict({ ...base, totalMinutes: 21 }, limits).action).toBe("park");
  });
});

describe("run ceilings (M14.T13)", () => {
  let fx: LineFixture | undefined;
  afterEach(async () => {
    await fx?.cleanup();
    fx = undefined;
  });

  it("reports which run ceiling is over", () => {
    expect(runOver({ tokens: 10, minutes: 1 }, { runTokens: 100, runMinutes: 60 })).toBeUndefined();
    expect(runOver({ tokens: 100, minutes: 1 }, { runTokens: 100 })).toMatch(/spend/);
    expect(runOver({ tokens: 1, minutes: 61 }, { runMinutes: 60 })).toMatch(/time/);
  });

  it("the run over its spend ceiling enters freeze, and stays frozen", async () => {
    fx = await lineFixture({ factory: { ceilings: { runTokens: 1000 } } });
    expect(linePhase(fx.ctx, fx.config.factory)).toBe("normal");
    fx.store.writeText(
      "cost.jsonl",
      `${JSON.stringify({ model: "m", station: "build", tokensIn: 900, tokensOut: 200, ms: 5 })}\n`,
      { append: true },
    );
    expect(runSpend(fx.store, fx.clock.now()).tokens).toBe(1100);
    expect(linePhase(fx.ctx, fx.config.factory)).toBe("freeze");
    expect(fx.events.countBy()["line.freeze"]).toBe(1);
  });

  it("the run over its time ceiling enters freeze", async () => {
    fx = await lineFixture({ factory: { ceilings: { runMinutes: 30 } } });
    fx.clock.advanceMinutes(31);
    expect(linePhase(fx.ctx, fx.config.factory)).toBe("freeze");
  });
});
