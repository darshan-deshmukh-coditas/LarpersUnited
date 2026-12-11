/**
 * The status snapshot (M13, spec §6): every number in the status block, read from files, the
 * event log and git. Nothing here imports router code or calls a model.
 *
 * - task N of M and the card title: `state.json` and `cards/*.json`
 * - station: the last `station.start` event, as an [S4] word
 * - tests: the last real test run (M03 gate with `{ passing, total }`, or M08 `integration.result`)
 * - commits: `git rev-list --count <base>..factory/<runId>`
 * - cost: the sum of `cost.jsonl`
 * - stuck on: an open question, staleness, or a parked card
 */
import { RunStore } from "../core/run-store.js";
import type { FactoryEvent, Question, RunState, StationName } from "../core/schemas.js";
import { countCommits, readCards, readCost, readEvents, toStationWord, type CostSummary } from "./trail.js";

export type { StationName };

export interface Tally {
  passing: number;
  total: number;
}

export interface ModelDetail {
  model: string;
  calls: number;
  tokens: number;
  r429: number;
  budgetLeft?: number;
}

export interface StatusSnapshot {
  team: string;
  /** HH:MM local. */
  time: string;
  task: { index: number; total: number; title: string };
  station: StationName;
  tests: Tally & { source: "gate" | "integration" | "none" };
  commits: number;
  costUsd: number;
  /** "nothing" | question text | "no progress for N min (last: <station>)" | "parked: ..." */
  stuckOn: string;
  detail: {
    sealed?: Tally;
    regression?: Tally;
    perModel: ModelDetail[];
    minutesPerStation: Partial<Record<StationName, number>>;
  };
}

export interface SnapshotOptions {
  /** Default "LarpersUnited" (the config's `team`). */
  team?: string;
  /** Base for the commit count. Default: the target's HEAD. */
  base?: string;
  /** Requests left today, keyed by model name or provider (from the router's budget file). */
  budgetLeft?: Record<string, number>;
  /** Minutes with no event before "no progress". Default 4 (§9 Fri night). */
  staleMinutes?: number;
}

/** What `buildSnapshot` read, for callers that need more than the six lines (dashboard, report). */
export interface SnapshotSources {
  state: RunState;
  events: FactoryEvent[];
  cost: CostSummary;
  cards: ReturnType<typeof readCards>;
}

export const STALE_MINUTES = 4;

const GATE_TYPES = new Set(["gate.pass", "gate.fail", "card.gate.pass", "card.gate.fail"]);

const hhmm = (date: Date): string =>
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

function tally(value: unknown): Tally | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const { passing, total } = value as { passing?: unknown; total?: unknown };
  return typeof passing === "number" && typeof total === "number" ? { passing, total } : undefined;
}

/** A test-run event with real counts: a gate (run-checks) or the integration station. */
export function testRun(event: FactoryEvent): (Tally & { source: "gate" | "integration" }) | undefined {
  if (event.type === "integration.result") {
    const counts = tally(event.data);
    return counts && { ...counts, source: "integration" };
  }
  if (GATE_TYPES.has(event.type)) {
    const counts = tally(event.data);
    return counts && { ...counts, source: "gate" };
  }
  return undefined;
}

export function openQuestions(state: RunState): Question[] {
  return state.questions.filter((q) => q.answer === undefined);
}

/** Wall-clock minutes per station, from `station.start` to the next `station.end`/start (or now). */
export function minutesPerStation(events: FactoryEvent[], now: Date): Partial<Record<StationName, number>> {
  const minutes: Partial<Record<StationName, number>> = {};
  let open: { station: StationName; at: number } | undefined;
  const close = (at: number): void => {
    if (!open) return;
    minutes[open.station] = (minutes[open.station] ?? 0) + Math.max(0, at - open.at) / 60_000;
    open = undefined;
  };
  for (const event of events) {
    const at = Date.parse(event.ts);
    if (event.type === "station.start") {
      close(at);
      open = { station: toStationWord(event.station), at };
    } else if (event.type === "station.end" || event.type === "station.error") {
      close(at);
    }
  }
  close(now.getTime());
  return minutes;
}

