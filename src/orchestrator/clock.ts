/**
 * The run clock (M14.07, spec §5 "the run clock (70% and 90%)").
 *
 * - normal: below 70% of the window, every ready card may start;
 * - focus: 70–90%, the queue only starts fix cards for failing sealed tests;
 * - freeze: 90% or more, no new cards; final integration, merge gate, deploy and report.
 *
 * No window configured means no clock: always normal (a run-ceiling freeze still applies).
 */
import type { Card, RunState } from "../core/schemas.js";

export type Phase = "normal" | "focus" | "freeze";

export interface RunClock {
  startedAt: string;
  windowMinutes?: number;
  focusAt?: number;
  freezeAt?: number;
}

export const DEFAULT_FOCUS_AT = 0.7;
export const DEFAULT_FREEZE_AT = 0.9;

/** Share of the window used so far, or undefined without a window. */
export function elapsedShare(now: Date, clock: RunClock): number | undefined {
  if (clock.windowMinutes === undefined) return undefined;
  const ms = now.getTime() - new Date(clock.startedAt).getTime();
  return ms / (clock.windowMinutes * 60_000);
}

export function phase(now: Date, clock: RunClock): Phase {
  const share = elapsedShare(now, clock);
  if (share === undefined) return "normal";
  if (share >= (clock.freezeAt ?? DEFAULT_FREEZE_AT)) return "freeze";
  if (share >= (clock.focusAt ?? DEFAULT_FOCUS_AT)) return "focus";
  return "normal";
}

/** The clock of a run, from `state.json` and the config thresholds. */
export function runClock(
  state: Pick<RunState, "clock">,
  thresholds: { focusAt?: number; freezeAt?: number } = {},
): RunClock {
  return {
    startedAt: state.clock.startedAt,
    ...(state.clock.windowMinutes === undefined ? {} : { windowMinutes: state.clock.windowMinutes }),
    ...thresholds,
  };
}

/** A fix card for a failing sealed test: the only kind the queue starts in focus. */
export function isSealedFix(card: Card, failingCriteria: ReadonlySet<string>): boolean {
  return card.kind === "fix" && card.criteria.some((c) => failingCriteria.has(c));
}

/** May this card start in this phase? */
export function mayStart(card: Card, current: Phase, failingCriteria: ReadonlySet<string>): boolean {
  if (current === "freeze") return false;
  if (current === "focus") return isSealedFix(card, failingCriteria);
  return true;
}
