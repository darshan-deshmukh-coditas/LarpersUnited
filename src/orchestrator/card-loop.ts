/**
 * `runCard` (M03, spec §2 station 4 and §5): take one card and either land it on the run branch
 * with every gate green and the review approved, or park it. Nothing in between.
 *
 * Each attempt is a fresh OpenCode session in the card's own worktree. The gates judge the real
 * diff. On a failure the loop writes the 5-line note, resets the worktree and takes the next
 * rung of the ladder (`ladder.ts`). `land()` is the only place that commits to the run branch,
 * and it refuses unless every gate result is ok and the review approved ([S11]: failed work goes
 * back, never forward).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { config } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import type { Card, CardState } from "../core/schemas.js";
import type { SunsetMode } from "../core/services.js";
import { withSiblingTests } from "../gates/paths.js";
import { gates, runGates, type Gate, type GateRun, type NamedGateResult } from "../gates/index.js";
import type { Baseline } from "../gates/baseline-schema.js";
import { recordGateRun } from "../release/checks.js";
import type { ModelEntry } from "../router/models.js";
import type { Router } from "../router/router.js";
import type { RouterLog } from "../router/usage.js";
import type { EventLog } from "../status/events.js";
import { runCoderStep, type CoderStepOptions, type CoderStepResult } from "./coder-step.js";
import { writeFailureNote } from "./failure-note.js";
import {
  advanceBranch,
  commitAll,
  snapshotPush,
  createWorktree,
  diff as gitDiff,
  headOf,
  rebaseOnto,
  removeWorktree,
  reset,
  runBranch,
  type Diff,
  type Worktree,
} from "./git.js";
import { hooks, type ReviewResult } from "./hooks.js";
import {
  afterReplan,
  newLadderState,
  nextRung,
  recordAttempt,
  type LadderDecision,
  type LadderDeps,
  type LadderLimits,
  type LadderSignal,
} from "./ladder.js";
import { detectStuck, hashContent, STALL_MS, type AttemptRecord } from "./stuck.js";

export interface CardLoopContext {
  store: RunStore;
  events: EventLog;
  usage: RouterLog;
  router: Router;
  baseline: Baseline;
  /** Worktrees go under `<root>/<runId>/<cardId>`. Default `<factory>/var/worktrees`. */
  worktreesRoot?: string;
  opencode?: CoderStepOptions["opencode"];
  /** Upper bound for one coder session. Default: the stall limit (4 minutes), so a silent session dies early. */
  sessionTimeoutMs?: number;
  /** Which optional services are on; decides which registered gates run. Default sunset on. */
  sunset?: SunsetMode;
  /** Override the gate list (tests). Default: the registry's active gates. */
  gates?: readonly Gate[];
  /** Override `config().factory.card`. */
  limits?: LadderLimits;
  /** Injectable clock for the ceilings and the stall detector. */
  now?: () => number;
  stallMs?: number;
}

export type CardOutcome =
  | { status: "committed"; commit: string; attempts: number }
  | {
      status: "parked";
      reason: string;
      attempts: number;
      /** Cards the replanner proposed instead. */ split?: Card[];
    };

export type LandResult =
  | {
      ok: true;
      commit: string;
      /** Gate results of the re-gate, when the card was rebased. */ regate?: GateRun;
    }
  | { ok: false; gate: string; log: string; regate?: GateRun };

export class LandRefused extends Error {}

export interface LandInput {
  store: RunStore;
  card: Card;
  worktree: Worktree;
  gates: GateRun;
  review: ReviewResult;
  /** What `runGates` needs to run again after a rebase. */
  baseline: Baseline;
  gateList: readonly Gate[];
}

/** One landing at a time per run (M03.10): the run branch only moves inside this lock. */
const landLocks = new Map<string, Promise<unknown>>();

async function withLandLock<T>(runKey: string, task: () => Promise<T>): Promise<T> {
  const previous = landLocks.get(runKey) ?? Promise.resolve();
  const next = previous.then(task, task);
  const tail = next.catch(() => undefined);
  landLocks.set(runKey, tail);
  try {
    return await next;
  } finally {
    if (landLocks.get(runKey) === tail) landLocks.delete(runKey);
  }
}

