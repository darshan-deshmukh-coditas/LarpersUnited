// Types and client for the factory's dashboard server (src/status/server.ts, run-view.ts, actions.ts).

export type StationName =
  "understand" | "specify" | "plan" | "build" | "test" | "review" | "deploy" | "watch";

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

export type Lifecycle = "not-started" | "running" | "waiting" | "done" | "failed" | "stopped" | "stalled";
export type StageStatus = "pending" | "active" | "done" | "failed" | "warn";
export type CardStatus = "queued" | "building" | "review" | "committed" | "parked" | "paused";

export type Stage = {
  id: StageId;
  n: number;
  label: string;
  word: StationName;
  plain: string;
  description: string;
  who: string;
  weight: number;
  status: StageStatus;
  events: number;
  firstTs?: string;
  lastTs?: string;
  last?: string;
};

export type RunSummary = {
  runId: string;
  target: string;
  startedAt: string;
  title: string;
  lifecycle: Lifecycle;
  station: StationName | "done";
  progress: number;
  headline: string;
  openQuestions: number;
  cards: { total: number; committed: number };
  missing?: boolean;
};

export type GateResult = {
  ts: string;
  gate: string;
  ok: boolean;
  headline?: string;
  ms?: number;
  passing?: number;
  total?: number;
};

export type FixOrigin = { stage: StageId | "unknown"; ts: string; criteria: string[] };

export type CardRow = {
  id: string;
  title: string;
  kind: "build" | "fix" | "setup" | "unknown";
  status: CardStatus;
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
  updatedAt?: string;
  /** What a building or review card is doing right now ("Attempt 2 started on glm-5.3"). */
  doing?: string;
};

/** The run's live status line (src/status/activity.ts). */
export type Activity = {
  state: "working" | "waiting" | "stopped" | "done" | "idle";
  agent?: string;
  model?: string;
  cardId?: string;
  step?: string;
  inFlight: number;
  since?: string;
  sinceSeconds?: number;
  question?: string;
  reason?: string;
  lastEventAt?: string;
  lastEventType?: string;
  lastActivitySeconds?: number;
};

export type FileChange = { path: string; added: number; removed: number };
export type CommitView = { sha: string; short: string; subject: string; at: string; files: FileChange[] };
/** A card's commit as a pull-request card. */
export type CardOutput = CommitView & { patch: string; truncated: boolean };
/** What a run produced: its branch, the commits on it and the run folder's files. */
export type RunOutput = {
  branch: string;
  exists: boolean;
  base?: string;
  merged: boolean;
  commits: CommitView[];
  files: FileChange[];
  artifacts: { name: string; path: string; bytes: number }[];
};

export type QuestionView = {
  id: string;
  station: StationName;
  cardId?: string;
  reason: "spec-conflict" | "ladder-exhausted" | "missing-secret";
  help: string;
  text: string;
  askedAt: string;
  answer?: string;
  answeredAt?: string;
  blocks: string[];
  open: boolean;
};

export type Criterion = { id: string; text: string; done: boolean; reason: string; cards: string[] };

export type UsageRow = {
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
};

export type ReviewNote = {
  cardId?: string;
  reviewer?: string;
  severity?: string;
  message: string;
  file?: string;
  line?: number;
};