function currentTask(state: RunState, cards: SnapshotSources["cards"]): StatusSnapshot["task"] {
  const ids = Object.keys(state.cards);
  const total = ids.length;
  if (total === 0) return { index: 0, total: 0, title: "no cards yet" };
  const title = (id: string): string => cards.get(id)?.title ?? id;
  const done = ids.filter(
    (id) => state.cards[id]?.status === "committed" || state.cards[id]?.status === "parked",
  );
  const active = ids.find(
    (id) => state.cards[id]?.status === "building" || state.cards[id]?.status === "review",
  );
  if (active) return { index: Math.min(total, done.length + 1), total, title: title(active) };
  const last = done.at(-1);
  if (last && done.length === total) return { index: total, total, title: title(last) };
  const next = ids.find((id) => state.cards[id]?.status === "queued");
  return { index: Math.min(total, done.length + 1), total, title: title(next ?? last ?? ids[0] ?? "") };
}

/** Build the snapshot and return what it read. */
export function readSnapshot(
  target: string,
  runId: string,
  now: Date,
  options: SnapshotOptions = {},
): { snapshot: StatusSnapshot; sources: SnapshotSources } {
  const store = RunStore.open(target, runId);
  const state = store.loadState();
  const events = readEvents(store.dir);
  const cost = readCost(store.dir);
  const cards = readCards(store.dir);

  const lastStart = events.findLast((event) => event.type === "station.start");
  const station: StationName = lastStart
    ? toStationWord(lastStart.station)
    : toStationWord(state.station === "done" ? "done" : state.station);

  const lastTest = events.findLast((event) => testRun(event) !== undefined);
  const tests = lastTest
    ? (testRun(lastTest) ?? { passing: 0, total: 0, source: "none" as const })
    : { passing: 0, total: 0, source: "none" as const };

  const lastIntegration = events.findLast((event) => event.type === "integration.result");
  const integration = lastIntegration?.data as { sealed?: unknown; regression?: unknown } | undefined;
  const sealed = tally(integration?.sealed);
  const regression = tally(integration?.regression);

  const finished = state.station === "done" || events.some((event) => event.type === "run.done");
  const lastEvent = events.at(-1);
  const staleAfter = options.staleMinutes ?? STALE_MINUTES;
  const idleMinutes = lastEvent ? Math.floor((now.getTime() - Date.parse(lastEvent.ts)) / 60_000) : 0;
  const questions = openQuestions(state);
  const parked = Object.entries(state.cards).filter(([, card]) => card.status === "parked");

  let stuckOn = "nothing";
  if (questions[0]) stuckOn = questions[0].text;
  else if (!finished && lastEvent && idleMinutes >= staleAfter) {
    stuckOn = `no progress for ${String(idleMinutes)} min (last: ${toStationWord(lastEvent.station)})`;
  } else if (parked.length > 0) {
    stuckOn = `parked: ${parked.map(([id, card]) => (card.parkedReason ? `${id} (${card.parkedReason})` : id)).join(", ")}`;
  }

  const budgets = options.budgetLeft ?? {};
  const perModel: ModelDetail[] = cost.byModel.map((model) => {
    const left = budgets[model.name] ?? (model.provider === undefined ? undefined : budgets[model.provider]);
    return {
      model: model.name,
      calls: model.calls,
      tokens: model.tokensIn + model.tokensOut,
      r429: model.r429,
      ...(left === undefined ? {} : { budgetLeft: left }),
    };
  });

  const snapshot: StatusSnapshot = {
    team: options.team ?? "LarpersUnited",
    time: hhmm(now),
    task: currentTask(state, cards),
    station,
    tests,
    commits: countCommits(store.target, runId, options.base),
    costUsd: cost.total.costUsd,
    stuckOn,
    detail: {
      ...(sealed ? { sealed } : {}),
      ...(regression ? { regression } : {}),
      perModel,
      minutesPerStation: minutesPerStation(events, now),
    },
  };
  return { snapshot, sources: { state, events, cost, cards } };
}

/** `buildSnapshot(target, runId, now)` from the plan. */
export function buildSnapshot(
  target: string,
  runId: string,
  now: Date = new Date(),
  options: SnapshotOptions = {},
): StatusSnapshot {
  return readSnapshot(target, runId, now, options).snapshot;
}
