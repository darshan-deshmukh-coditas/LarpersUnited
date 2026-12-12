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
import type { FactoryConfig } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import { STATION_NAMES, type Card, type StationName } from "../core/schemas.js";
import type { RunContext, Station, StationResult } from "../core/station.js";
import { runOver, runSpend } from "./ceilings.js";
import { phase as clockPhase, runClock, type Phase } from "./clock.js";
import { CardQueue, type CardRunner } from "./queue.js";
import { CHANGE_LOOPS_FILE, ChangeIntake, MAX_CHANGE_LOOPS, type ChangePlanner } from "./changes.js";
import { ask } from "./questions.js";
import type { AcceptanceStation } from "../agents/reviewers/acceptance.js";
import { INTEGRATION_CHECK } from "../release/checks.js";
import type { RollbackResult } from "../release/rollback.js";
import { readCards as readCardMap } from "../status/trail.js";

/** M12 deploy and watch: a failure rolls back and hands back the fix cards it already queued. */
export interface ReleaseResult extends StationResult {
  rolledBack?: RollbackResult;
}

export interface ReleaseStation extends Station {
  run(ctx: RunContext): Promise<ReleaseResult>;
}

const readCards = (store: RunStore): Card[] => [...readCardMap(store.dir).values()];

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
  /** Tests the integration suite ran (M08); the merge gate requires it. */
  counts?: { baseline: number; now: number };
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
  mergeGate: Station;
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
  /** Plans a change request that arrives after the spec (orchestrator/changes.ts). Absent: such changes are rejected. */
  planChange?: ChangePlanner;
  /** Rounds back to build for change requests. Default `MAX_CHANGE_LOOPS`. */
  maxChangeLoops?: number;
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
    ctx.store.writeText(
      "logs/freeze.json",
      `${JSON.stringify({ frozen: true, at: now.toISOString(), why: over ?? "run clock" })}\n`,
    );
    ctx.events.append({
      runId: ctx.store.runId,
      station: state.station === "done" ? "watch" : state.station,
      type: "line.freeze",
      data: { why: over ?? "run clock" },
    });
  }
  return current;
}

