import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Budgets, type Limits } from "./budgets.js";

const LIMITS = new Map<string, Limits>([["p", { rpm: 2, rpd: 3, tpm: 100 }]]);
let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("token buckets (M02.T03)", () => {
  it("refuses once RPM is reached and refills after 60 s", () => {
    let now = Date.UTC(2026, 11, 10, 9, 0, 0);
    const budgets = new Budgets(LIMITS, { now: () => now });
    budgets.spend("p", 1);
    budgets.spend("p", 1);
    expect(budgets.canSpend("p")).toBe(false);
    now += 59_000;
    expect(budgets.canSpend("p")).toBe(false);
    now += 2_000;
    expect(budgets.canSpend("p")).toBe(true);
  });

  it("refuses once RPD is reached, even after the minute passes", () => {
    let now = Date.UTC(2026, 11, 10, 9, 0, 0);
    const budgets = new Budgets(LIMITS, { now: () => now });
    for (let i = 0; i < 3; i++) {
      budgets.spend("p", 1);
      now += 61_000;
    }
    expect(budgets.canSpend("p")).toBe(false);
    expect(budgets.remainingRpd("p")).toBe(0);
  });

  it("refuses when the estimate would pass TPM, and refills after a minute", () => {
    let now = Date.UTC(2026, 11, 10, 9, 0, 0);
    const budgets = new Budgets(LIMITS, { now: () => now });
    budgets.spend("p", 80);
    expect(budgets.canSpend("p", 30)).toBe(false);
    expect(budgets.canSpend("p", 20)).toBe(true);
    expect(budgets.remainingTpm("p")).toBe(20);
    now += 61_000;
    expect(budgets.canSpend("p", 100)).toBe(true);
  });

  it("starts a new day's RPD count at UTC midnight", () => {
    let now = Date.UTC(2026, 11, 10, 23, 58, 0);
    const budgets = new Budgets(LIMITS, { now: () => now });
    budgets.spend("p", 1);
    budgets.spend("p", 1);
    now = Date.UTC(2026, 11, 11, 0, 5, 0);
    expect(budgets.usedToday("p").requests).toBe(0);
  });

  it("holds a provider back during a cooldown", () => {
    let now = Date.UTC(2026, 11, 10, 9, 0, 0);
    const budgets = new Budgets(LIMITS, { now: () => now });
    budgets.cooldown("p", 30_000);
    expect(budgets.canSpend("p")).toBe(false);
    now += 31_000;
    expect(budgets.canSpend("p")).toBe(true);
  });

  it("throws for an unknown provider", () => {
    expect(() => new Budgets(LIMITS).canSpend("zzz")).toThrow(/No limits/);
  });
});

describe("persistence (M02.T04)", () => {
  it("saves to the file and reloads, so the daily count survives a restart", () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "budgets-"));
    const file = path.join(dir, "var", "budgets.json");
    const now = () => Date.UTC(2026, 11, 10, 9, 0, 0);
    const first = new Budgets(LIMITS, { file, now });
    first.spend("p", 40);
    first.spend("p", 10);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      "2026-12-10": { p: { requests: 2, tokens: 50 } },
    });

    const second = new Budgets(LIMITS, { file, now });
    expect(second.usedToday("p")).toEqual({ requests: 2, tokens: 50 });
    expect(second.remainingRpd("p")).toBe(1);
  });

  it("survives a corrupt file", () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "budgets-"));
    const file = path.join(dir, "budgets.json");
    new Budgets(LIMITS, { file }).spend("p", 1);
    writeFileSync(file, "{not json");
    expect(new Budgets(LIMITS, { file }).usedToday("p").requests).toBe(0);
  });
});