/**
 * The only commit to the run branch. Throws `LandRefused` unless every gate result is ok and the
 * review approved, so there is no path from a failed gate to a commit.
 *
 * Runs behind a run-wide lock. If the run branch moved past the card's `startCommit`, the card
 * commit is rebased onto the new head and every gate runs again on the rebased worktree before the
 * branch is fast-forwarded. A conflict or a red re-gate comes back as `{ ok: false }`: the caller
 * counts it as a failed attempt.
 */
export async function land(input: LandInput): Promise<LandResult> {
  const { gates: gated, review, worktree, card, store } = input;
  if (!gated.ok || gated.results.length === 0 || gated.results.some((result) => !result.ok)) {
    throw new LandRefused(`land(${card.id}) refused: a gate did not pass`);
  }
  if (!review.approved) throw new LandRefused(`land(${card.id}) refused: the review did not approve`);

  return withLandLock(`${store.target}\0${store.runId}`, async (): Promise<LandResult> => {
    const branch = runBranch(store.runId);
    let commit = await commitAll(worktree.dir, `${card.id}: ${card.title}`);
    let base = worktree.startCommit;
    let regate: GateRun | undefined;

    const head = await headOf(store.target, `refs/heads/${branch}`);
    if (head !== base) {
      try {
        commit = await rebaseOnto(worktree.dir, head, base);
      } catch (error) {
        return {
          ok: false,
          gate: "rebase",
          log: `rebase: ${card.id} conflicts with the run branch: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
      base = head;
      const rebased: Worktree = { ...worktree, startCommit: head };
      regate = await runGates(
        {
          worktree: rebased,
          card,
          baseline: input.baseline,
          diff: await gitDiff(worktree.dir, head),
          logsDir: store.logsDir,
        },
        input.gateList,
      );
      if (!regate.ok || regate.results.some((result) => !result.ok)) {
        const bad = regate.failed;
        return {
          ok: false,
          gate: bad?.gate ?? "regate",
          log: `re-gate after rebase failed at ${bad?.gate ?? "?"}\n${bad?.log ?? ""}`,
          regate,
        };
      }
    }

    try {
      await advanceBranch(store.target, branch, commit, base);
    } catch (error) {
      return {
        ok: false,
        gate: "land",
        log: `land: the run branch moved while ${card.id} was landing: ${error instanceof Error ? error.message : String(error)}`,
        ...(regate ? { regate } : {}),
      };
    }
    return { ok: true, commit, ...(regate ? { regate } : {}) };
  });
}

interface Failure {
  gate: string;
  log: string;
  files: string[];
  tried: string;
  failedTests: string[];
  noDiffAfterDone: boolean;
  timedOut: boolean;
  noFit: boolean;
}

export async function runCard(ctx: CardLoopContext, original: Card): Promise<CardOutcome> {
  const { store, events } = ctx;
  const now = ctx.now ?? Date.now;
  const stallMs = ctx.stallMs ?? STALL_MS;
  const limits = ctx.limits ?? config().factory.card;
  const gateList = ctx.gates ?? gates.active({ sunset: ctx.sunset ?? "on" });
  const router = ctx.router;
  const ladderDeps: LadderDeps = {
    pick: (pool, options) => router.pick(pool, options),
    family: (ref) => router.family(ref),
    canUse: (model) =>
      router.isHealthy(model.ref) && router.hasKey(model.ref) && router.budgets.canSpend(model.provider),
    limits,
    now,
  };

  // A card that lists a source file may also change that file's test: the tests-required gate asks for one.
  let card = withSiblingTests(original);
  let model: ModelEntry | undefined;
  const state = newLadderState(now());
  const history: AttemptRecord[] = [];
  /** The last failed attempt, so a parked card's question says what actually broke. */
  let lastFailure:
    { attempt: number; model: string; gate: string; log: string; failedTests: readonly string[] } | undefined;
  const notes: string[] = [];
  let attemptNo = 0;
  let worktree: Worktree | undefined;

  const emit = (type: string, data: Record<string, unknown> = {}): void => {
    events.append({
      runId: store.runId,
      station: "build",
      cardId: card.id,
      type: `card.${type}`,
      data: { model: model?.ref ?? null, ...data },
    });
  };
  const emitGate = (result: NamedGateResult, regate = false): void => {
    const counts = result.data as { passing?: number; total?: number } | undefined;
    emit(result.ok ? "gate.pass" : "gate.fail", {
      gate: result.gate,
      ms: result.ms,
      headline: result.log.split(/\r?\n/)[0] ?? "",
      ...(regate ? { regate: true } : {}),
      ...(counts?.passing === undefined ? {} : { passing: counts.passing }),
      ...(counts?.total === undefined ? {} : { total: counts.total }),
    });
  };
  const setCard = (patch: Partial<CardState>): void => {
    store.updateState((run) => ({
      ...run,
      cards: {
        ...run.cards,
        [card.id]: { status: "building", attempts: 0, ...run.cards[card.id], ...patch },
      },
    }));
  };
  const park = async (rawReason: string, split?: Card[]): Promise<CardOutcome> => {
    const reason = lastFailure ? `${rawReason}. ${describeFailure(lastFailure, history.length)}` : rawReason;
    setCard({ status: "parked", parkedReason: reason, attempts: state.attempts });
    emit("parked", { reason, rung: 5, attempts: state.attempts });
    if (worktree) await removeWorktree(worktree);
    return { status: "parked", reason, attempts: state.attempts, ...(split ? { split } : {}) };
  };

  try {
    try {
      worktree = await createWorktree({
        target: store.target,
        runId: store.runId,
        cardId: card.id,
        ...(ctx.worktreesRoot === undefined ? {} : { root: ctx.worktreesRoot }),
      });
    } catch (error) {
      return await park(
        `could not create the worktree: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const tree = worktree;
    setCard({ status: "building", attempts: 0, startCommit: tree.startCommit });

    let decision: LadderDecision = nextRung(state, { kind: "start" }, ladderDeps);
    if (decision.action === "attempt") model = decision.model;
    emit("start", { title: card.title, startCommit: tree.startCommit });

    for (;;) {
      if (decision.action === "park") return await park(decision.reason);

      if (decision.action === "replan") {
        emit("rung", { rung: 4, action: "replan", reason: decision.reason });
        const result = await hooks.replan(card, notes);
        if (result.action === "widen") card = result.card;
        decision = afterReplan(state, result, ladderDeps);
        if (decision.action === "park" && result.action === "split")
          return await park(decision.reason, result.cards);
        if (decision.action === "attempt") model = decision.model;
        continue;
      }

      // ---- one attempt ----
      model = decision.model;
      attemptNo += 1;
      emit("rung", {
        rung: decision.rung,
        withNotes: decision.withNotes,
        ...(decision.skipped ? { skipped: decision.skipped } : {}),
      });
      emit("attempt", { attempt: attemptNo, rung: decision.rung });
      setCard({ model: model.ref, attempts: state.attempts });

      const remainingMs = limits.maxMinutes * 60_000 - (now() - state.startedAt);
      const sessionTimeoutMs = Math.max(
        1000,
        Math.min(ctx.sessionTimeoutMs ?? stallMs, stallMs, remainingMs),
      );
      const step = await runCoderStep(
        { card, worktree: tree, model, attempt: attemptNo, notes: decision.withNotes ? notes : [] },
        {
          router,
          usage: ctx.usage,
          sessionTimeoutMs,
          ...(ctx.opencode === undefined ? {} : { opencode: ctx.opencode }),
        },
      );
      // Stall input is read now, before this attempt's own events make the card look busy.
      const stallInput = { lastEventAt: lastEventAt(events, card.id), now, stallMs };
      const noFit = !step.ok && step.reason === "no-fit";
      if (!noFit) recordAttempt(state, decision, step.tokens);
      setCard({ attempts: state.attempts });

      let failure: Failure | undefined;
      let landed: string | undefined;
      let landedGates: GateRun | undefined;
      let landTried = false;

      // A session that ended early (timeout, or OpenCode exiting non-zero on a 502/503 from the slow
      // shared server) may already have written the card. Trust the diff: the gates judge that code
      // instead of throwing it away unseen.
      // Commit and push whatever this session wrote, pass or fail, to factory/<runId>-<cardId> on GitHub
      // (FACTORY_WIP_PUSH=off turns it off). The card's own commit still lands on the run branch when it passes.
      if (!/^(0|off|false|no)$/i.test(process.env["FACTORY_WIP_PUSH"] ?? "")) {
        const wip = await snapshotPush(
          tree.dir,
          tree.startCommit,
          `factory/${store.runId}-${card.id}`,
          `${card.id} attempt ${String(attemptNo)}: ${card.title} (${model.ref}, ${step.ok ? "done" : step.reason})`,
        );
        if (wip) emit("wip_pushed", { attempt: attemptNo, commit: wip, branch: `factory/${store.runId}-${card.id}` });
      }
      const interrupted =
        !step.ok && (step.reason === "timeout" || step.reason === "coder-exit" || step.reason === "envelope-invalid");
      let work: { diff: Diff; why: string } | undefined;
      if (step.ok) {
        work = { diff: step.diff, why: step.envelope.why };
      } else if (interrupted) {
        const partial = await gitDiff(tree.dir, tree.startCommit).catch(() => undefined);
        if (partial && partial.files.length > 0) {
          work = { diff: partial, why: `the session ended early (${step.detail}); gating the code it wrote` };
          emit("interrupted", { attempt: attemptNo, reason: step.reason, files: partial.files.length });
        }
      }

      if (!work) {
        if (step.ok) throw new Error("runCard: a finished attempt has no diff");
        failure = coderFailure(step);
      } else {
        const gated = await runGates(
          { worktree: tree, card, baseline: ctx.baseline, diff: work.diff, logsDir: store.logsDir },
          gateList,
        );
        for (const result of gated.results) emitGate(result);
        if (!gated.ok && gated.failed) {
          const bad = gated.failed;
          failure = {
            gate: bad.gate,
            log: bad.log,
            files: work.diff.files.map((file) => file.path),
            tried: work.why,
            failedTests: stringList(bad.data?.failedTests),
            noDiffAfterDone: false,
            timedOut: false,
            noFit: false,
          };
        } else {
          failure = await checkTreeUnchanged(tree, work.diff, work.why);
          if (!failure) {
            setCard({ status: "review" });
            const review = await hooks.review(card, work.diff, { worktree: tree, model, attempt: attemptNo });
            if (!review.approved) {
              failure = {
                gate: "review",
                log: ["review: changes requested", ...review.findings].join("\n"),
                files: work.diff.files.map((file) => file.path),
                tried: work.why,
                failedTests: [],
                noDiffAfterDone: false,
                timedOut: false,
                noFit: false,
              };
              emit("gate.fail", { gate: "review", headline: "review: changes requested" });
            } else {
              landTried = true;
              const result = await land({
                store,
                card,
                worktree: tree,
                gates: gated,
                review,
                baseline: ctx.baseline,
                gateList,
              });
              for (const regated of result.regate?.results ?? []) emitGate(regated, true);
              if (result.ok) {
                landed = result.commit;
                landedGates = result.regate ?? gated;
              } else {
                failure = {
                  gate: result.gate,
                  log: result.log,
                  files: work.diff.files.map((file) => file.path),
                  tried: work.why,
                  failedTests: [],
                  noDiffAfterDone: false,
                  timedOut: false,
                  noFit: false,
                };
                if (!result.regate) {
                  emit("gate.fail", { gate: result.gate, headline: result.log.split(/\r?\n/)[0] ?? "" });
                }
              }
            }
          }
        }
      }

      if (landed !== undefined) {
        // The gates that let this card land (the re-gate after a rebase, when there was one) count run-wide.
        if (landedGates) recordGateRun(store, landedGates);
        setCard({ status: "committed", attempts: state.attempts, model: model.ref });
        emit("committed", { commit: landed, attempts: state.attempts, rung: decision.rung });
        await removeWorktree(tree);
        worktree = undefined;
        return { status: "committed", commit: landed, attempts: state.attempts };
      }
      if (!failure) throw new Error("runCard: attempt neither landed nor failed");

      // ---- failed attempt: note, reset, next rung ----
      if (!work) emit("gate.fail", { gate: failure.gate, headline: failure.log.split(/\r?\n/)[0] ?? "" });
      const note = writeFailureNote(store, card.id, {
        attempt: attemptNo,
        model: model.ref,
        gate: failure.gate,
        log: failure.log,
        files: failure.files,
        tried: failure.tried,
      });
      notes.push(note.text);
      lastFailure = {
        attempt: attemptNo,
        model: model.ref,
        gate: failure.gate,
        log: failure.log,
        failedTests: failure.failedTests,
      };
      emit("note", { attempt: attemptNo, gate: failure.gate, file: note.file });

      history.push({
        attempt: attemptNo,
        model: model.ref,
        gate: failure.gate,
        failedTests: failure.failedTests,
        fileHashes: await hashFiles(tree, work?.diff ?? step.diff ?? undefined),
        noDiffAfterDone: failure.noDiffAfterDone,
        timedOut: failure.timedOut,
      });
      // An attempt cut short (timeout, or OpenCode exiting non-zero) that already wrote code keeps it: the
      // slow event model (~6 tokens/s) cannot write a whole card in one session, so the next attempt
      // continues from these files instead of starting over. Any other failure (and a failed landing)
      // starts again from the run branch as it is now.
      let keep = false;
      if (interrupted && !landTried) {
        try {
          keep = (await gitDiff(tree.dir, tree.startCommit)).files.length > 0;
        } catch {
          keep = false;
        }
      }
      if (keep) {
        emit("kept", { attempt: attemptNo, reason: "cut short with code written; the next attempt continues it" });
      } else {
        // The next attempt starts from the run branch as it is now, not as it was when this card began.
        tree.startCommit = await headOf(store.target, `refs/heads/${runBranch(store.runId)}`);
        setCard({ startCommit: tree.startCommit });
        await reset(tree);
      }

      let signal: LadderSignal = { kind: "failure" };
      if (failure.noFit) signal = { kind: "no-fit" };
      else {
        const stuck = detectStuck(history, stallInput);
        if (stuck) {
          signal = { kind: "stuck", signal: stuck.signal };
          emit("stuck", { signal: stuck.signal, detail: stuck.detail });
        }
      }
      decision = nextRung(state, signal, ladderDeps);
    }
  } finally {
    if (worktree) await removeWorktree(worktree).catch(() => undefined);
  }
}

/** One readable paragraph about a card's last failed attempt (for the parked question). */
export function describeFailure(
  last: { attempt: number; model: string; gate: string; log: string; failedTests: readonly string[] },
  attempts: number,
): string {
  const log = last.log.replace(/\s+/g, " ").trim();
  const clipped = log.length > 600 ? `${log.slice(0, 600)}…` : log;
  const tests = last.failedTests.length
    ? ` Failing tests: ${last.failedTests.slice(0, 5).join("; ")}${last.failedTests.length > 5 ? ` (+${String(last.failedTests.length - 5)} more)` : ""}.`
    : "";
  return `${String(attempts)} attempt(s) failed; the last one (attempt ${String(last.attempt)}, ${last.model}) failed at "${last.gate}".${tests} Error: ${clipped}`;
}

function coderFailure(step: Extract<CoderStepResult, { ok: false }>): Failure {
  return {
    gate: step.reason,
    log: `${step.reason}: ${step.detail}`,
    files: step.diff?.files.map((file) => file.path) ?? [],
    tried: step.envelope?.why ?? "",
    failedTests: [],
    noDiffAfterDone: step.reason === "no-diff-after-done",
    timedOut: step.reason === "timeout",
    noFit: step.reason === "no-fit",
  };
}

function lastEventAt(events: EventLog, cardId: string): number | undefined {
  const last = events.lastFor(cardId);
  return last === undefined ? undefined : Date.parse(last.ts);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Content hash of every file the attempt left behind, for the A -> B -> A detector. */
async function hashFiles(worktree: Worktree, changes: Diff | undefined): Promise<Record<string, string>> {
  const current = changes ?? (await gitDiff(worktree.dir, worktree.startCommit));
  const hashes: Record<string, string> = {};
  for (const file of current.files) {
    if (file.status === "D") continue;
    try {
      hashes[file.path] = hashContent(readFileSync(path.join(worktree.dir, ...file.path.split("/"))));
    } catch {
      // unreadable: leave it out
    }
  }
  return hashes;
}

/** The checks must not leave files behind that the gates never saw (§1 idea 5). */
async function checkTreeUnchanged(
  worktree: Worktree,
  gated: Diff,
  tried: string,
): Promise<Failure | undefined> {
  const after = await gitDiff(worktree.dir, worktree.startCommit);
  const before = new Set(gated.files.map((file) => file.path));
  const extra = after.files.map((file) => file.path).filter((file) => !before.has(file));
  if (extra.length === 0) return undefined;
  return {
    gate: "tree-changed-by-checks",
    log: `tree-changed-by-checks: running the checks created files the gates did not see: ${extra.join(", ")}`,
    files: extra,
    tried,
    failedTests: [],
    noDiffAfterDone: false,
    timedOut: false,
    noFit: false,
  };
}
