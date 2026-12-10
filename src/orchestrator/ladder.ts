/**
 * The escalation ladder (M03, spec §5): what to do next for a card after each attempt.
 *
 *   rung 1  primary model, fresh session            (`pick("code-S")`)
 *   rung 2  same model, fresh session + notes       (skipped when the model cannot be used now)
 *   rung 3  a different family + notes              (skipped when there is none)
 *   rung 4  `hooks.replan` once; after "widen", one more attempt, then park
 *   rung 5  park
 *
 * A stuck signal on rung 1 skips the same-model retry (rung 1 -> 3); on rung 2 or 3 it moves up
 * one rung as normal. A plain failure moves one rung. A "no-fit" from pack jumps to rung 4.
 * Per-card ceilings (tokens, minutes, attempts) park the card when reached.
 *
 * `nextRung` only decides; the card loop owns the state, calls `hooks.replan` on rung 4 and
 * feeds the answer to `afterReplan`.
 */
import type { ModelEntry } from "../router/models.js";
import type { StuckSignal } from "./stuck.js";

export const CODER_POOL = "code-S";

export interface LadderLimits {
  maxTokens: number;
  maxMinutes: number;
  maxAttempts: number;
}

export interface LadderState {
  /** Rung of the last attempt; 0 before the first. */
  rung: 0 | 1 | 2 | 3 | 4;
  /** Attempts made so far. */
  attempts: number;
  tokens: number;
  /** Epoch ms when the card started. */
  startedAt: number;
  /** The rung 1 model. */
  primary?: ModelEntry;
  /** `hooks.replan` has been asked. */
  replanned: boolean;
  /** The attempt after a "widen" has been spent: the next failure parks. */
  widenedAttemptDone: boolean;
}

export function newLadderState(startedAt: number): LadderState {
  return { rung: 0, attempts: 0, tokens: 0, startedAt, replanned: false, widenedAttemptDone: false };
}

export type LadderSignal =
  { kind: "start" } | { kind: "failure" } | { kind: "stuck"; signal: StuckSignal } | { kind: "no-fit" };

export type LadderDecision =
  | { action: "attempt"; rung: 1 | 2 | 3 | 4; model: ModelEntry; withNotes: boolean; skipped?: string }
  | { action: "replan"; rung: 4; reason: string }
  | { action: "park"; rung: 5; reason: string };

export interface LadderDeps {
  pick(pool: string, options?: { notFamily?: string }): ModelEntry | null;
  family(ref: string): string;
  /** Can this model take a call right now (healthy, key present, budget left)? */
  canUse(model: ModelEntry): boolean;
  limits: LadderLimits;
  /** Injectable clock; default `Date.now`. */
  now?: () => number;
}

const park = (reason: string): LadderDecision => ({ action: "park", rung: 5, reason });

/** The ceiling that has been reached, if any. */
export function ceilingReached(state: LadderState, deps: LadderDeps): string | undefined {
  const { limits } = deps;
  if (state.attempts >= limits.maxAttempts) {
    return `attempt ceiling reached (${String(state.attempts)} of ${String(limits.maxAttempts)})`;
  }
  if (state.tokens >= limits.maxTokens) {
    return `token ceiling reached (${String(state.tokens)} of ${String(limits.maxTokens)})`;
  }
  const minutes = ((deps.now ?? Date.now)() - state.startedAt) / 60_000;
  if (minutes >= limits.maxMinutes) {
    return `time ceiling reached (${minutes.toFixed(1)} of ${String(limits.maxMinutes)} minutes)`;
  }
  return undefined;
}

export function nextRung(state: LadderState, signal: LadderSignal, deps: LadderDeps): LadderDecision {
  if (signal.kind === "start") {
    const model = deps.pick(CODER_POOL);
    if (!model) return park(`no model is available in ${CODER_POOL}`);
    state.primary = model;
    return { action: "attempt", rung: 1, model, withNotes: false };
  }

  const ceiling = ceilingReached(state, deps);
  if (ceiling) return park(ceiling);

  // A plain failure moves one rung; a stuck signal on rung 1 skips rung 2; no-fit goes to 4.
  let target: number;
  if (signal.kind === "no-fit") target = 4;
  else if (signal.kind === "stuck" && state.rung <= 1) target = 3;
  else target = state.rung + 1;

  if (target > 4 || state.rung >= 4) return park("the escalation ladder is exhausted");

  const primary = state.primary;
  let skipped: string | undefined;
  if (target <= 2) {
    // Rung 2: the same model, if it can still be used.
    if (primary && deps.canUse(primary)) {
      return { action: "attempt", rung: 2, model: primary, withNotes: true };
    }
    skipped = "the primary model cannot be used now";
    target = 3;
  }
  if (target === 3) {
    const family = primary ? deps.family(primary.ref) : undefined;
    const model = deps.pick(CODER_POOL, family === undefined ? {} : { notFamily: family });
    if (model) {
      return { action: "attempt", rung: 3, model, withNotes: true, ...(skipped ? { skipped } : {}) };
    }
  }
  return replanOnce(state, signal);
}

function replanOnce(state: LadderState, signal: LadderSignal): LadderDecision {
  if (state.replanned) return park("the escalation ladder is exhausted");
  state.replanned = true;
  state.rung = 4;
  return {
    action: "replan",
    rung: 4,
    reason: signal.kind === "no-fit" ? "the card does not fit the model's window" : "rungs 1 to 3 failed",
  };
}

/** What the replanner said, as a ladder decision. `split` and `park` end the card. */
export function afterReplan(
  state: LadderState,
  result: { action: "park" | "widen" | "split"; reason: string },
  deps: LadderDeps,
): LadderDecision {
  if (result.action === "park") return park(`replan: ${result.reason}`);
  if (result.action === "split") return park(`split: ${result.reason}`);
  const ceiling = ceilingReached(state, deps);
  if (ceiling) return park(ceiling);
  const model = deps.pick(CODER_POOL) ?? state.primary;
  if (!model) return park("no model is available after the replan");
  return { action: "attempt", rung: 4, model, withNotes: true };
}

/**
 * Record a finished attempt on the state. After the one attempt that follows a "widen",
 * `widenedAttemptDone` is set so the next failure parks.
 */
export function recordAttempt(
  state: LadderState,
  decision: Extract<LadderDecision, { action: "attempt" }>,
  tokens: number,
): void {
  state.attempts += 1;
  state.tokens += tokens;
  state.rung = decision.rung;
  if (decision.rung === 4) state.widenedAttemptDone = true;
}