export function buildStationList(cfg: FactoryConfig, deps: LineDeps): LineStation[] {
  const phaseOf = (ctx: RunContext): Phase => (deps.phase ?? ((c) => linePhase(c, cfg)))(ctx);
  const uiReviewer = cfg.reviewers.ui.enabled;
  const watchOn = cfg.release.watch.enabled;

  const setGate = (ctx: RunContext, name: string, ok: boolean, log?: string, tests?: number) =>
    ctx.store.updateState((s) => ({
      ...s,
      gates: {
        ...s.gates,
        [name]: {
          ok,
          at: ctx.clock.now().toISOString(),
          ...(log ? { log } : {}),
          ...(tests === undefined ? {} : { tests }),
        },
      },
    }));

  /** May the line loop back to build once more? Counts the round when it may. */
  const mayLoop = (ctx: RunContext, why: string): boolean => {
    if (phaseOf(ctx) === "freeze") return false;
    const loops = readJson<{ count: number; why: string[] }>(ctx.store, LOOPS_FILE, { count: 0, why: [] });
    if (loops.count >= cfg.run.maxFixLoops) return false;
    ctx.store.writeText(
      LOOPS_FILE,
      `${JSON.stringify({ count: loops.count + 1, why: [...loops.why, why] })}\n`,
    );
    ctx.events.append({
      runId: ctx.store.runId,
      station: "build",
      type: "line.loop",
      data: { round: loops.count + 1, why },
    });
    return true;
  };

  /** Queue fix cards not already in the run. */
  const queueCards = (ctx: RunContext, cards: readonly Card[]) => {
    const known = ctx.store.loadState().cards;
    for (const card of cards) {
      ctx.store.writeCard(card);
      if (!known[card.id]) {
        ctx.store.updateState((s) => ({
          ...s,
          cards: { ...s.cards, [card.id]: { status: "queued", attempts: 0 } },
        }));
      }
    }
  };

  /** No fix round left: cards M08/M11/M12 already queued will not be built. */
  const dropCards = (ctx: RunContext, cards: readonly Card[], why: string) =>
    ctx.store.updateState((s) => ({
      ...s,
      cards: {
        ...s.cards,
        ...Object.fromEntries(
          cards
            .filter((c) => s.cards[c.id]?.status === "queued")
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- filtered to existing cards above
            .map((c) => [c.id, { ...s.cards[c.id]!, status: "parked" as const, parkedReason: why }]),
        ),
      },
    }));

  const station = (
    name: StationName,
    steps: StepName[],
    run: (ctx: RunContext) => Promise<StationResult>,
  ): LineStation => ({
    name,
    steps,
    run,
  });

  /** M12 already rolled back and queued its fix cards; the line only decides whether to loop. */
  const fromRollback = (ctx: RunContext, result: ReleaseResult): StationResult | undefined => {
    if (!result.rolledBack) return undefined;
    const { restoredTag, cards } = result.rolledBack;
    if (!mayLoop(ctx, `rollback: ${result.note ?? restoredTag}`)) {
      dropCards(ctx, cards, "no fix rounds left");
      return { ok: true, note: `rolled back to ${restoredTag}; no more fix rounds` };
    }
    return {
      ok: true,
      next: "build",
      note: `rolled back to ${restoredTag}; ${String(cards.length)} fix card(s)`,
    };
  };

  // Change requests: one intake per run folder (the same list may serve a resumed run).
  const intakes = new Map<string, ChangeIntake>();
  const intakeFor = (ctx: RunContext): ChangeIntake => {
    let intake = intakes.get(ctx.store.dir);
    if (!intake) {
      intake = new ChangeIntake(ctx, {
        ...(deps.planChange ? { planner: deps.planChange } : {}),
        phase: () => phaseOf(ctx),
      });
      intakes.set(ctx.store.dir, intake);
    }
    return intake;
  };
  const maxChangeLoops = deps.maxChangeLoops ?? MAX_CHANGE_LOOPS;

  /** Plan pending change requests and send the line back to build, within its own round cap. */
  const takeChanges = async (ctx: RunContext): Promise<StationResult | undefined> => {
    const intake = intakeFor(ctx);
    if (!intake.busy()) return undefined;
    if (phaseOf(ctx) === "freeze") {
      await intake.drain().then((cards) => {
        dropChangeCards(ctx, cards);
      });
      intake.rejectPending("freeze: the run clock froze, no new cards start");
      return undefined;
    }
    const loops = readJson<{ count: number }>(ctx.store, CHANGE_LOOPS_FILE, { count: 0 });
    if (loops.count >= maxChangeLoops) {
      intake.rejectPending(`no change rounds left (${String(maxChangeLoops)} used)`);
      return undefined;
    }
    const cards = await intake.drain();
    if (cards.length === 0) return undefined;
    queueCards(ctx, cards);
    ctx.store.writeText(CHANGE_LOOPS_FILE, `${JSON.stringify({ count: loops.count + 1 })}\n`);
    ctx.events.append({
      runId: ctx.store.runId,
      station: "build",
      type: "line.loop",
      data: {
        round: loops.count + 1,
        why: `change requests: ${String(cards.length)} card(s)`,
        changes: true,
      },
    });
    return { ok: true, next: "build", note: `${String(cards.length)} change card(s) queued` };
  };

  /** Cards planned for a change that can no longer start (freeze). */
  const dropChangeCards = (ctx: RunContext, cards: readonly Card[]) => {
    if (cards.length === 0) return;
    queueCards(ctx, cards);
    dropCards(ctx, cards, "freeze: planned after the run clock froze");
  };

  /** A station after build: changes waiting before it run, or arriving while it ran, loop back to build. */
  const withChanges =
    (run: (ctx: RunContext) => Promise<StationResult>) =>
    async (ctx: RunContext): Promise<StationResult> => {
      const before = await takeChanges(ctx);
      if (before) return before;
      const result = await run(ctx);
      if (!result.ok || result.next !== undefined) return result;
      const after = await takeChanges(ctx);
      return after ? { ...after, note: `${result.note ?? "ok"}; ${after.note ?? ""}` } : result;
    };

  const list: LineStation[] = [
    station("understand", ["preflight"], (ctx) => deps.preflight.run(ctx)),
    station("specify", ["spec"], (ctx) => {
      // Changes that came in before the spec are part of the problem.
      intakeFor(ctx).absorb();
      return deps.spec.run(ctx);
    }),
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
          // Questions belong to the spec phase. A card that failed its whole ladder does not wait for a
          // person: it stays parked, the reason is logged, and the run carries on with the other cards.
          // FACTORY_ASK_ON_PARK=on brings the question back.
          if (!/^(1|on|true|yes)$/i.test(ctx.config.env["FACTORY_ASK_ON_PARK"] ?? "")) {
            ctx.events.append({
              runId: ctx.store.runId,
              station: "build",
              cardId: card.id,
              type: "card.parked.decided",
              data: { decision: "left parked; the run continues with the other cards", reason },
            });
            return;
          }
          ask(ctx, {
            case: "b",
            text: `Card ${card.id} parked after the whole ladder: ${reason}`,
            blocks: [card.id],
            station: "build",
          });
        },
        answerWaitMs: deps.queue?.answerWaitMs ?? cfg.queue.answerWaitMinutes * 60_000,
        intake: { poll: () => intakeFor(ctx).poll(), busy: () => intakeFor(ctx).busy() },
        ...(deps.queue?.pollMs === undefined ? {} : { pollMs: deps.queue.pollMs }),
      });
      for (const card of readCards(ctx.store)) queue.add(card);
      const result = await queue.runUntilEmpty();
      return {
        ok: true,
        note: `${String(result.committed.length)} committed, ${String(result.parked.length)} parked${result.froze ? " (frozen)" : ""}`,
      };
    }),
    station(
      "test",
      ["integration"],
      withChanges(async (ctx) => {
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
        const tests = result.counts?.now;
        if (failures.length === 0 && result.ok) {
          setGate(ctx, INTEGRATION_CHECK, true, undefined, tests);
          return { ok: true, note: result.note ?? "integration green" };
        }
        if (result.cards.length === 0 && !result.ok && result.next === undefined) {
          setGate(ctx, INTEGRATION_CHECK, false, result.note, tests);
          return { ok: false, note: result.note ?? "integration blocked" };
        }
        if (mayLoop(ctx, `integration: ${String(failures.length)} failure(s)`)) {
          queueCards(ctx, result.cards);
          return { ok: true, next: "build", note: result.note ?? "fix cards queued" };
        }
        // No more rounds: ship what is green. Sealed failures are criteria "not done".
        dropCards(ctx, result.cards, "no fix rounds left");
        setGate(ctx, INTEGRATION_CHECK, !regressionRed, result.note, tests);
        return regressionRed
          ? { ok: false, note: `regression still red after the last fix round: ${result.note ?? ""}` }
          : { ok: true, note: `shipping without ${sealedCriteria.join(", ") || "nothing"}` };
      }),
    ),
    station(
      "review",
      ["acceptance"],
      withChanges(async (ctx) => {
        const result = await deps.acceptance.run(ctx);
        // M11 returns `ok: false` with fix cards for gaps; `ok: false` with none means it was blocked.
        if (!result.ok && result.cards.length === 0)
          return { ok: false, note: result.note ?? "acceptance blocked" };
        if (result.cards.length > 0 && mayLoop(ctx, `acceptance: ${String(result.gaps.length)} gap(s)`)) {
          queueCards(ctx, result.cards);
          return {
            ok: true,
            next: "build",
            note: `${String(result.cards.length)} fix card(s) for acceptance gaps`,
          };
        }
        if (result.cards.length > 0) dropCards(ctx, result.cards, "no fix rounds left");
        setGate(ctx, "acceptance", true);
        return { ok: true, note: result.note ?? "acceptance done" };
      }),
    ),
    station(
      "deploy",
      ["merge-gate", "deploy"],
      withChanges(async (ctx) => {
        const gate = await deps.mergeGate.run(ctx);
        if (!gate.ok) return { ok: false, note: gate.note ?? "merge gate failed" };
        const deployed = await deps.deploy.run(ctx);
        return fromRollback(ctx, deployed) ?? deployed;
      }),
    ),
    station(
      "watch",
      [...(watchOn ? (["watch"] as const) : []), "report"],
      withChanges(async (ctx) => {
        if (watchOn && phaseOf(ctx) !== "freeze") {
          const watched = await deps.watch.run(ctx);
          const looped = fromRollback(ctx, watched);
          if (looped?.next !== undefined) return looped;
          if (!looped && !watched.ok) return watched;
        }
        await deps.report(ctx.store);
        return { ok: true, note: "RUN_REPORT.md written" };
      }),
    ),
  ];
  return list;
}

/** The flat §2 step order of a station list. */
export function stepsOf(stations: readonly LineStation[]): StepName[] {
  return stations.flatMap((s) => s.steps);
}
