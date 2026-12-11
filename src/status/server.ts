/**
 * The dashboard API (M13, spec §6 "control screen", cut-3): a read-only HTTP server on
 * `localhost:4317`.
 *
 * GET only: `/api/snapshot`, `/api/events?since=` and `/api/models`, plus the built
 * `dashboard/dist`. Every other method is 405; there is no route that writes. Data comes from
 * read-only SQLite connections and files, never from a model. `dashboard.enabled: false` (cut-3)
 * starts nothing; `status.md` and `factory status` work without it.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { FACTORY_ROOT, type Config } from "../core/config.js";
import { RunStore } from "../core/run-store.js";
import type { FactoryEvent, StationName } from "../core/schemas.js";
import { Budgets, DEFAULT_BUDGETS_FILE } from "../router/budgets.js";
import { DEFAULT_MODELS_FILE, loadModels } from "../router/models.js";
import { openReadOnly } from "./events.js";
import { renderStatus } from "./render.js";
import { openQuestions, readSnapshot, testRun, type StatusSnapshot } from "./snapshot.js";

export const DEFAULT_DIST_DIR = path.join(FACTORY_ROOT, "dashboard", "dist");

export interface DashboardSnapshot {
  status: StatusSnapshot;
  text: string;
  cards: { id: string; title: string; status: string; station: StationName; model?: string; attempts: number }[];
  questions: { id: string; text: string; station: StationName; askedAt: string }[];
  testTrend: { ts: string; passing: number; total: number; source: "gate" | "integration" }[];
  cost: {
    totalUsd: number;
    byModel: { name: string; calls: number; tokensIn: number; tokensOut: number; minutes: number }[];
    byStation: { name: string; calls: number; tokensIn: number; tokensOut: number; minutes: number }[];
  };
}

export interface ModelRow {
  model: string;
  provider?: string;
  calls: number;
  tokens: number;
  r429: number;
  budgetLeft?: number;
}

export interface ServerOptions {
  target: string;
  runId: string;
  /** Default 4317. 0 picks a free port (tests). */
  port?: number;
  team?: string;
  distDir?: string;
  modelsFile?: string;
  budgetsFile?: string;
  now?: () => Date;
}

/** Requests left today per provider, from `models.yaml` and the router's budget file. */
export function budgetLeft(modelsFile = DEFAULT_MODELS_FILE, budgetsFile = DEFAULT_BUDGETS_FILE): Record<string, number> {
  try {
    const registry = loadModels(modelsFile);
    const budgets = new Budgets(new Map([...registry.providers].map(([name, p]) => [name, p])), {
      ...(existsSync(budgetsFile) ? { file: budgetsFile } : {}),
    });
    return Object.fromEntries([...registry.providers.keys()].map((name) => [name, budgets.remainingRpd(name)]));
  } catch {
    return {};
  }
}

function cardStation(status: string, runStation: StationName): StationName {
  switch (status) {
    case "queued":
      return "plan";
    case "review":
      return "review";
    case "committed":
      return runStation === "deploy" || runStation === "watch" ? runStation : "test";
    default:
      return "build";
  }
}

export function dashboardSnapshot(options: ServerOptions): DashboardSnapshot {
  const now = options.now?.() ?? new Date();
  const left = budgetLeft(options.modelsFile, options.budgetsFile);
  const { snapshot, sources } = readSnapshot(options.target, options.runId, now, {
    budgetLeft: left,
    ...(options.team === undefined ? {} : { team: options.team }),
  });
  const { state, events, cost, cards } = sources;
  const toRow = (r: (typeof cost.byModel)[number]) => ({
    name: r.name,
    calls: r.calls,
    tokensIn: r.tokensIn,
    tokensOut: r.tokensOut,
    minutes: r.ms / 60_000,
  });
  return {
    status: snapshot,
    text: renderStatus(snapshot),
    cards: Object.entries(state.cards).map(([id, card]) => ({
      id,
      title: cards.get(id)?.title ?? id,
      status: card.status,
      station: cardStation(card.status, snapshot.station),
      ...(card.model === undefined ? {} : { model: card.model }),
      attempts: card.attempts,
    })),
    questions: openQuestions(state).map((q) => ({ id: q.id, text: q.text, station: q.station, askedAt: q.askedAt })),
    testTrend: events.flatMap((e) => {
      const run = testRun(e);
      return run ? [{ ts: e.ts, ...run }] : [];
    }),
    cost: { totalUsd: cost.total.costUsd, byModel: cost.byModel.map(toRow), byStation: cost.byStation.map(toRow) },
  };
}

