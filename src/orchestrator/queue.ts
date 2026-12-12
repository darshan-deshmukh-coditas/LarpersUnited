/**
 * The card queue (M14.05, M14.06; spec §8 "a plain state machine plus a queue per pool", §1 idea 8).
 *
 * - A card is ready when every card in its `dependsOn` is committed. Ready cards start by priority
 *   (a higher number first: thin slices before depth, fix cards first).
 * - One limiter per model pool. With `queue.parallel` off (cut-4) one card runs at a time in the
 *   whole run; with it on, up to `queue.concurrency` per pool, and only cards whose `allowedFiles`
 *   are disjoint run together.
 * - Merges are serialised by a mutex handed to the runner (M03's `land` also holds its own lock).
 * - Paused cards (an open question) wait; every other card keeps going. When only paused cards are
 *   left, the queue polls `state.json` for the answer.
 * - The run clock: in focus only fix cards for failing sealed tests start; at freeze the queued and
 *   paused cards are cancelled (parked), running cards finish, and the queue returns.
 *
 * Plan deviation: the plan names `p-queue`; a 20-line limiter per pool does the same without a new
 * dependency.
 */
import picomatch from "picomatch";
import type { RunStore } from "../core/run-store.js";
import type { Card, CardState } from "../core/schemas.js";
import type { EventLog } from "../status/events.js";
import type { CardOutcome } from "./card-loop.js";
import { mayStart, type Phase } from "./clock.js";
import { CODER_POOL } from "./ladder.js";

export interface RunnerIo {
  /** Run `fn` while holding the run's merge lock: only one card lands at a time. */
  mergeLock<T>(fn: () => Promise<T>): Promise<T>;
}

/** Builds one card to an end: committed or parked. M14's default wraps M03 `runCard`. */
export type CardRunner = (card: Card, io: RunnerIo) => Promise<CardOutcome>;

export interface QueueOptions {
  store: RunStore;
  events: Pick<EventLog, "append">;
  runCard: CardRunner;
  /** `queue.parallel` (cut-4). Off: one card at a time. */
  parallel?: boolean;
  /** Cards at once per pool when parallel. Default 2. */
  concurrency?: number;
  /** The model pool a card builds in. Default `code-S`. */
  poolOf?: (card: Card) => string;
  /** The run-clock phase now (clock plus run ceilings). Default always normal. */
  phase?: () => Phase;
  /** Criteria whose sealed tests fail; in focus only fix cards for these start. */
  failingCriteria?: () => ReadonlySet<string>;
  /** Called when a card parks on its own (ladder exhausted), e.g. to ask a case (b) question. */
  onParked?: (card: Card, reason: string) => void;
  /** How often to look for answers and phase changes while waiting. Default 1000 ms. */
  pollMs?: number;
  /** How long to wait when only paused cards are left; then they park. Default 60 minutes. */
  answerWaitMs?: number;
  now?: () => number;
  /**
   * Cards that arrive while the queue runs (change requests, orchestrator/changes.ts). `poll` is called on
   * every loop pass and its cards are added; while `busy` is true the queue does not end even with nothing
   * to build. Not polled after a freeze.
   */
  intake?: { poll(): Promise<Card[]> | Card[]; busy(): boolean };
}

export interface QueueResult {
  committed: string[];
  parked: { id: string; reason: string }[];
  /** Cards that never started (freeze, or focus left them out). */
  notStarted: string[];
  froze: boolean;
}

const GLOB_CHARS = /[*?[\]{}()!+@]/;

function staticPrefix(glob: string): string {
  const parts = glob.split("/");
  const fixed: string[] = [];
  for (const part of parts) {
    if (GLOB_CHARS.test(part)) break;
    fixed.push(part);
  }
  return fixed.join("/");
}

/** Could two `allowedFiles` patterns name the same file? Conservative for glob against glob. */
export function patternsOverlap(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "");
  const x = norm(a);
  const y = norm(b);
  if (x === y) return true;
  const xGlob = GLOB_CHARS.test(x);
  const yGlob = GLOB_CHARS.test(y);
  if (!xGlob && !yGlob) return false;
  if (!xGlob) return picomatch(y, { dot: true })(x);
  if (!yGlob) return picomatch(x, { dot: true })(y);
  // Two globs: they can only meet under a shared fixed folder. A test file against each glob of
  // the other's fixed prefix settles the common cases (`src/a/**` vs `src/b/**`).
  const px = staticPrefix(x);
  const py = staticPrefix(y);
  const under = (p: string, prefix: string) => prefix === "" || p === prefix || p.startsWith(`${prefix}/`);
  return under(px, py) || under(py, px);
}

