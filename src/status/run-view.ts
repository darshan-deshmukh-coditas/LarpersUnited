/**
 * Read-only views of a run for the dashboard (M13, spec §6 "control screen", "honest numbers").
 *
 * Every value here is read from the run folder (`state.json`, `cards/`, `cost.jsonl`, `review/`,
 * `envelopes/`, `logs/`, `SPEC.md`, `PROBLEM.md`, `RUN_REPORT.md`), the event log or git. Nothing
 * writes and nothing calls a model. The pipeline stages and their plain-language descriptions are
 * the factory's own (docs/FACTORY_GUIDE.md §2), so the screen can explain the line as it runs.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { mask } from "../context/truncate.js";
import { RunIndex } from "../core/run-index.js";
import { RunStore, runsDir } from "../core/run-store.js";
import type { Card, CardState, FactoryEvent, Question, RunState, StationName } from "../core/schemas.js";
import { activityOf, type ActivityView } from "./activity.js";
import { cardOutput, type CardOutput } from "./output.js";
import {
  RUN_REPORT_FILE,
  criteriaStatus,
  readCriteria,
  renderRunReport,
  type CriterionStatus,
} from "./run-report.js";
import { readSnapshot, STALE_MINUTES } from "./snapshot.js";
import { isRollback, readReviewNotes, readServices, type ReviewNote, type ServicesFile } from "./trail.js";

/** `<run>/logs/process.json`: the detached run process the dashboard started (see actions.ts). */
export const PROCESS_FILE = "logs/process.json";
/** `<run>/logs/factory.log`: stdout and stderr of that process. */
export const PROCESS_LOG = "logs/factory.log";

export type StageId =
  | "preflight"
  | "spec"
  | "sealed"
  | "plan"
  | "build"
  | "review"
  | "integration"
  | "acceptance"
  | "merge"
  | "deploy"
  | "watch";

export interface StageInfo {
  id: StageId;
  /** Station number in the guide (0–10). */
  n: number;
  label: string;
  /** The [S4] word the status block uses for it. */
  word: StationName;
  /** For non-technical readers: "Writing the spec". */
  plain: string;
  /** One or two sentences: what it does and what gate it must pass. */
  description: string;
  /** Who does the work. */
  who: string;
  /** Share of the progress bar (sums to 100). */
  weight: number;
}

export const STAGES: readonly StageInfo[] = [
  {
    id: "preflight",
    n: 0,
    label: "Preflight",
    word: "understand",
    plain: "Checking the project and the AI models",
    description:
      "Pings every model, checks tool calling, loads budgets, then records the repo's baseline: install, typecheck, lint and the full test suite, plus a repo map.",
    who: "code (no model)",
    weight: 5,
  },
  {
    id: "spec",
    n: 1,
    label: "Spec",
    word: "specify",
    plain: "Writing the specification",
    description:
      "Two thinking models draft the spec independently and a judge merges them into SPEC.md with numbered acceptance criteria. A real conflict becomes a question for a human.",
    who: "2 spec writers + 1 judge",
    weight: 10,
  },
  {
    id: "sealed",
    n: 2,
    label: "Sealed tests",
    word: "test",
    plain: "Writing the acceptance tests",
    description:
      "A model from a different family writes tests from the spec. They are stored outside the repo so no coder can see them, and must fail on the current code.",
    who: "test author (≠ coder family)",
    weight: 5,
  },
  {
    id: "plan",
    n: 3,
    label: "Plan",
    word: "plan",
    plain: "Planning the work",
    description:
      "The planner splits the spec into small task cards with dependencies; the plan checker makes sure every criterion is covered and every card fits a coder's budget.",
    who: "planner + plan checker",
    weight: 5,
  },
  {
    id: "build",
    n: 4,
    label: "Build",
    word: "build",
    plain: "Building the features",
    description:
      "Each card runs in a fresh worktree. A coder edits only the files the card allows; gates check scope, protected paths, typecheck, lint and tests. Failures climb the escalation ladder.",
    who: "coders (escalation ladder)",
    weight: 45,
  },
  {
    id: "review",
    n: 5,
    label: "Card review",
    word: "review",
    plain: "Reviewing each change",
    description:
      "Standards, security, tests and UI reviewers read each card's diff in parallel. A finding without a file:line citation is dropped; blockers send the card back.",
    who: "reviewers in parallel",
    weight: 5,
  },
  {
    id: "integration",
    n: 6,
    label: "Integration",
    word: "test",
    plain: "Running all the tests",
    description:
      "The full regression suite plus the sealed tests run in a throwaway copy. Failure messages (never test source) become fix cards that go back to build.",
    who: "code",
    weight: 8,
  },
  {
    id: "acceptance",
    n: 7,
    label: "Acceptance",
    word: "review",
    plain: "Checking the result against the spec",
    description:
      "A large model from another family compares the spec with the final diff and the test report. Each gap it finds becomes a fix card.",
    who: "acceptance reviewer",
    weight: 5,
  },
  {
    id: "merge",
    n: 8,
    label: "Merge gate",
    word: "deploy",
    plain: "Final quality checks",
    description:
      "Asserts every check exists, actually ran and is green (a test step that ran 0 tests fails), and that the run report exists.",
    who: "code",
    weight: 4,
  },
  {
    id: "deploy",
    n: 9,
    label: "Deploy",
    word: "deploy",
    plain: "Deploying a preview",
    description:
      "Production build, start a preview, run smoke tests and key journeys on it, then promote. A failed smoke rolls back to the last good build.",
    who: "code",
    weight: 5,
  },
  {
    id: "watch",
    n: 10,
    label: "Watch",
    word: "watch",
    plain: "Watching the live app",
    description:
      "Polls health checks and the error log for a while after promotion. Any 5xx or failed check rolls back and opens a fix card.",
    who: "code (+ fast model to triage)",
    weight: 3,
  },
];

