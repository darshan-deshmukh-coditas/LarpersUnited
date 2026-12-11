/**
 * Spend and time ceilings per card and per run (M14.07, spec §5).
 *
 * - **Card.** Each ladder rung gets an equal share of the card's budget (`card.maxTokens` and
 *   `card.maxMinutes` over `card.maxAttempts`). An attempt over its share moves the card to the next
 *   rung; a card over its whole budget parks. M03's ladder enforces the whole-card part
 *   (`ceilingReached`); the per-attempt time share is passed to `runCard` as the session timeout,
 *   so a slow attempt ends and the ladder moves up.
 * - **Run.** Spend from `cost.jsonl` and minutes since the start. Over either run ceiling the line
 *   freezes (`clock.ts`).
 */
import path from "node:path";
import type { FactoryConfig } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import { COST_FILE, totalsOf } from "../router/usage.js";

export interface CardLimits {
  maxTokens: number;
  maxMinutes: number;
  maxAttempts: number;
}

export interface CardSpend {
  /** The rung of the current attempt (1–4). */
  rung: number;
  attemptTokens: number;
  attemptMinutes: number;
  totalTokens: number;
  totalMinutes: number;
}

export type CardVerdict =
  | { action: "continue" }
  | { action: "next-rung"; reason: string }
  | { action: "park"; reason: string };

/** The budget one attempt gets. */
export function attemptShare(limits: CardLimits): { tokens: number; minutes: number } {
  const n = Math.max(1, limits.maxAttempts);
  return { tokens: limits.maxTokens / n, minutes: limits.maxMinutes / n };
}

export function cardVerdict(spend: CardSpend, limits: CardLimits): CardVerdict {
  if (spend.totalTokens >= limits.maxTokens) {
    return { action: "park", reason: `card spend ceiling (${String(spend.totalTokens)} tokens)` };
  }
  if (spend.totalMinutes >= limits.maxMinutes) {
    return { action: "park", reason: `card time ceiling (${spend.totalMinutes.toFixed(1)} min)` };
  }
  const share = attemptShare(limits);
  const over =
    spend.attemptTokens >= share.tokens
      ? `attempt spend ${String(spend.attemptTokens)} over ${String(Math.round(share.tokens))} tokens`
      : spend.attemptMinutes >= share.minutes
        ? `attempt time ${spend.attemptMinutes.toFixed(1)} over ${share.minutes.toFixed(1)} min`
        : undefined;
  if (over === undefined) return { action: "continue" };
  // Rung 4 is the last attempt; past it the ladder parks.
  return spend.rung >= 4 ? { action: "park", reason: over } : { action: "next-rung", reason: over };
}

export interface RunCeilings {
  runTokens?: number | undefined;
  runMinutes?: number | undefined;
}

export interface RunSpend {
  tokens: number;
  minutes: number;
}

/** Why the run is over a ceiling, or undefined. */
export function runOver(spend: RunSpend, ceilings: RunCeilings): string | undefined {
  if (ceilings.runTokens !== undefined && spend.tokens >= ceilings.runTokens) {
    return `run spend ceiling reached (${String(spend.tokens)} of ${String(ceilings.runTokens)} tokens)`;
  }
  if (ceilings.runMinutes !== undefined && spend.minutes >= ceilings.runMinutes) {
    return `run time ceiling reached (${spend.minutes.toFixed(1)} of ${String(ceilings.runMinutes)} minutes)`;
  }
  return undefined;
}

/** Spend so far for a run: tokens from `cost.jsonl`, minutes since `state.startedAt`. */
export function runSpend(store: RunStore, now: Date): RunSpend {
  const totals = totalsOf(path.join(store.dir, COST_FILE)).total;
  const startedAt = new Date(store.loadState().startedAt).getTime();
  return { tokens: totals.tokensIn + totals.tokensOut, minutes: (now.getTime() - startedAt) / 60_000 };
}

export function ceilingsOf(cfg: FactoryConfig): { card: CardLimits; run: RunCeilings } {
  return {
    card: cfg.card,
    run: { runTokens: cfg.ceilings.runTokens, runMinutes: cfg.ceilings.runMinutes },
  };
}
