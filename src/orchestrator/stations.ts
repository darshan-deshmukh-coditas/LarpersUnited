/**
 * The station list (M14.08, spec §2 flowchart and station table, §5 failure loops).
 *
 *   preflight → spec → sealed tests ∥ plan (+ plan checker) → build (queue + runCard + review)
 *   → integration → acceptance → merge gate → deploy → watch → report
 *
 * M01's state machine tracks progress by station name, and several steps share a [S4] word, so the
 * steps are grouped into one station per word: understand, specify, plan, build, test, review,
 * deploy, watch (watch also writes the report).
 *
 * Failure loops: integration failures, acceptance gaps and deploy or watch rollbacks become fix
 * cards (`fixer.fromFailures`) and the line jumps back to build, then runs build → integration →
 * acceptance again. No failed gate ever reaches a commit [S11]: commits only happen inside M03's
 * `land`, which refuses a red gate. After `run.maxFixLoops` rounds, or once the clock has frozen,
 * the line stops looping and ships what is green; unfinished criteria are "not done" in the report.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Fixer } from "../agents/fixer.js";
import { parseSpecMd } from "../agents/spec-doc.js";
import type { FactoryConfig } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import { STATION_NAMES, type Card, type StationName } from "../core/schemas.js";
import type { RunContext, Station, StationResult } from "../core/station.js";
import { runOver, runSpend } from "./ceilings.js";
import { phase as clockPhase, runClock, type Phase } from "./clock.js";
import { CardQueue, type CardRunner } from "./queue.js";
import { ask } from "./questions.js";
import type { AcceptanceStation } from "./stubs/m11-reviewers.js";
import type { ReleaseStation } from "./stubs/m12-release.js";
import { readCards } from "./stubs/m13-status.js";

/** One station per name, in pipeline order, each doing nothing and succeeding (M01 skeleton). */
export function noopStations(): Station[] {
  return STATION_NAMES.map((name) => ({
    name,
    run: () => Promise.resolve({ ok: true, note: "no-op (M01 skeleton)" }),
  }));
}

/** Steps in §2 order. */
export const STEP_ORDER = [
  "preflight",
  "spec",
  "sealed-tests",
  "plan",
  "plan-checker",
  "build",
  "ui-reviewer",
  "integration",
  "acceptance",
  "merge-gate",
  "deploy",
  "watch",
  "report",
] as const;
export type StepName = (typeof STEP_ORDER)[number];

/** A station of the line, with the §2 steps it runs. */
export interface LineStation extends Station {
  steps: StepName[];
}

/** Something that returns fix cards with its result (M08 integration, M11 acceptance). */
interface FixingResult extends StationResult {
  cards: Card[];
  failures?: { source?: string }[];
  pass?: boolean;
}

export interface LineDeps {
  preflight: Station;
  spec: Station;
  sealedTests: Station;
  /** M07 plan station; it runs the plan checker before it writes the cards. */
  plan: Station;
  runCard: CardRunner;
  integration: { run(ctx: RunContext): Promise<FixingResult> };
  acceptance: AcceptanceStation;
  mergeGate: ReleaseStation;
  deploy: ReleaseStation;
  watch: ReleaseStation;
  fixer: Pick<Fixer, "fromFailures">;
  report: (store: RunStore) => Promise<void>;
  /** Install the card reviewers (M11 `installReviewer`); `ui` is `reviewers.ui.enabled`. */
  installReviewers?: (options: { ui: boolean }) => void;
  /** Queue tuning (tests). */
  queue?: { pollMs?: number; answerWaitMs?: number };
  /** The line phase; default: run clock plus run ceilings from `state.json` and `cost.jsonl`. */
  phase?: (ctx: RunContext) => Phase;
}

export const LOOPS_FILE = "logs/loops.json";
export const FAILING_FILE = "logs/failing-criteria.json";