export function modelRows(options: ServerOptions): ModelRow[] {
  const left = budgetLeft(options.modelsFile, options.budgetsFile);
  const { sources } = readSnapshot(options.target, options.runId, options.now?.() ?? new Date(), {});
  return sources.cost.byModel.map((m) => {
    const budget = m.provider === undefined ? undefined : left[m.provider];
    return {
      model: m.name,
      ...(m.provider === undefined ? {} : { provider: m.provider }),
      calls: m.calls,
      tokens: m.tokensIn + m.tokensOut,
      r429: m.r429,
      ...(budget === undefined ? {} : { budgetLeft: budget }),
    };
  });
}

/** Events strictly after `since` (all when absent), through a read-only connection. */
export function eventsSince(store: RunStore, since: string | null): FactoryEvent[] {
  if (!existsSync(store.eventsFile)) return [];
  const reader = openReadOnly(store.eventsFile);
  try {
    const from = since && !Number.isNaN(Date.parse(since)) ? since : "1970-01-01T00:00:00.000Z";
    return reader.since(from).slice(-500);
  } finally {
    reader.close();
  }
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function send(res: ServerResponse, status: number, body: string | Buffer, type = "application/json"): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function serveStatic(res: ServerResponse, distDir: string, urlPath: string): void {
  const relative = decodeURIComponent(urlPath === "/" ? "/index.html" : urlPath);
  const file = path.resolve(distDir, `.${relative}`);
  if (!file.startsWith(path.resolve(distDir) + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    if (existsSync(path.join(distDir, "index.html")) && !relative.startsWith("/api/")) {
      send(res, 200, readFileSync(path.join(distDir, "index.html")), TYPES[".html"]);
      return;
    }
    send(res, 404, JSON.stringify({ error: "not found (is dashboard/dist built?)" }));
    return;
  }
  send(res, 200, readFileSync(file), TYPES[path.extname(file)] ?? "application/octet-stream");
}

export function handler(options: ServerOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const store = RunStore.open(options.target, options.runId);
  const distDir = options.distDir ?? DEFAULT_DIST_DIR;
  return (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("allow", "GET, HEAD");
      send(res, 405, JSON.stringify({ error: "read-only: GET only" }));
      return;
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      switch (url.pathname) {
        case "/api/snapshot":
          send(res, 200, JSON.stringify(dashboardSnapshot(options)));
          return;
        case "/api/events":
          send(res, 200, JSON.stringify(eventsSince(store, url.searchParams.get("since"))));
          return;
        case "/api/models":
          send(res, 200, JSON.stringify(modelRows(options)));
          return;
        default:
          if (url.pathname.startsWith("/api/")) send(res, 404, JSON.stringify({ error: "no such route" }));
          else serveStatic(res, distDir, url.pathname);
      }
    } catch (error) {
      send(res, 500, JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  };
}

export interface DashboardServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

/** Listen on `localhost:<port>` (default 4317). */
export async function startDashboard(options: ServerOptions): Promise<DashboardServer> {
  const server = createServer(handler(options));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 4317, "127.0.0.1", () => {
      resolve();
    });
  });
  return {
    server,
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** cut-3 switch: start the dashboard only when `dashboard.enabled`. `run`/`resume` call this (M14 wires it). */
export async function maybeStartDashboard(
  ctx: { store: RunStore; config: Config },
  options: Partial<ServerOptions> = {},
): Promise<DashboardServer | undefined> {
  const settings = ctx.config.factory.dashboard;
  if (!settings.enabled) return undefined;
  return startDashboard({
    target: ctx.store.target,
    runId: ctx.store.runId,
    port: settings.port,
    team: ctx.config.factory.team,
    ...options,
  });
}
