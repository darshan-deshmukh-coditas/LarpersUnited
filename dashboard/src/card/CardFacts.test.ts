import { describe, expect, it } from "vitest";
import type { CardDetail, GateResult } from "../api";
import { cardDuration, formatDuration, lastGate } from "./CardFacts";

const g = (ts: string, gate: string, ok: boolean): GateResult => ({ ts, gate, ok });

describe("formatDuration", () => {
  it("formats seconds, minutes and hours", () => {
    expect(formatDuration(42_000)).toBe("42 s");
    expect(formatDuration(185_000)).toBe("3 min 5 s");
    expect(formatDuration(120_000)).toBe("2 min");
    expect(formatDuration(3_720_000)).toBe("1 h 2 min");
    expect(formatDuration(-1)).toBe("");
  });
});

describe("cardDuration", () => {
  const data = {
    events: [{ ts: "2026-01-01T00:00:10Z" }, { ts: "2026-01-01T00:01:10Z" }],
    attempts: [{ startedAt: "2026-01-01T00:00:00Z" }],
  } as unknown as Pick<CardDetail, "events" | "attempts">;
  it("spans first to last timestamp", () => {
    expect(cardDuration(data, false)).toBe(70_000);
  });
  it("runs to now while running", () => {
    expect(cardDuration(data, true, Date.parse("2026-01-01T00:02:00Z"))).toBe(120_000);
  });
  it("is undefined without timestamps", () => {
    expect(cardDuration({ events: [], attempts: [] }, false)).toBeUndefined();
  });
});

describe("lastGate", () => {
  it("picks the newest gate across sources", () => {
    const data = {
      gates: [g("2026-01-01T00:00:01Z", "typecheck", true)],
      attempts: [{ gates: [g("2026-01-01T00:00:05Z", "tests", false)] }],
      row: { lastGate: g("2026-01-01T00:00:03Z", "lint", true) },
    } as unknown as Pick<CardDetail, "gates" | "attempts" | "row">;
    expect(lastGate(data)?.gate).toBe("tests");
  });
});
