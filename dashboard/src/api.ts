// Types mirror the orchestrator's read-only HTTP API (src/status/server.ts).

export type StationName =
  | "understand"
  | "specify"
  | "plan"
  | "build"
  | "test"
  | "review"
  | "deploy"
  | "watch";

export const STATIONS: readonly StationName[] = [
  "understand",
  "specify",
  "plan",
  "build",
  "test",
  "review",
  "deploy",
  "watch",
];

export type PassTotal = { passing: number; total: number };

export type StatusSnapshot = {
  team: string;
  time: string;
  task: { index: number; total: number; title: string };
  station: StationName;
  tests: { passing: number; total: number; source: "gate" | "integration" | "none" };
  commits: number;
  costUsd: number;
  stuckOn: string;
  detail: {
    sealed?: PassTotal;
    regression?: PassTotal;
    perModel: { model: string; calls: number; tokens: number; r429: number; budgetLeft?: number }[];
    minutesPerStation: Partial<Record<StationName, number>>;
  };
};

export type Card = {
  id: string;
  title: string;
  status: string;
  station: StationName;
  model?: string;
  attempts: number;
};

export type Question = { id: string; text: string; station: StationName; askedAt: string };

export type TrendPoint = { ts: string; passing: number; total: number; source: "gate" | "integration" };

export type CostRow = { name: string; calls: number; tokensIn: number; tokensOut: number; minutes: number };

export type DashboardSnapshot = {
  status: StatusSnapshot;
  text: string;
  cards: Card[];
  questions: Question[];
  testTrend: TrendPoint[];
  cost: { totalUsd: number; byModel: CostRow[]; byStation: CostRow[] };
};

export type FactoryEvent = {
  ts: string;
  runId: string;
  station: StationName;
  cardId?: string;
  type: string;
  data: unknown;
};

export type ModelRow = {
  model: string;
  provider?: string;
  calls: number;
  tokens: number;
  r429: number;
  budgetLeft?: number;
};

/** Read-only fetcher: the dashboard only ever issues GET requests. */
export type Fetcher = (url: string) => Promise<unknown>;

export const defaultFetcher: Fetcher = async (url) => {
  const res = await fetch(url, { method: "GET", headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.json();
};

export const snapshotUrl = (): string => "/api/snapshot";
export const modelsUrl = (): string => "/api/models";
export const eventsUrl = (since?: string): string =>
  since ? `/api/events?since=${encodeURIComponent(since)}` : "/api/events";

export const getSnapshot = async (f: Fetcher): Promise<DashboardSnapshot> =>
  (await f(snapshotUrl())) as DashboardSnapshot;
export const getModels = async (f: Fetcher): Promise<ModelRow[]> =>
  (await f(modelsUrl())) as ModelRow[];
export const getEvents = async (f: Fetcher, since?: string): Promise<FactoryEvent[]> =>
  (await f(eventsUrl(since))) as FactoryEvent[];

export const formatUsd = (n: number): string => `$${n.toFixed(2)}`;