/** The stage an event belongs to, or undefined for run-level events. */
export function stageOf(event: FactoryEvent): StageId | undefined {
  const t = event.type;
  if (t.startsWith("sealed.")) return "sealed";
  if (t.startsWith("integration.")) return "integration";
  if (t.startsWith("acceptance.")) return "acceptance";
  if (t.startsWith("merge.")) return "merge";
  if (t.startsWith("deploy.")) return "deploy";
  if (t.startsWith("watch.")) return "watch";
  if (t.startsWith("preflight.")) return "preflight";
  if (t.startsWith("spec.")) return "spec";
  if (t.startsWith("plan.")) return "plan";
  if (t.startsWith("review.")) return "review";
  if ((t === "card.gate.fail" || t === "card.gate.pass") && gateName(event) === "review") return "review";
  if (t.startsWith("card.") || t.startsWith("queue.") || t.startsWith("line.")) return "build";
  if (t.startsWith("run.") || t.startsWith("question.") || t.startsWith("model.") || t === "fix.created")
    return undefined;
  switch (event.station) {
    case "understand":
      return "preflight";
    case "specify":
      return "spec";
    case "plan":
      return "plan";
    case "build":
      return "build";
    case "review":
      return "acceptance";
    case "deploy":
      return "deploy";
    case "watch":
      return "watch";
    default:
      return undefined;
  }
}

const FAIL_TYPES = new Set([
  "preflight.refused",
  "integration.blocked",
  "integration.app-failed",
  "acceptance.blocked",
  "merge.failed",
  "deploy.failed",
  "deploy.blocked",
]);
const WARN_TYPES = new Set(["watch.problem", "deploy.rolled_back", "acceptance.gaps", "plan.rejected"]);

/** A station that ended with `ok:false` (it stopped the run) or crashed. */
const stoppedTheRun = (event: FactoryEvent): boolean =>
  event.type === "station.error" || (event.type === "station.end" && obj(event.data).ok === false);

const obj = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const numOr = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const gateName = (event: FactoryEvent): string | undefined => str(obj(event.data).gate);

export type Lifecycle = "not-started" | "running" | "waiting" | "done" | "failed" | "stopped" | "stalled";
export type StageStatus = "pending" | "active" | "done" | "failed" | "warn";

export interface StageView extends StageInfo {
  status: StageStatus;
  events: number;
  firstTs?: string;
  lastTs?: string;
  /** The last thing that happened there, e.g. "integration.result". */
  last?: string;
}

export interface ProcessInfo {
  pid: number;
  mode: "start" | "resume";
  startedAt: string;
  alive: boolean;
}

export interface ViewOptions {
  now?: Date;
  team?: string;
  focusAt?: number;
  freezeAt?: number;
  budgetLeft?: Record<string, number>;
  /** Is this pid running? Default `process.kill(pid, 0)`. */
  isAlive?: (pid: number) => boolean;
  staleMinutes?: number;
}

function defaultAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function readProcess(
  runDir: string,
  isAlive: (pid: number) => boolean = defaultAlive,
): ProcessInfo | undefined {
  const file = path.join(runDir, ...PROCESS_FILE.split("/"));
  if (!existsSync(file)) return undefined;
  try {
    const raw = obj(JSON.parse(readFileSync(file, "utf8")));
    const pid = numOr(raw.pid);
    if (pid === undefined) return undefined;
    return {
      pid,
      mode: raw.mode === "resume" ? "resume" : "start",
      startedAt: str(raw.startedAt) ?? "",
      alive: isAlive(pid),
    };
  } catch {
    return undefined;
  }
}

export function lifecycleOf(
  state: RunState,
  events: FactoryEvent[],
  proc: ProcessInfo | undefined,
  now: Date,
  staleMinutes = STALE_MINUTES,
): Lifecycle {
  if (state.station === "done" || events.some((e) => e.type === "run.done")) return "done";
  const last = events.at(-1);
  const crashed = last !== undefined && (last.type === "run.failed" || last.type === "station.error");
  if (proc?.alive) return state.questions.some((q) => q.answer === undefined) ? "waiting" : "running";
  if (crashed) return "failed";
  if (proc && !proc.alive) return "stopped";
  if (!last) return "not-started";
  if (state.questions.some((q) => q.answer === undefined)) return "waiting";
  const idle = (now.getTime() - Date.parse(last.ts)) / 60_000;
  return idle >= Math.max(staleMinutes, 10) ? "stalled" : "running";
}

export function stageViews(state: RunState, events: FactoryEvent[], lifecycle: Lifecycle): StageView[] {
  const by = new Map<StageId, FactoryEvent[]>();
  let latest: StageId | undefined;
  for (const event of events) {
    const id = stageOf(event);
    if (!id) continue;
    latest = id;
    by.set(id, [...(by.get(id) ?? []), event]);
  }
  const live = lifecycle === "running" || lifecycle === "waiting";
  return STAGES.map((stage) => {
    const list = by.get(stage.id) ?? [];
    const lastEvent = list.at(-1);
    let status: StageStatus = "pending";
    if (list.length > 0) {
      status = "done";
      if (lastEvent && (FAIL_TYPES.has(lastEvent.type) || stoppedTheRun(lastEvent))) status = "failed";
      else if (list.some((e) => WARN_TYPES.has(e.type)) && lastEvent && WARN_TYPES.has(lastEvent.type))
        status = "warn";
      if (stage.id === latest && live) status = "active";
      if (stage.id === latest && lifecycle === "failed") status = "failed";
    } else if (state.completed.includes(stage.word) || state.station === "done") {
      status = "done";
    } else if (live && state.station === stage.word && latest === undefined) {
      status = "active";
    }
    return {
      ...stage,
      status,
      events: list.length,
      ...(list[0] ? { firstTs: list[0].ts } : {}),
      ...(lastEvent ? { lastTs: lastEvent.ts, last: lastEvent.type } : {}),
    };
  });
}