/**
 * Shared-files mode (default on; FACTORY_SHARED_FILES=off turns it off): cards that touch the same file
 * still build at the same time. Their edits meet when they land: the rebase merges them (a union merge for
 * source files) and every gate runs again on the result, so a bad merge is caught and the card retries.
 */
export function sharedFilesOn(): boolean {
  return !/^(0|off|false|no)$/i.test(process.env["FACTORY_SHARED_FILES"] ?? "");
}

/** Two cards may build at the same time only when no file can be touched by both (or shared-files mode). */
export function canRunTogether(a: Pick<Card, "allowedFiles">, b: Pick<Card, "allowedFiles">): boolean {
  if (sharedFilesOn()) return true;
  return a.allowedFiles.every((x) => b.allowedFiles.every((y) => !patternsOverlap(x, y)));
}

/** A promise mutex. */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export class CardQueue {
  private readonly cards = new Map<string, Card>();
  private readonly order: string[] = [];
  private readonly mutex = new Mutex();
  private readonly opts: QueueOptions;

  constructor(options: QueueOptions) {
    this.opts = options;
  }

  /** Add a card: written to `cards/<id>.json` and queued in `state.json` unless it already has a state. */
  add(card: Card): void {
    if (!this.cards.has(card.id)) this.order.push(card.id);
    this.cards.set(card.id, card);
    this.opts.store.writeCard(card);
    this.opts.store.updateState((state) =>
      state.cards[card.id]
        ? state
        : { ...state, cards: { ...state.cards, [card.id]: { status: "queued", attempts: 0 } } },
    );
  }

  /** Every card this queue knows. */
  all(): Card[] {
    return this.order.map((id) => this.cards.get(id) as Card);
  }

  private states(): Record<string, CardState> {
    return this.opts.store.loadState().cards;
  }

  /** Queued cards whose dependencies are all committed, highest priority first. */
  ready(): Card[] {
    const states = this.states();
    const committed = (id: string) => states[id]?.status === "committed";
    return this.all()
      .filter((card) => (states[card.id]?.status ?? "queued") === "queued")
      .filter((card) => card.dependsOn.every(committed))
      .map((card, index) => ({ card, index }))
      .sort((a, b) => b.card.priority - a.card.priority || a.index - b.index)
      .map(({ card }) => card);
  }

  private setStatus(id: string, patch: Partial<CardState>): void {
    this.opts.store.updateState((state) => ({
      ...state,
      cards: { ...state.cards, [id]: { status: "queued", attempts: 0, ...state.cards[id], ...patch } },
    }));
  }

  private emit(type: string, cardId: string | undefined, data: unknown): void {
    this.opts.events.append({
      runId: this.opts.store.runId,
      station: "build",
      ...(cardId === undefined ? {} : { cardId }),
      type,
      data,
    });
  }

  /** Build until nothing is left to start or running. */
  async runUntilEmpty(): Promise<QueueResult> {
    const o = this.opts;
    const parallel = o.parallel ?? false;
    const perPool = parallel ? Math.max(1, o.concurrency ?? 2) : 1;
    const poolOf = o.poolOf ?? (() => CODER_POOL);
    const phaseNow = o.phase ?? (() => "normal");
    const failing = o.failingCriteria ?? (() => new Set<string>());
    const pollMs = o.pollMs ?? 1000;
    const answerWaitMs = o.answerWaitMs ?? 60 * 60_000;
    const now = o.now ?? Date.now;

    const running = new Map<string, { card: Card; pool: string; done: Promise<void> }>();
    const result: QueueResult = { committed: [], parked: [], notStarted: [], froze: false };
    let waitingSince: number | undefined;
    let failure: unknown;

    const park = (id: string, reason: string) => {
      this.setStatus(id, { status: "parked", parkedReason: reason });
      result.parked.push({ id, reason });
      this.emit("card.parked", id, { reason });
    };

    const start = (card: Card, pool: string) => {
      this.setStatus(card.id, { status: "building" });
      this.emit("queue.start", card.id, { pool, parallel: running.size });
      const done = o
        .runCard(card, { mergeLock: (fn) => this.mutex.run(fn) })
        .then((outcome) => {
          if (outcome.status === "committed") {
            this.setStatus(card.id, { status: "committed", attempts: outcome.attempts });
            result.committed.push(card.id);
          } else {
            park(card.id, outcome.reason);
            // A replan split replaces the card: cards that waited on it wait on the last part.
            const last = outcome.split?.at(-1);
            if (last) {
              for (const other of this.all()) {
                if (!other.dependsOn.includes(card.id)) continue;
                const repointed = {
                  ...other,
                  dependsOn: other.dependsOn.map((d) => (d === card.id ? last.id : d)),
                };
                this.cards.set(other.id, repointed);
                o.store.writeCard(repointed);
              }
            }
            for (const extra of outcome.split ?? []) this.add(extra);
            if (!outcome.split) o.onParked?.(card, outcome.reason);
          }
        })
        .catch((error: unknown) => {
          failure ??= error;
        })
        .finally(() => running.delete(card.id));
      running.set(card.id, { card, pool, done });
    };

    for (;;) {
      if (failure !== undefined) {
        await Promise.allSettled([...running.values()].map((r) => r.done));
        throw failure instanceof Error ? failure : new Error("queue task failed", { cause: failure });
      }
      const current = phaseNow();
      if (o.intake && current !== "freeze" && !result.froze) {
        for (const card of await o.intake.poll()) {
          if (this.cards.has(card.id)) continue;
          this.add(card);
          this.emit("queue.added", card.id, { from: "intake" });
        }
      }
      if (current === "freeze" && !result.froze) {
        result.froze = true;
        this.emit("queue.freeze", undefined, { running: [...running.keys()] });
        for (const [id, state] of Object.entries(this.states())) {
          if (!this.cards.has(id)) continue;
          if (state.status === "queued") {
            park(id, "freeze: not started before the run clock froze");
            result.notStarted.push(id);
          } else if (state.status === "paused") {
            park(id, "freeze: its question was not answered in time");
          }
        }
      }

      if (!result.froze) {
        const set = failing();
        for (const card of this.ready()) {
          if (running.has(card.id) || !mayStart(card, current, set)) continue;
          const pool = poolOf(card);
          const inPool = [...running.values()].filter((r) => r.pool === pool).length;
          if (!parallel && running.size >= 1) break;
          if (inPool >= perPool) continue;
          if ([...running.values()].some((r) => !canRunTogether(r.card, card))) continue;
          start(card, pool);
        }
      }

      if (running.size === 0) {
        const states = this.states();
        const paused = this.all().filter((c) => states[c.id]?.status === "paused");
        if (paused.length > 0 && !result.froze) {
          waitingSince ??= now();
          if (now() - waitingSince >= answerWaitMs) {
            for (const card of paused) park(card.id, "its question was not answered in time");
            continue;
          }
          await sleep(pollMs);
          continue;
        }
        waitingSince = undefined;
        if (this.ready().length > 0 && !result.froze && phaseNow() === current) {
          // Ready cards the phase won't start (focus): the queue is done with them.
          if (this.ready().every((card) => !mayStart(card, current, failing()))) {
            for (const card of this.ready()) result.notStarted.push(card.id);
            break;
          }
          continue;
        }
        if (phaseNow() !== current) continue;
        // Change requests still being planned: their cards will come through `poll`.
        if (o.intake?.busy() && !result.froze && current !== "freeze") {
          await sleep(pollMs);
          continue;
        }
        break;
      }
      waitingSince = undefined;
      await Promise.race([...[...running.values()].map((r) => r.done), sleep(pollMs)]);
    }

    // Cards whose dependencies will never commit.
    const states = this.states();
    for (const card of this.all()) {
      if (states[card.id]?.status !== "queued" || result.notStarted.includes(card.id)) continue;
      const missing = card.dependsOn.filter((id) => states[id]?.status !== "committed");
      if (missing.length > 0) park(card.id, `depends on ${missing.join(", ")}, which did not commit`);
    }
    this.emit("queue.done", undefined, {
      committed: result.committed.length,
      parked: result.parked.length,
      froze: result.froze,
    });
    return result;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