export type RunDetail = {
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
  process?: { pid: number; mode: string; startedAt: string; alive: boolean };
  activity: Activity;
  headline: string;
  progress: number;
  stage?: StageId;
  stages: Stage[];
  clock: {
    startedAt: string;
    elapsedMinutes: number;
    windowMinutes?: number;
    share?: number;
    phase: "normal" | "focus" | "freeze";
    focusAt: number;
    freezeAt: number;
  };
  kpis: {
    cards: Record<CardStatus, number> & { total: number };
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
  criteria: Criterion[];
  cards: CardRow[];
  questions: QuestionView[];
  rollbacks: { ts: string; station: string; data: unknown }[];
  fixes: { cardId: string; title: string; status: string; origin: FixOrigin }[];
  loops: { ts: string; round?: number; why?: string }[];
  services?: { potato?: string; sunset?: string; notes?: string[] };
  preview?: { url?: string; commit?: string; tag?: string; promoted: boolean; rolledBack: boolean };
  usage: { byModel: UsageRow[]; byStation: UsageRow[]; byProvider: UsageRow[] };
  minutesPerStation: Partial<Record<StationName, number>>;
  testTrend: { ts: string; passing: number; total: number; source: string }[];
  notes: ReviewNote[];
  reportExists: boolean;
  logs: { name: string; bytes: number }[];
};

export type FactoryEvent = {
  ts: string;
  runId: string;
  station: StationName;
  cardId?: string;
  type: string;
  data: unknown;
};

export type Finding = {
  reviewer?: string;
  severity?: string;
  ruleId?: string;
  file?: string;
  line?: number;
  message: string;
};

export type CardDetail = {
  card?: {
    id: string;
    title: string;
    kind: string;
    criteria: string[];
    layers: string[];
    allowedFiles: string[];
    targetSymbols: string[];
    nearestPattern?: string;
    ruleIds: string[];
    testCommand: string;
    dependsOn: string[];
    priority: number;
    contextTier: string;
  };
  row: CardRow;
  state?: {
    status: CardStatus;
    attempts: number;
    startCommit?: string;
    model?: string;
    parkedReason?: string;
  };
  attempts: {
    attempt: number;
    rung?: number;
    model?: string;
    withNotes?: boolean;
    gates: GateResult[];
    note?: string;
    outcome: "running" | "failed" | "committed" | "parked";
    startedAt?: string;
  }[];
  gates: GateResult[];
  events: FactoryEvent[];
  reviews: {
    file: string;
    reviewer: string;
    agent?: string;
    model?: string;
    status?: string;
    why?: string;
    findings: Finding[];
    dropped: Finding[];
  }[];
  envelopes: {
    file: string;
    agent?: string;
    model?: string;
    station?: string;
    status?: string;
    why?: string;
    files: string[];
  }[];
  calls: {
    ts?: string;
    station: string;
    model: string;
    provider?: string;
    tokensIn: number;
    tokensOut: number;
    ms: number;
    status: string;
  }[];
  notes: ReviewNote[];
  questions: QuestionView[];
  output?: CardOutput;
};

export type SpecView = { exists: boolean; markdown: string; criteria: Criterion[] };
export type ReportView = { written: boolean; markdown: string };
export type LogView = { name: string; text: string; truncated: boolean };

/** GET a URL and return its JSON. */
export type Fetcher = (url: string) => Promise<unknown>;
/** POST JSON to an action route and return its JSON (throws with the server's message). */
export type Poster = (url: string, body: unknown) => Promise<unknown>;

async function errorOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // not JSON
  }
  return `${res.status} ${res.statusText}`;
}

export const defaultFetcher: Fetcher = async (url) => {
  const res = await fetch(url, { method: "GET", headers: { Accept: "application/json" } });
  if (!res.ok) throw new HttpError(res.status, await errorOf(res));
  return res.json();
};

export const defaultPoster: Poster = async (url, body) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new HttpError(res.status, await errorOf(res));
  return res.json();
};

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const q = (runId: string | undefined, extra: Record<string, string> = {}): string => {
  const params = new URLSearchParams({ ...(runId ? { run: runId } : {}), ...extra });
  const s = params.toString();
  return s ? `?${s}` : "";
};

export const urls = {
  runs: () => "/api/runs",
  board: () => "/api/board",
  run: (runId?: string) => `/api/run${q(runId)}`,
  events: (runId?: string, since?: string) => `/api/events${q(runId, since ? { since } : {})}`,
  card: (runId: string | undefined, cardId: string) => `/api/cards/${encodeURIComponent(cardId)}${q(runId)}`,
  spec: (runId?: string) => `/api/spec${q(runId)}`,
  output: (runId: string) => `/api/output${q(runId)}`,
  commit: (runId: string, sha: string) => `/api/commits/${encodeURIComponent(sha)}${q(runId)}`,
  report: (runId?: string) => `/api/report${q(runId)}`,
  log: (runId: string | undefined, name: string) => `/api/logs/${encodeURIComponent(name)}${q(runId)}`,
  startRun: () => "/api/runs",
  answer: (runId: string) => `/api/runs/${encodeURIComponent(runId)}/answer`,
  merge: (runId: string) => `/api/runs/${encodeURIComponent(runId)}/merge`,
  resume: (runId: string) => `/api/runs/${encodeURIComponent(runId)}/resume`,
  stop: (runId: string) => `/api/runs/${encodeURIComponent(runId)}/stop`,
};

export const formatUsd = (n: number): string => `$${n.toFixed(2)}`;

export function formatMinutes(min: number): string {
  if (min < 1) return `${Math.round(min * 60)}s`;
  if (min < 60) return `${Math.floor(min)}m`;
  return `${Math.floor(min / 60)}h ${String(Math.floor(min % 60)).padStart(2, "0")}m`;
}

export function formatTime(ts: string | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** "12 s", "3 min 05 s", "2 h 10 min". */
export function formatSeconds(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min`;
}

export const formatNumber = (n: number): string =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 10_000
      ? `${(n / 1000).toFixed(1)}k`
      : n.toLocaleString();