/** The current stage: the active one, else the last one with events. */
export function currentStage(stages: StageView[]): StageView | undefined {
  return (
    stages.find((s) => s.status === "active") ??
    [...stages].reverse().find((s) => s.events > 0 || s.status === "done")
  );
}

/** Progress 0–100 from stages and committed cards (never from a model). */
export function progressOf(stages: StageView[], state: RunState, lifecycle: Lifecycle): number {
  if (lifecycle === "done") return 100;
  const ids = Object.keys(state.cards);
  const finished = ids.filter((id) => ["committed", "parked"].includes(state.cards[id]?.status ?? "")).length;
  const buildShare = ids.length === 0 ? 0 : finished / ids.length;
  let total = 0;
  for (const stage of stages) {
    if (stage.id === "build" || stage.id === "review") total += stage.weight * buildShare;
    else if (stage.status === "done" || stage.status === "warn") total += stage.weight;
    else if (stage.status === "active" || stage.status === "failed") total += stage.weight / 2;
  }
  return Math.max(0, Math.min(99, Math.round(total)));
}

/** Plain-language headline for the simple view. */
export function headlineOf(stage: StageView | undefined, state: RunState, lifecycle: Lifecycle): string {
  const ids = Object.keys(state.cards);
  const finished = ids.filter((id) => ["committed", "parked"].includes(state.cards[id]?.status ?? "")).length;
  switch (lifecycle) {
    case "not-started":
      return "Getting ready to start";
    case "done":
      return "Finished";
    case "failed":
      return `Stopped with a problem${stage ? ` while ${stage.plain.toLowerCase()}` : ""}`;
    case "stopped":
      return "Paused (the run process is not running)";
    case "stalled":
      return "No progress for a while";
    case "waiting":
      return "Waiting for your answer";
    default:
      break;
  }
  if (!stage) return "Starting";
  if (stage.id === "build" && ids.length > 0) {
    return `Building feature ${String(Math.min(ids.length, finished + 1))} of ${String(ids.length)}`;
  }
  return stage.plain;
}

export interface ClockView {
  startedAt: string;
  elapsedMinutes: number;
  windowMinutes?: number;
  /** Share of the window used, 0–1+. */
  share?: number;
  phase: "normal" | "focus" | "freeze";
  focusAt: number;
  freezeAt: number;
}

export function clockOf(
  state: RunState,
  now: Date,
  focusAt = 0.7,
  freezeAt = 0.9,
  frozen = false,
): ClockView {
  const elapsedMinutes = Math.max(0, (now.getTime() - Date.parse(state.clock.startedAt)) / 60_000);
  const windowMinutes = state.clock.windowMinutes;
  const share = windowMinutes === undefined ? undefined : elapsedMinutes / windowMinutes;
  let phase: ClockView["phase"] = "normal";
  if (frozen || (share !== undefined && share >= freezeAt)) phase = "freeze";
  else if (share !== undefined && share >= focusAt) phase = "focus";
  return {
    startedAt: state.clock.startedAt,
    elapsedMinutes,
    ...(windowMinutes === undefined ? {} : { windowMinutes }),
    ...(share === undefined ? {} : { share }),
    phase,
    focusAt,
    freezeAt,
  };
}

/** Plain-language explanation of why the factory asks (spec §5 cases a, b, c). */
export const QUESTION_HELP: Record<Question["reason"], string> = {
  "spec-conflict":
    "The two spec writers disagreed about how something should behave and the project has no existing default. Tell the factory which behaviour you want.",
  "ladder-exhausted":
    "A task failed after every retry and model switch. Give a hint, simplify what is asked, or say it can be skipped. Other tasks keep going meanwhile.",
  "missing-secret":
    "A required secret, account or service is missing. Provide it (or say how to work without it) so the factory can continue.",
};

export interface QuestionView {
  id: string;
  station: StationName;
  cardId?: string;
  reason: Question["reason"];
  help: string;
  text: string;
  askedAt: string;
  answer?: string;
  answeredAt?: string;
  blocks: string[];
  open: boolean;
}

export function questionViews(state: RunState): QuestionView[] {
  return state.questions.map((q) => ({
    id: q.id,
    station: q.station,
    ...(q.cardId === undefined ? {} : { cardId: q.cardId }),
    reason: q.reason,
    help: QUESTION_HELP[q.reason],
    text: q.text,
    askedAt: q.askedAt,
    ...(q.answer === undefined ? {} : { answer: q.answer }),
    ...(q.answeredAt === undefined ? {} : { answeredAt: q.answeredAt }),
    blocks: q.blocks ?? [],
    open: q.answer === undefined,
  }));
}

/** One line of `cost.jsonl`, kept per call (the trail's own shape, read loosely). */
export interface CallRow {
  ts?: string;
  station: string;
  cardId?: string;
  model: string;
  provider?: string;
  tokensIn: number;
  tokensOut: number;
  ms: number;
  status: string;
  costUsd: number;
}