function readJson<T>(store: RunStore, rel: string, fallback: T): T {
  const file = path.join(store.dir, ...rel.split("/"));
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

/** Clock phase, forced to freeze when a run ceiling is over. A freeze never thaws. */
export function linePhase(ctx: RunContext, cfg: FactoryConfig): Phase {
  const frozen = readJson<{ frozen?: boolean }>(ctx.store, "logs/freeze.json", {});
  if (frozen.frozen) return "freeze";
  const state = ctx.store.loadState();
  const now = ctx.clock.now();
  let current = clockPhase(now, runClock(state, { focusAt: cfg.run.focusAt, freezeAt: cfg.run.freezeAt }));
  const over = runOver(runSpend(ctx.store, now), cfg.ceilings);
  if (over !== undefined) current = "freeze";
  if (current === "freeze") {
    ctx.store.writeText("logs/freeze.json", `${JSON.stringify({ frozen: true, at: now.toISOString(), why: over ?? "run clock" })}\n`);
    ctx.events.append({ runId: ctx.store.runId, station: state.station === "done" ? "watch" : state.station, type: "line.freeze", data: { why: over ?? "run clock" } });
  }
  return current;
}

export function buildStationList(cfg: FactoryConfig, deps: LineDeps): LineStation[] {
  const phaseOf = (ctx: RunContext): Phase => (deps.phase ?? ((c) => linePhase(c, cfg)))(ctx);
  const uiReviewer = cfg.reviewers.ui.enabled;
  const watchOn = cfg.release.watch.enabled;

  const setGate = (ctx: RunContext, name: string, ok: boolean, log?: string) =>
    ctx.store.updateState((s) => ({
      ...s,
      gates: { ...s.gates, [name]: { ok, at: ctx.clock.now().toISOString(), ...(log ? { log } : {}) } },
    }));

  /** May the line loop back to build once more? Counts the round when it may. */
  const mayLoop = (ctx: RunContext, why: string): boolean => {
    if (phaseOf(ctx) === "freeze") return false;
    const loops = readJson<{ count: number; why: string[] }>(ctx.store, LOOPS_FILE, { count: 0, why: [] });
    if (loops.count >= cfg.run.maxFixLoops) return false;
    ctx.store.writeText(LOOPS_FILE, `${JSON.stringify({ count: loops.count + 1, why: [...loops.why, why] })}\n`);
    ctx.events.append({ runId: ctx.store.runId, station: "build", type: "line.loop", data: { round: loops.count + 1, why } });
    return true;
  };

  /** Queue fix cards not already in the run. */
  const queueCards = (ctx: RunContext, cards: readonly Card[]) => {
    const known = ctx.store.loadState().cards;
    for (const card of cards) {
      ctx.store.writeCard(card);
      if (!known[card.id]) {
        ctx.store.updateState((s) => ({ ...s, cards: { ...s.cards, [card.id]: { status: "queued", attempts: 0 } } }));
      }
    }
  };

  const station = (name: StationName, steps: StepName[], run: (ctx: RunContext) => Promise<StationResult>): LineStation => ({
    name,
    steps,
    run,
  });

  const fromRollback = async (ctx: RunContext, result: Awaited<ReturnType<ReleaseStation["run"]>>): Promise<StationResult | undefined> => {
    if (!result.rolledBack) return undefined;
    const spec = parseSpecMd(readFileSync(path.join(ctx.store.dir, "SPEC.md"), "utf8"));
    if (!mayLoop(ctx, `rollback: ${result.rolledBack.reason}`)) {
      return { ok: true, note: `rolled back to ${result.rolledBack.restoredTag}; no more fix rounds` };
    }
    const cards = await deps.fixer.fromFailures(result.rolledBack.failures, spec);
    queueCards(ctx, cards);
    return { ok: true, next: "build", note: `rolled back to ${result.rolledBack.restoredTag}; ${String(cards.length)} fix card(s)` };
  };

  const list: LineStation[] = [
    station("understand", ["preflight"], (ctx) => deps.preflight.run(ctx)),
    station("specify", ["spec"], (ctx) => deps.spec.run(ctx)),
    station("plan", ["sealed-tests", "plan", "plan-checker"], async (ctx) => {
      const [sealed, plan] = await Promise.all([deps.sealedTests.run(ctx), deps.plan.run(ctx)]);
      if (!sealed.ok) return { ok: false, note: `sealed tests: ${sealed.note ?? "failed"}` };
      if (!plan.ok) return { ok: false, note: `plan: ${plan.note ?? "failed"}` };
      return { ok: true, note: `${sealed.note ?? "sealed"}; ${plan.note ?? "planned"}` };
    }),
    station("build", ["build", ...(uiReviewer ? (["ui-reviewer"] as const) : [])], async (ctx) => {
      deps.installReviewers?.({ ui: uiReviewer });
      const queue = new CardQueue({
        store: ctx.store,
        events: ctx.events,
        runCard: deps.runCard,
        parallel: cfg.queue.parallel,
        concurrency: cfg.queue.concurrency,
        phase: () => phaseOf(ctx),
        failingCriteria: () => new Set(readJson<string[]>(ctx.store, FAILING_FILE, [])),
        onParked: (card, reason) => {
          ask(ctx, { case: "b", text: `Card ${card.id} parked after the whole ladder: ${reason}`, blocks: [card.id], station: "build" });
        },
        answerWaitMs: deps.queue?.answerWaitMs ?? cfg.queue.answerWaitMinutes * 60_000,
        ...(deps.queue?.pollMs === undefined ? {} : { pollMs: deps.queue.pollMs }),
      });
      for (const card of readCards(ctx.store)) queue.add(card);
      const result = await queue.runUntilEmpty();
      return {
        ok: true,
        note: `${String(result.committed.length)} committed, ${String(result.parked.length)} parked${result.froze ? " (frozen)" : ""}`,
      };
    }),
    station("test", ["integration"], async (ctx) => {
      const result = await deps.integration.run(ctx);
      const failures = result.failures ?? [];
      const regressionRed = failures.some((f) => f.source === "regression");
      const sealedCriteria = [
        ...new Set(
          failures
            .filter((f) => f.source === "sealed")
            .flatMap((f) => (f as { criteria?: string[] }).criteria ?? []),
        ),
      ];
      ctx.store.writeText(FAILING_FILE, `${JSON.stringify(sealedCriteria)}\n`);
      if (failures.length === 0 && result.ok) {
        setGate(ctx, "integration", true);
        return { ok: true, note: result.note ?? "integration green" };
      }
      if (result.cards.length === 0 && !result.ok && result.next === undefined) {
        setGate(ctx, "integration", false, result.note);
        return { ok: false, note: result.note ?? "integration blocked" };
      }
      if (mayLoop(ctx, `integration: ${String(failures.length)} failure(s)`)) {
        queueCards(ctx, result.cards);
        return { ok: true, next: "build", note: result.note ?? "fix cards queued" };
      }
      // No more rounds: ship what is green. Sealed failures are criteria "not done".
      setGate(ctx, "integration", !regressionRed, result.note);
      return regressionRed
        ? { ok: false, note: `regression still red after the last fix round: ${result.note ?? ""}` }
        : { ok: true, note: `shipping without ${sealedCriteria.join(", ") || "nothing"}` };
    }),
    station("review", ["acceptance"], async (ctx) => {
      const result = await deps.acceptance.run(ctx);
      if (!result.ok) return { ok: false, note: result.note ?? "acceptance blocked" };
      if (result.cards.length > 0 && mayLoop(ctx, `acceptance: ${String(result.gaps.length)} gap(s)`)) {
        queueCards(ctx, result.cards);
        return { ok: true, next: "build", note: `${String(result.cards.length)} fix card(s) for acceptance gaps` };
      }
      setGate(ctx, "acceptance", true);
      return { ok: true, note: result.note ?? "acceptance done" };
    }),
    station("deploy", ["merge-gate", "deploy"], async (ctx) => {
      const gate = await deps.mergeGate.run(ctx);
      if (!gate.ok) return { ok: false, note: gate.note ?? "merge gate failed" };
      const deployed = await deps.deploy.run(ctx);
      if (!deployed.ok) return deployed;
      return (await fromRollback(ctx, deployed)) ?? deployed;
    }),
    station("watch", [...(watchOn ? (["watch"] as const) : []), "report"], async (ctx) => {
      if (watchOn && phaseOf(ctx) !== "freeze") {
        const watched = await deps.watch.run(ctx);
        const looped = await fromRollback(ctx, watched);
        if (looped?.next !== undefined) return looped;
      }
      await deps.report(ctx.store);
      return { ok: true, note: "RUN_REPORT.md written" };
    }),
  ];
  return list;
}

/** The flat §2 step order of a station list. */
export function stepsOf(stations: readonly LineStation[]): StepName[] {
  return stations.flatMap((s) => s.steps);
}