export function readCalls(runDir: string): CallRow[] {
  const file = path.join(runDir, "cost.jsonl");
  if (!existsSync(file)) return [];
  const rows: CallRow[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const r = obj(JSON.parse(line));
      const ts = str(r.ts);
      const cardId = str(r.cardId);
      const provider = str(r.provider);
      rows.push({
        ...(ts === undefined ? {} : { ts }),
        station: str(r.station) ?? "build",
        ...(cardId === undefined ? {} : { cardId }),
        model: str(r.model) ?? "unknown",
        ...(provider === undefined ? {} : { provider }),
        tokensIn: numOr(r.tokensIn) ?? 0,
        tokensOut: numOr(r.tokensOut) ?? 0,
        ms: numOr(r.ms) ?? 0,
        status: str(r.status) ?? "ok",
        costUsd: numOr(r.cost) ?? 0,
      });
    } catch {
      continue;
    }
  }
  return rows;
}

export interface Finding {
  reviewer?: string;
  severity?: string;
  ruleId?: string;
  file?: string;
  line?: number;
  message: string;
}

export interface ReviewEnvelopeView {
  file: string;
  reviewer: string;
  agent?: string;
  model?: string;
  status?: string;
  why?: string;
  findings: Finding[];
  dropped: Finding[];
}

function findingsOf(value: unknown): Finding[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const f = obj(item);
    const message = str(f.message);
    if (message === undefined) return [];
    const finding: Finding = { message };
    for (const key of ["reviewer", "severity", "ruleId", "file"] as const) {
      const v = str(f[key]);
      if (v !== undefined) finding[key] = v;
    }
    const line = numOr(f.line);
    if (line !== undefined) finding.line = line;
    return [finding];
  });
}

/** `review/<cardId>.<reviewer>.json` envelopes (M11), for one card or all. */
export function readReviewEnvelopes(
  runDir: string,
  cardId?: string,
): (ReviewEnvelopeView & { cardId: string })[] {
  const dir = path.join(runDir, "review");
  if (!existsSync(dir)) return [];
  const out: (ReviewEnvelopeView & { cardId: string })[] = [];
  for (const name of readdirSync(dir).sort()) {
    const match = /^(.+)\.([a-z]+)\.json$/.exec(name);
    if (!match?.[1] || !match[2]) continue;
    if (cardId !== undefined && match[1] !== cardId) continue;
    try {
      const env = obj(JSON.parse(readFileSync(path.join(dir, name), "utf8")));
      const payload = obj(env.payload);
      const agent = str(env.agent);
      const model = str(env.model);
      const status = str(env.status);
      const why = str(env.why);
      out.push({
        file: `review/${name}`,
        cardId: match[1],
        reviewer: match[2],
        ...(agent === undefined ? {} : { agent }),
        ...(model === undefined ? {} : { model }),
        ...(status === undefined ? {} : { status }),
        ...(why === undefined ? {} : { why }),
        findings: findingsOf(payload.findings),
        dropped: findingsOf(payload.dropped),
      });
    } catch {
      continue;
    }
  }
  return out;
}

export interface EnvelopeSummary {
  file: string;
  agent?: string;
  model?: string;
  station?: string;
  cardId?: string;
  status?: string;
  why?: string;
  files: string[];
}

/** `envelopes/*.json`: who did what, and why (spec §1 idea 5). */
export function readEnvelopes(runDir: string, cardId?: string): EnvelopeSummary[] {
  const dir = path.join(runDir, "envelopes");
  if (!existsSync(dir)) return [];
  const out: EnvelopeSummary[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    try {
      const env = obj(JSON.parse(readFileSync(path.join(dir, name), "utf8")));
      const summary: EnvelopeSummary = { file: `envelopes/${name}`, files: [] };
      for (const key of ["agent", "model", "station", "cardId", "status", "why"] as const) {
        const v = str(env[key]);
        if (v !== undefined) summary[key] = v;
      }
      const files = obj(env.evidence).files;
      if (Array.isArray(files)) summary.files = files.filter((f): f is string => typeof f === "string");
      if (cardId !== undefined && summary.cardId !== cardId) continue;
      out.push(summary);
    } catch {
      continue;
    }
  }
  return out;
}

export interface FixOrigin {
  /** Where the fix card came from: integration, acceptance, deploy (smoke/rollback), watch. */
  stage: StageId | "unknown";
  ts: string;
  criteria: string[];
}

export function fixOrigins(events: FactoryEvent[]): Map<string, FixOrigin> {
  const map = new Map<string, FixOrigin>();
  for (const event of events) {
    if (event.type !== "fix.created") continue;
    const data = obj(event.data);
    const id = str(data.cardId) ?? event.cardId;
    if (!id) continue;
    const stage: FixOrigin["stage"] =
      event.station === "test"
        ? "integration"
        : event.station === "review"
          ? "acceptance"
          : event.station === "deploy"
            ? "deploy"
            : event.station === "watch"
              ? "watch"
              : "unknown";
    const criteria = Array.isArray(data.criteria)
      ? data.criteria.filter((c): c is string => typeof c === "string")
      : [];
    map.set(id, { stage, ts: event.ts, criteria });
  }
  return map;
}

export interface GateResult {
  ts: string;
  gate: string;
  ok: boolean;
  headline?: string;
  ms?: number;
  passing?: number;
  total?: number;
}

function gateOf(event: FactoryEvent): GateResult | undefined {
  if (!event.type.endsWith("gate.pass") && !event.type.endsWith("gate.fail")) return undefined;
  const d = obj(event.data);
  const headline = str(d.headline);
  const ms = numOr(d.ms);
  const passing = numOr(d.passing);
  const total = numOr(d.total);
  return {
    ts: event.ts,
    gate: str(d.gate) ?? "gate",
    ok: event.type.endsWith("pass"),
    ...(headline === undefined ? {} : { headline }),
    ...(ms === undefined ? {} : { ms }),
    ...(passing === undefined ? {} : { passing }),
    ...(total === undefined ? {} : { total }),
  };
}

export interface CardRow {
  id: string;
  title: string;
  kind: Card["kind"] | "unknown";
  status: CardState["status"];
  attempts: number;
  model?: string;
  rung?: number;
  criteria: string[];
  dependsOn: string[];
  priority?: number;
  contextTier?: string;
  parkedReason?: string;
  origin?: FixOrigin;
  lastGate?: GateResult;
  commit?: string;
  calls: number;
  tokens: number;
  findings: { blocker: number; major: number; minor: number };
  /** Time of the card's last event: the board shows it as "2m ago". */
  updatedAt?: string;
  /** What a building or review card is doing right now, from its last event ("Attempt 2 started on glm-5.3"). */
  doing?: string;
}

const modelName = (ref: string): string => (ref.split("@")[0] ?? ref).split("/").at(-1) ?? ref;

/** One plain line for what a card is doing, from its own newest event; undefined when nothing says. */
export function nowDoing(own: FactoryEvent[]): string | undefined {
  const e = own.findLast((x) => x.type !== "model.call");
  if (!e) return undefined;
  const d = obj(e.data);
  const model = str(d.model);
  const on = model === undefined ? "" : ` on ${modelName(model)}`;
  switch (e.type) {
    case "model.start":
      return `${e.station === "review" ? "Reviewer reading" : "Coder editing"}${on}`;
    case "card.start":
    case "queue.start":
      return "Picked up from the queue";
    case "card.rung":
      return `Moving to rung ${String(numOr(d.rung) ?? "")}${on}`.trim();
    case "card.attempt":
      return `Attempt ${String(numOr(d.attempt) ?? "")} started${on}`;
    case "card.gate.pass":
    case "gate.pass":
      return `Passed ${str(d.gate) ?? "a check"}; running the next one`;
    case "card.gate.fail":
    case "gate.fail":
      return `Failed ${str(d.gate) ?? "a check"}; preparing the next attempt`;
    case "card.note":
      return "Wrote a failure note for the next attempt";
    case "card.reset":
      return "Reset to try again";
    default:
      return e.type.startsWith("review.") ? "Being reviewed" : undefined;
  }
}

export function cardRows(
  state: RunState,
  cards: Map<string, Card>,
  events: FactoryEvent[],
  calls: CallRow[],
  reviews: (ReviewEnvelopeView & { cardId: string })[],
): CardRow[] {
  const origins = fixOrigins(events);
  const ids = [...new Set([...Object.keys(state.cards), ...cards.keys()])];
  return ids.map((id) => {
    const card = cards.get(id);
    const cs = state.cards[id] ?? { status: "queued" as const, attempts: 0 };
    const own = events.filter((e) => e.cardId === id);
    const rungEvent = own.findLast(
      (e) => e.type === "card.attempt" || e.type === "card.rung" || e.type === "card.committed",
    );
    const rung = numOr(obj(rungEvent?.data).rung);
    const lastGate = own.map(gateOf).findLast((g) => g !== undefined);
    const committed = obj(own.findLast((e) => e.type === "card.committed")?.data);
    const commit = str(committed.commit) ?? str(committed.sha);
    const mine = calls.filter((c) => c.cardId === id);
    const findings = { blocker: 0, major: 0, minor: 0 };
    for (const r of reviews.filter((r) => r.cardId === id)) {
      for (const f of r.findings) {
        if (f.severity === "blocker" || f.severity === "major" || f.severity === "minor")
          findings[f.severity] += 1;
      }
    }
    const origin = origins.get(id);
    const updatedAt = own.at(-1)?.ts;
    const doing = cs.status === "building" || cs.status === "review" ? nowDoing(own) : undefined;
    return {
      id,
      title: card?.title ?? id,
      kind: card?.kind ?? "unknown",
      status: cs.status,
      attempts: cs.attempts,
      ...(cs.model === undefined ? {} : { model: cs.model }),
      ...(rung === undefined ? {} : { rung }),
      criteria: card?.criteria ?? [],
      dependsOn: card?.dependsOn ?? [],
      ...(card ? { priority: card.priority, contextTier: card.contextTier } : {}),
      ...(cs.parkedReason === undefined ? {} : { parkedReason: cs.parkedReason }),
      ...(origin ? { origin } : {}),
      ...(lastGate ? { lastGate } : {}),
      ...(commit === undefined ? {} : { commit }),
      calls: mine.length,
      tokens: mine.reduce((n, c) => n + c.tokensIn + c.tokensOut, 0),
      findings,
      ...(updatedAt === undefined ? {} : { updatedAt }),
      ...(doing === undefined ? {} : { doing }),
    };
  });
}

export interface AttemptView {
  attempt: number;
  rung?: number;
  model?: string;
  withNotes?: boolean;
  gates: GateResult[];
  note?: string;
  outcome: "running" | "failed" | "committed" | "parked";
  startedAt?: string;
}

/** Group a card's events into attempts (M03 card loop: rung → attempt → gates → note/commit). */
export function attemptsOf(events: FactoryEvent[]): AttemptView[] {
  const attempts: AttemptView[] = [];
  let pendingRung: { rung?: number; withNotes?: boolean } = {};
  let current: AttemptView | undefined;
  for (const event of events) {
    const d = obj(event.data);
    const model = str(d.model);
    switch (event.type) {
      case "card.rung": {
        const rung = numOr(d.rung);
        pendingRung = {
          ...(rung === undefined ? {} : { rung }),
          ...(typeof d.withNotes === "boolean" ? { withNotes: d.withNotes } : {}),
        };
        break;
      }
      case "card.attempt": {
        if (current && current.outcome === "running") current.outcome = "failed";
        const rung = numOr(d.rung) ?? pendingRung.rung;
        current = {
          attempt: numOr(d.attempt) ?? attempts.length + 1,
          ...(rung === undefined ? {} : { rung }),
          ...(model === undefined ? {} : { model }),
          ...(pendingRung.withNotes === undefined ? {} : { withNotes: pendingRung.withNotes }),
          gates: [],
          outcome: "running",
          startedAt: event.ts,
        };
        attempts.push(current);
        pendingRung = {};
        break;
      }
      case "card.note":
        if (current) {
          current.note = str(d.file) ?? str(d.gate) ?? "failure note";
          current.outcome = "failed";
        }
        break;
      case "card.committed":
        if (current) current.outcome = "committed";
        break;
      case "card.parked":
        if (current && current.outcome === "running") current.outcome = "parked";
        break;
      default: {
        const gate = gateOf(event);
        if (gate) {
          if (!current) {
            current = { attempt: attempts.length + 1, gates: [], outcome: "running", startedAt: event.ts };
            attempts.push(current);
          }
          current.gates.push(gate);
        }
      }
    }
  }
  return attempts;
}

export interface PreviewView {
  url?: string;
  commit?: string;
  tag?: string;
  promoted: boolean;
  rolledBack: boolean;
}

export function previewOf(events: FactoryEvent[]): PreviewView | undefined {
  const deploys = events.filter((e) => e.type.startsWith("deploy."));
  if (deploys.length === 0) return undefined;
  const view: PreviewView = { promoted: false, rolledBack: false };
  for (const e of deploys) {
    const d = obj(e.data);
    const url = str(d.url);
    const commit = str(d.commit);
    const tag = str(d.tag);
    if (url !== undefined) view.url = url;
    if (commit !== undefined) view.commit = commit;
    if (tag !== undefined) view.tag = tag;
    if (e.type === "deploy.promoted") {
      view.promoted = true;
      view.rolledBack = false;
    }
    if (e.type === "deploy.rolled_back") view.rolledBack = true;
  }
  return view;
}

export interface UsageView {
  name: string;
  provider?: string;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  minutes: number;
  r429: number;
  failures: number;
  costUsd: number;
  budgetLeft?: number;
}

function usage(
  calls: CallRow[],
  key: (c: CallRow) => string,
  budgetLeft: Record<string, number> = {},
): UsageView[] {
  const map = new Map<string, UsageView>();
  for (const c of calls) {
    const name = key(c);
    let row = map.get(name);
    if (!row) {
      row = { name, calls: 0, tokensIn: 0, tokensOut: 0, minutes: 0, r429: 0, failures: 0, costUsd: 0 };
      if (c.provider !== undefined && key(c) === c.model) row.provider = c.provider;
      map.set(name, row);
    }
    row.calls += 1;
    row.tokensIn += c.tokensIn;
    row.tokensOut += c.tokensOut;
    row.minutes += c.ms / 60_000;
    row.costUsd += c.costUsd;
    if (c.status === "rate") row.r429 += 1;
    else if (c.status !== "ok") row.failures += 1;
  }
  for (const row of map.values()) {
    const left = budgetLeft[row.name] ?? (row.provider === undefined ? undefined : budgetLeft[row.provider]);
    if (left !== undefined) row.budgetLeft = left;
  }
  return [...map.values()];
}

export interface RunSummary {
  runId: string;
  target: string;
  startedAt: string;
  /** First heading or line of PROBLEM.md. */
  title: string;
  lifecycle: Lifecycle;
  station: StationName | "done";
  progress: number;
  headline: string;
  openQuestions: number;
  cards: { total: number; committed: number };
  /** A run process the dashboard started is alive. */
  active: boolean;
  missing?: boolean;
}

export interface RunDetail {
  runId: string;
  target: string;
  dir: string;
  startedAt: string;
  title: string;
  problem: string;
  station: StationName | "done";
  completed: StationName[];
  lifecycle: Lifecycle;
  canResume: boolean;
  process?: ProcessInfo;
  /** What is happening right now: working (agent, model, seconds), waiting, stopped (why) or done. */
  activity: ActivityView;
  headline: string;
  progress: number;
  stage?: StageId;
  stages: StageView[];
  clock: ClockView;
  kpis: {
    cards: Record<CardState["status"], number> & { total: number };
    criteria: { done: number; total: number };
    tests: { passing: number; total: number; source: string };
    sealed?: { passing: number; total: number };
    regression?: { passing: number; total: number };
    commits: number;
    calls: number;
    tokens: number;
    r429: number;
    costUsd: number;
    fixLoops: number;
    rollbacks: number;
    stuckOn: string;
  };
  criteria: CriterionStatus[];
  cards: CardRow[];
  questions: QuestionView[];
  rollbacks: { ts: string; station: string; data: unknown }[];
  fixes: { cardId: string; title: string; status: string; origin: FixOrigin }[];
  loops: { ts: string; round?: number; why?: string }[];
  services?: ServicesFile;
  preview?: PreviewView;
  usage: { byModel: UsageView[]; byStation: UsageView[]; byProvider: UsageView[] };
  minutesPerStation: Partial<Record<StationName, number>>;
  testTrend: { ts: string; passing: number; total: number; source: string }[];
  notes: ReviewNote[];
  reportExists: boolean;
  logs: { name: string; bytes: number }[];
}

function titleOf(problem: string): string {
  for (const line of problem.split(/\r?\n/)) {
    const t = line.replace(/^#+\s*/, "").trim();
    if (t !== "") return t.length > 120 ? `${t.slice(0, 117)}...` : t;
  }
  return "(no problem statement)";
}

function readText(file: string): string {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

/** Open a run if its folder exists; undefined otherwise. */
export function tryOpen(target: string, runId: string): RunStore | undefined {
  try {
    return RunStore.open(target, runId);
  } catch {
    return undefined;
  }
}

export function runDetail(store: RunStore, options: ViewOptions = {}): RunDetail {
  const now = options.now ?? new Date();
  const { snapshot, sources } = readSnapshot(store.target, store.runId, now, {
    ...(options.team === undefined ? {} : { team: options.team }),
    ...(options.budgetLeft === undefined ? {} : { budgetLeft: options.budgetLeft }),
    ...(options.staleMinutes === undefined ? {} : { staleMinutes: options.staleMinutes }),
  });
  const { state, events, cards } = sources;
  const proc = readProcess(store.dir, options.isAlive);
  const lifecycle = lifecycleOf(state, events, proc, now, options.staleMinutes);
  const stages = stageViews(state, events, lifecycle);
  const stage = currentStage(stages);
  const calls = readCalls(store.dir);
  const reviews = readReviewEnvelopes(store.dir);
  const rows = cardRows(state, cards, events, calls, reviews);
  const problem = readText(path.join(store.dir, "PROBLEM.md"));
  const criteria = criteriaStatus(readCriteria(store.dir), state, cards);
  const counts = { queued: 0, building: 0, review: 0, committed: 0, parked: 0, paused: 0 };
  for (const card of Object.values(state.cards)) counts[card.status] += 1;
  const rollbacks = events.filter(isRollback).map((e) => ({ ts: e.ts, station: e.station, data: e.data }));
  const loops = events
    .filter((e) => e.type === "line.loop")
    .map((e) => {
      const d = obj(e.data);
      const round = numOr(d.round);
      const why = str(d.why);
      return { ts: e.ts, ...(round === undefined ? {} : { round }), ...(why === undefined ? {} : { why }) };
    });
  const frozen = events.some((e) => e.type === "line.freeze" || e.type === "queue.freeze");
  const services = readServices(store.dir);
  const preview = previewOf(events);
  const logs = listLogs(store);
  const fixes = rows.flatMap((r) =>
    r.origin ? [{ cardId: r.id, title: r.title, status: r.status, origin: r.origin }] : [],
  );
  const testTrend = events.flatMap((e) => {
    const d = obj(e.data);
    const passing = numOr(d.passing);
    const total = numOr(d.total);
    if (passing === undefined || total === undefined) return [];
    if (e.type === "integration.result") return [{ ts: e.ts, passing, total, source: "integration" }];
    if (e.type.endsWith("gate.pass") || e.type.endsWith("gate.fail"))
      return [{ ts: e.ts, passing, total, source: "gate" }];
    return [];
  });

  return {
    runId: store.runId,
    target: store.target,
    dir: store.dir,
    startedAt: state.startedAt,
    title: titleOf(problem),
    problem,
    station: state.station,
    completed: state.completed,
    lifecycle,
    canResume:
      lifecycle === "failed" ||
      lifecycle === "stopped" ||
      lifecycle === "stalled" ||
      (lifecycle === "waiting" && !proc?.alive),
    ...(proc ? { process: proc } : {}),
    activity: activityOf({ state, events, lifecycle, now, step: stage?.plain }),
    headline: headlineOf(stage, state, lifecycle),
    progress: progressOf(stages, state, lifecycle),
    ...(stage ? { stage: stage.id } : {}),
    stages,
    clock: clockOf(state, now, options.focusAt, options.freezeAt, frozen),
    kpis: {
      cards: { ...counts, total: Object.keys(state.cards).length },
      criteria: { done: criteria.filter((c) => c.done).length, total: criteria.length },
      tests: snapshot.tests,
      ...(snapshot.detail.sealed ? { sealed: snapshot.detail.sealed } : {}),
      ...(snapshot.detail.regression ? { regression: snapshot.detail.regression } : {}),
      commits: snapshot.commits,
      calls: calls.length,
      tokens: calls.reduce((n, c) => n + c.tokensIn + c.tokensOut, 0),
      r429: calls.filter((c) => c.status === "rate").length,
      costUsd: snapshot.costUsd,
      fixLoops: loops.length,
      rollbacks: rollbacks.length,
      stuckOn: snapshot.stuckOn,
    },
    criteria,
    cards: rows,
    questions: questionViews(state),
    rollbacks,
    fixes,
    loops,
    ...(services ? { services } : {}),
    ...(preview ? { preview } : {}),
    usage: {
      byModel: usage(calls, (c) => c.model, options.budgetLeft),
      byStation: usage(calls, (c) => c.station),
      byProvider: usage(calls, (c) => c.provider ?? "unknown", options.budgetLeft),
    },
    minutesPerStation: snapshot.detail.minutesPerStation,
    testTrend,
    notes: readReviewNotes(store.dir),
    reportExists: existsSync(path.join(store.dir, RUN_REPORT_FILE)),
    logs,
  };
}

export interface CardDetail {
  card?: Card;
  row: CardRow;
  state?: CardState;
  attempts: AttemptView[];
  gates: GateResult[];
  events: FactoryEvent[];
  reviews: ReviewEnvelopeView[];
  envelopes: EnvelopeSummary[];
  calls: CallRow[];
  notes: ReviewNote[];
  questions: QuestionView[];
  /** The card's commit as a pull-request card: subject, files, +/- and the patch. */
  output?: CardOutput;
}

export function cardDetail(store: RunStore, cardId: string): CardDetail | undefined {
  const { sources } = readSnapshot(store.target, store.runId, new Date());
  const { state, events, cards } = sources;
  if (!state.cards[cardId] && !cards.has(cardId)) return undefined;
  const calls = readCalls(store.dir);
  const reviews = readReviewEnvelopes(store.dir, cardId);
  const own = events.filter((e) => e.cardId === cardId || obj(e.data).cardId === cardId);
  const row = cardRows(state, cards, events, calls, reviews).find((r) => r.id === cardId);
  if (!row) return undefined;
  const card = cards.get(cardId);
  const cs = state.cards[cardId];
  const output = row.commit === undefined ? undefined : cardOutput(store.target, row.commit);
  return {
    ...(card ? { card } : {}),
    row,
    ...(cs ? { state: cs } : {}),
    attempts: attemptsOf(own),
    gates: own.map(gateOf).filter((g) => g !== undefined),
    events: own,
    reviews,
    envelopes: readEnvelopes(store.dir, cardId),
    calls: calls.filter((c) => c.cardId === cardId),
    notes: readReviewNotes(store.dir).filter((n) => n.cardId === cardId),
    questions: questionViews(state).filter((q) => q.cardId === cardId || q.blocks.includes(cardId)),
    ...(output ? { output } : {}),
  };
}

/** SPEC.md text with each criterion's done/not-done status. */
export function specView(store: RunStore): {
  exists: boolean;
  markdown: string;
  criteria: CriterionStatus[];
} {
  const file = path.join(store.dir, "SPEC.md");
  const { sources } = readSnapshot(store.target, store.runId, new Date());
  return {
    exists: existsSync(file),
    markdown: readText(file),
    criteria: criteriaStatus(readCriteria(store.dir), sources.state, sources.cards),
  };
}

/** RUN_REPORT.md as written, or a live render (computed in memory, nothing written). */
export function reportView(
  store: RunStore,
  options: ViewOptions = {},
): { written: boolean; markdown: string } {
  const file = path.join(store.dir, RUN_REPORT_FILE);
  if (existsSync(file)) return { written: true, markdown: readFileSync(file, "utf8") };
  return {
    written: false,
    markdown: renderRunReport(
      store,
      options.now ?? new Date(),
      options.team === undefined ? {} : { team: options.team },
    ),
  };
}

const SAFE_LOG = /^[A-Za-z0-9._-]+$/;
const PROMPT_SNAPSHOT = /^[A-Za-z0-9._-]+-\d+\.json$/;

function listLogs(store: RunStore): RunDetail["logs"] {
  const dir = path.join(store.dir, "logs");
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  const files = (folder: string, prefix: string, pattern: RegExp) =>
    readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && pattern.test(entry.name))
      .flatMap(({ name }) => {
        const info = lstatSync(path.join(folder, name), { throwIfNoEntry: false });
        return info?.isFile() ? [{ name: prefix + name, bytes: info.size }] : [];
      });
  const logs = files(dir, "", SAFE_LOG);
  const prompts = path.join(dir, "prompts");
  if (lstatSync(prompts, { throwIfNoEntry: false })?.isDirectory())
    logs.push(...files(prompts, "prompts/", PROMPT_SNAPSHOT));
  return logs;
}

/** The tail of `logs/<name>`, masked. Undefined for a bad or missing name. */
export function logTail(
  store: RunStore,
  name: string,
  maxBytes = 64 * 1024,
): { name: string; text: string; truncated: boolean } | undefined {
  if (!listLogs(store).some((log) => log.name === name)) return undefined;
  const buffer = Buffer.from(mask(readFileSync(path.join(store.dir, "logs", name), "utf8")));
  const truncated = buffer.length > maxBytes;
  const text = buffer.subarray(Math.max(0, buffer.length - maxBytes)).toString("utf8");
  return { name, text, truncated };
}

/** Every run the factory knows: the run index plus any extra (target, runId) pairs. */
export function listRuns(
  indexFile: string | undefined,
  extra: { target: string; runId: string }[],
  options: ViewOptions = {},
): RunSummary[] {
  const now = options.now ?? new Date();
  let entries: { runId: string; target: string; startedAt: string }[] = [];
  try {
    entries = new RunIndex(indexFile).list();
  } catch {
    entries = [];
  }
  const seen = new Set(entries.map((e) => e.runId));
  for (const e of extra) if (!seen.has(e.runId)) entries.push({ ...e, startedAt: "" });
  const out: RunSummary[] = [];
  for (const entry of entries) {
    const store = tryOpen(entry.target, entry.runId);
    if (!store) {
      out.push({
        runId: entry.runId,
        target: entry.target,
        startedAt: entry.startedAt,
        title: "(run folder missing)",
        lifecycle: "stopped",
        station: "understand",
        progress: 0,
        headline: "Run folder not found",
        openQuestions: 0,
        cards: { total: 0, committed: 0 },
        active: false,
        missing: true,
      });
      continue;
    }
    try {
      const state = store.loadState();
      const events = existsSync(store.eventsFile)
        ? readSnapshot(store.target, store.runId, now).sources.events
        : [];
      const proc = readProcess(store.dir, options.isAlive);
      const lifecycle = lifecycleOf(state, events, proc, now, options.staleMinutes);
      const stages = stageViews(state, events, lifecycle);
      const ids = Object.keys(state.cards);
      out.push({
        runId: store.runId,
        target: store.target,
        startedAt: state.startedAt,
        title: titleOf(readText(path.join(store.dir, "PROBLEM.md"))),
        lifecycle,
        station: state.station,
        progress: progressOf(stages, state, lifecycle),
        headline: headlineOf(currentStage(stages), state, lifecycle),
        openQuestions: state.questions.filter((q) => q.answer === undefined).length,
        cards: {
          total: ids.length,
          committed: ids.filter((id) => state.cards[id]?.status === "committed").length,
        },
        active: proc?.alive === true,
      });
    } catch {
      continue;
    }
  }
  return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** Runs in a target's `.factory/runs/`, newest first (for runs not in the index). */
export function runsIn(target: string): string[] {
  const dir = runsDir(target);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => existsSync(path.join(dir, name, "state.json")))
    .sort()
    .reverse();
}
