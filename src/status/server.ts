/**
 * The dashboard server (M13, spec §6 "control screen"): the factory's home screen on
 * `127.0.0.1:4317`.
 *
 * GET routes only read: files, the run index and read-only SQLite connections, never a model
 * ("honest numbers"), and they never write. They serve every run the factory knows (`?run=<id>`),
 * so one long-lived server (`npm run dashboard`, src/status/home.ts) follows all of them.
 *
 * Three POST routes act, the same way the CLI does (src/status/actions.ts): start a run, answer a
 * question, resume a run. They accept JSON from the local page only (Host and Origin are checked)
 * and validate their input with zod. Every other method is 405. `dashboard.enabled: false` (cut-3)
 * starts nothing during a run; `status.md` and `factory status` work without it.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { FACTORY_ROOT, type Config } from "../core/config.js";
import { RunIndex } from "../core/run-index.js";
import { startAutoAnswer, type AutoAnswerSettings } from "./auto-answer.js";
import { RunStore } from "../core/run-store.js";
import type { FactoryEvent, StationName } from "../core/schemas.js";
import { Budgets, DEFAULT_BUDGETS_FILE } from "../router/budgets.js";
import { DEFAULT_MODELS_FILE, loadModels } from "../router/models.js";
import {
  ActionError,
  DEFAULT_CLI,
  answerAndResume,
  nodeLauncher,
  resume,
  startRun,
  resolveRunTarget,
  stop,
  type ActionDeps,
  type Launcher,
} from "./actions.js";
import { mergeRun } from "./merge.js";
import { openReadOnly } from "./events.js";
import { cardOutput, runOutput } from "./output.js";
import { renderStatus } from "./render.js";
import {
  STAGES,
  cardDetail,
  listRuns,
  logTail,
  questionViews,
  readEnvelopes,
  readProcess,
  reportView,
  runDetail,
  runsIn,
  specView,
  tryOpen,
  type CardRow,
  type RunSummary,
  type ViewOptions,
} from "./run-view.js";
import { openQuestions, readSnapshot, testRun, type StatusSnapshot } from "./snapshot.js";
import {
  createTasksApi,
  isTasksRoute,
  routeTasks,
  type TasksApi,
  type TasksOptions,
} from "../tasks/index.js";

export const DEFAULT_DIST_DIR = path.join(FACTORY_ROOT, "dashboard", "dist");
export const DEFAULT_PORT = 4317;

export interface DashboardSnapshot {
  status: StatusSnapshot;
  text: string;
  cards: {
    id: string;
    title: string;
    status: string;
    station: StationName;
    model?: string;
    attempts: number;
  }[];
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
  /** The default run's target (a server started during a run). Optional for the home server. */
  target?: string;
  /** The default run. Without one, the newest run in the index is the default. */
  runId?: string;
  /** Default 4317. 0 picks a free port (tests). */
  port?: number;
  team?: string;
  distDir?: string;
  modelsFile?: string;
  budgetsFile?: string;
  /** The run index (`<factory>/var/runs.json`). */
  indexFile?: string;
  /** Starts the pipeline process (default: detached `node dist/cli.js resume ...`). */
  launcher?: Launcher;
  /** The run window for new runs (`factory.run.windowMinutes`). */
  windowMinutes?: number;
  focusAt?: number;
  freezeAt?: number;
  isAlive?: (pid: number) => boolean;
  /** Ends a run process tree (default: taskkill /T on Windows). */
  killer?: (pid: number) => void;
  now?: () => Date;
  /** Projects and task queues (src/tasks). The dispatcher timer runs only when this is set (the home server). */
  tasks?: TasksOptions;
  /** Unattended auto-answer watcher (status/auto-answer.ts); started only when given and on. */
  autoAnswer?: AutoAnswerSettings;
}

/** Requests left today per provider, from `models.yaml` and the router's budget file. */
export function budgetLeft(
  modelsFile = DEFAULT_MODELS_FILE,
  budgetsFile = DEFAULT_BUDGETS_FILE,
): Record<string, number> {
  try {
    const registry = loadModels(modelsFile);
    const budgets = new Budgets(new Map([...registry.providers].map(([name, p]) => [name, p])), {
      ...(existsSync(budgetsFile) ? { file: budgetsFile } : {}),
    });
    return Object.fromEntries(
      [...registry.providers.keys()].map((name) => [name, budgets.remainingRpd(name)]),
    );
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

type RunOptions = ServerOptions & { target: string; runId: string };

export function dashboardSnapshot(options: RunOptions): DashboardSnapshot {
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
    questions: openQuestions(state).map((q) => ({
      id: q.id,
      text: q.text,
      station: q.station,
      askedAt: q.askedAt,
    })),
    testTrend: events.flatMap((e) => {
      const run = testRun(e);
      return run ? [{ ts: e.ts, ...run }] : [];
    }),
    cost: {
      totalUsd: cost.total.costUsd,
      byModel: cost.byModel.map(toRow),
      byStation: cost.byStation.map(toRow),
    },
  };
}

export function modelRows(options: RunOptions): ModelRow[] {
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
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
  });
  res.end(body);
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  send(res, status, JSON.stringify(value));
}

function serveStatic(res: ServerResponse, distDir: string, urlPath: string): void {
  let relative: string;
  try {
    relative = decodeURIComponent(urlPath === "/" ? "/index.html" : urlPath);
  } catch {
    sendJson(res, 400, { error: "bad path" });
    return;
  }
  const file = path.resolve(distDir, `.${relative}`);
  if (!file.startsWith(path.resolve(distDir) + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    if (existsSync(path.join(distDir, "index.html"))) {
      send(res, 200, readFileSync(path.join(distDir, "index.html")), TYPES[".html"]);
      return;
    }
    sendJson(res, 404, { error: "not found (is dashboard/dist built? cd dashboard && npm run build)" });
    return;
  }
  send(res, 200, readFileSync(file), TYPES[path.extname(file)] ?? "application/octet-stream");
}

function viewOptions(options: ServerOptions): ViewOptions {
  return {
    now: options.now?.() ?? new Date(),
    ...(options.team === undefined ? {} : { team: options.team }),
    ...(options.focusAt === undefined ? {} : { focusAt: options.focusAt }),
    ...(options.freezeAt === undefined ? {} : { freezeAt: options.freezeAt }),
    ...(options.isAlive === undefined ? {} : { isAlive: options.isAlive }),
  };
}

/** Same project folder: paths compared without case on Windows and without trailing slashes. */
export function sameTarget(a: string, b: string): boolean {
  const norm = (p: string) => {
    let full = path.resolve(p);
    try {
      full = realpathSync.native(full); // the run store keeps the real path (no 8.3 short names)
    } catch {
      /* a folder that is gone: compare as written */
    }
    const r = full.replace(/[\\/]+$/, "");
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

export const BOARD_MAX_RUNS = 8;

export interface BoardView {
  /** The runs on the board: every active or unfinished run, then the newest finished ones, at most 8. */
  runs: RunSummary[];
  cards: (CardRow & { runId: string })[];
}

/**
 * What a run's card rows depend on, cheaply: when its state and event files last changed, and whether its
 * process is alive (a process that dies changes no file, but its cards stop "working").
 */
function runSignature(store: RunStore, isAlive?: (pid: number) => boolean): string {
  const stamp = (file: string): string => {
    try {
      const info = statSync(file);
      return `${String(info.mtimeMs)}:${String(info.size)}`;
    } catch {
      return "-";
    }
  };
  const alive = readProcess(store.dir, isAlive)?.alive === true;
  return [
    stamp(path.join(store.dir, "state.json")),
    stamp(store.eventsFile),
    stamp(`${store.eventsFile}-wal`),
    stamp(path.join(store.dir, "logs", "process.json")),
    alive ? "alive" : "idle",
  ].join("|");
}

/** The last card rows built for a run, reused while its signature is unchanged (/api/board took ~5 s with 4 runs). */
const boardCardCache = new Map<string, { signature: string; cards: CardRow[] }>();

/** One board across runs (Multica-style): every card of the runs worth watching, tagged with its run. */
export function boardView(options: ServerOptions): BoardView {
  const all = listRuns(options.indexFile, extraRuns(options), viewOptions(options)).filter((r) => !r.missing);
  const live = all.filter((r) => r.active || (r.lifecycle !== "done" && r.lifecycle !== "stopped"));
  const rest = all.filter((r) => !live.includes(r));
  const runs = [...live, ...rest].slice(0, BOARD_MAX_RUNS);
  const cards: BoardView["cards"] = [];
  for (const run of runs) {
    const store = tryOpen(run.target, run.runId);
    if (!store) continue;
    try {
      const key = `${store.target}|${run.runId}`;
      const signature = runSignature(store, options.isAlive);
      let entry = boardCardCache.get(key);
      if (entry?.signature !== signature) {
        entry = { signature, cards: runDetail(store, viewOptions(options)).cards };
        boardCardCache.set(key, entry);
      }
      for (const card of entry.cards) cards.push({ ...card, runId: run.runId });
    } catch {
      /* a run folder mid-write: show it next poll */
    }
  }
  return { runs, cards };
}

/** Runs the server knows outside the index: its own run, or every run in its target. */
function extraRuns(options: ServerOptions): { target: string; runId: string }[] {
  const target = options.target;
  if (target === undefined) return [];
  return options.runId !== undefined
    ? [{ target, runId: options.runId }]
    : runsIn(target).map((runId) => ({ target, runId }));
}

/** The run a request is about: `?run=<id>` (index, then the server's target), else the default. */
function resolveRun(options: ServerOptions, requested: string | null): RunStore | undefined {
  const id =
    requested ??
    options.runId ??
    listRuns(options.indexFile, extraRuns(options), viewOptions(options)).find((r) => !r.missing)?.runId;
  if (!id) return undefined;
  if (options.runId === id && options.target !== undefined) return tryOpen(options.target, id);
  let entry: { target: string } | undefined;
  try {
    entry = new RunIndex(options.indexFile).find(id);
  } catch {
    entry = undefined;
  }
  if (entry) return tryOpen(entry.target, id);
  return options.target === undefined ? undefined : tryOpen(options.target, id);
}

const MAX_BODY = 512 * 1024;

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new ActionError(413, "request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (text.trim() === "") {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text) as unknown);
      } catch {
        reject(new ActionError(400, "body is not valid JSON"));
      }
    });
    req.on("error", reject);
  });
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Writes are for the local page only: Host must be a loopback name (DNS rebinding); Origin, when
 * sent, must be that same loopback origin (cross-site forms and fetches); the body must be JSON (a
 * cross-origin JSON POST needs a CORS preflight, which this server never grants).
 */
export function checkWriteRequest(req: IncomingMessage): string | undefined {
  const host = req.headers.host ?? "";
  const hostName = host.replace(/:\d+$/, "");
  if (!LOCAL_HOSTS.has(hostName)) return `refused: Host ${host || "(none)"} is not local`;
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let ok = false;
    try {
      const url = new URL(origin);
      ok = (url.protocol === "http:" || url.protocol === "https:") && url.host === host;
    } catch {
      ok = false;
    }
    if (!ok) return `refused: cross-origin request from ${origin}`;
  }
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") return "refused: cross-site request";
  if (!(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    return "refused: content-type must be application/json";
  }
  return undefined;
}

async function handlePost(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  options: ServerOptions,
): Promise<void> {
  const isRunsRoute = url.pathname === "/api/runs";
  const match = /^\/api\/runs\/([A-Za-z0-9._-]+)\/(answer|resume|stop|merge)$/.exec(url.pathname);
  if (!isRunsRoute && !match) {
    res.setHeader("allow", "GET, HEAD");
    sendJson(res, 405, { error: "no write action here" });
    return;
  }
  const refused = checkWriteRequest(req);
  if (refused) {
    sendJson(res, 403, { error: refused });
    return;
  }
  const deps: ActionDeps = {
    launcher: options.launcher ?? nodeLauncher(),
    ...(options.indexFile === undefined ? {} : { indexFile: options.indexFile }),
    ...(options.windowMinutes === undefined ? {} : { windowMinutes: options.windowMinutes }),
    ...(options.isAlive === undefined ? {} : { isAlive: options.isAlive }),
    ...(options.killer === undefined ? {} : { killer: options.killer }),
    ...(options.now === undefined ? {} : { now: options.now }),
  };
  let body = await readBody(req);
  // A GitHub link as the target: clone/refresh it first, so the busy check and the run use its folder.
  if (isRunsRoute) {
    try {
      body = await resolveRunTarget(body);
    } catch (error) {
      if (error instanceof ActionError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      throw error;
    }
  }
  // Build hooks are process-global, so each run gets its own process: many runs can go at once (the
  // Multica-style board shows them side by side). Two runs on the SAME project would fight over its git
  // index and worktrees, so only that is refused.
  const active = listRuns(options.indexFile, extraRuns(options), viewOptions(options)).filter(
    (r) => r.active,
  );
  const busyOn = (target: unknown): RunSummary | undefined =>
    typeof target === "string" ? active.find((r) => sameTarget(r.target, target)) : undefined;
  const requestedTarget =
    body !== null && typeof body === "object" ? (body as { target?: unknown }).target : undefined;
  const busy = busyOn(requestedTarget);
  if (isRunsRoute && busy) {
    sendJson(res, 409, {
      error: `A run is already in progress on this project (${busy.runId}). Wait for it to finish, or open it to follow along.`,
    });
    return;
  }
  if (isRunsRoute) {
    sendJson(res, 201, startRun(body, deps));
    return;
  }
  const [, runId, action] = match as RegExpExecArray;
  const store = resolveRun(options, runId ?? null);
  if (!store) {
    sendJson(res, 404, { error: `unknown run ${runId ?? ""}` });
    return;
  }
  if (action === "answer") {
    const other = active.find((r) => r.runId !== store.runId && sameTarget(r.target, store.target));
    sendJson(
      res,
      200,
      answerAndResume(store, body, deps, () =>
        other === undefined ? undefined : `Another run is in progress on this project (${other.runId}).`,
      ),
    );
    return;
  }
  if (action === "stop") {
    sendJson(res, 202, stop(store, deps));
    return;
  }
  if (action === "merge") {
    sendJson(res, 200, mergeRun(store, deps.isAlive));
    return;
  }
  const detail = runDetail(store, viewOptions(options));
  const other = active.find((r) => r.runId !== store.runId && sameTarget(r.target, store.target));
  if (other) {
    sendJson(res, 409, {
      error: `Another run is in progress on this project (${other.runId}); resume this one when it finishes.`,
    });
    return;
  }
  if (detail.lifecycle === "running" || detail.lifecycle === "done") {
    sendJson(res, 409, { error: `run ${store.runId} is ${detail.lifecycle}; nothing to resume` });
    return;
  }
  sendJson(res, 202, resume(store, body, deps));
}

function handleGet(res: ServerResponse, url: URL, options: ServerOptions, distDir: string): void {
  const p = url.pathname;
  if (!p.startsWith("/api/")) {
    serveStatic(res, distDir, p);
    return;
  }
  if (p === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      factoryBuilt: existsSync(DEFAULT_CLI),
      defaultRun: options.runId ?? null,
    });
    return;
  }
  if (p === "/api/runs") {
    sendJson(res, 200, listRuns(options.indexFile, extraRuns(options), viewOptions(options)));
    return;
  }
  if (p === "/api/board") {
    sendJson(res, 200, boardView(options));
    return;
  }
  if (p === "/api/stages") {
    sendJson(res, 200, STAGES);
    return;
  }
  const requested = url.searchParams.get("run") ?? url.searchParams.get("runId");
  const store = resolveRun(options, requested);
  if (!store) {
    if (requested) sendJson(res, 404, { error: `unknown run ${requested}` });
    else if (p === "/api/events" || p === "/api/models" || p === "/api/questions") sendJson(res, 200, []);
    else sendJson(res, 404, { error: "no runs yet", noRuns: true });
    return;
  }
  const scoped: RunOptions = { ...options, target: store.target, runId: store.runId };
  const view = viewOptions(scoped);
  switch (p) {
    case "/api/snapshot":
      sendJson(res, 200, dashboardSnapshot(scoped));
      return;
    case "/api/events":
      sendJson(res, 200, eventsSince(store, url.searchParams.get("since")));
      return;
    case "/api/models":
      sendJson(res, 200, modelRows(scoped));
      return;
    case "/api/run":
      sendJson(
        res,
        200,
        runDetail(store, { ...view, budgetLeft: budgetLeft(options.modelsFile, options.budgetsFile) }),
      );
      return;
    case "/api/spec":
      sendJson(res, 200, specView(store));
      return;
    case "/api/report":
      sendJson(res, 200, reportView(store, view));
      return;
    case "/api/questions":
      sendJson(res, 200, questionViews(store.loadState()));
      return;
    case "/api/envelopes":
      sendJson(res, 200, readEnvelopes(store.dir));
      return;
    case "/api/output":
      // What the run produced: its branch `factory/<runId>`, the commits on it, the run folder's files.
      sendJson(res, 200, runOutput(store.target, store.runId, store.dir));
      return;
    default:
      break;
  }
  const commit = /^\/api\/commits\/([0-9a-fA-F]{4,40})$/.exec(p);
  if (commit?.[1]) {
    // One commit of this run's branch with its patch. Only commits the run produced are served.
    const wanted = commit[1].toLowerCase();
    const known = runOutput(store.target, store.runId, store.dir).commits.some((c) =>
      c.sha.startsWith(wanted),
    );
    const detail = known ? cardOutput(store.target, wanted) : undefined;
    if (detail) sendJson(res, 200, detail);
    else sendJson(res, 404, { error: "no such commit on this run's branch" });
    return;
  }
  const card = /^\/api\/cards\/([^/]+)$/.exec(p);
  if (card?.[1]) {
    const detail = cardDetail(store, decodeURIComponent(card[1]));
    if (detail) sendJson(res, 200, detail);
    else sendJson(res, 404, { error: "no such card" });
    return;
  }
  const log = /^\/api\/logs\/([^/]+)$/.exec(p);
  if (log?.[1]) {
    const tail = logTail(store, decodeURIComponent(log[1]));
    if (tail) sendJson(res, 200, tail);
    else sendJson(res, 404, { error: "no such log" });
    return;
  }
  sendJson(res, 404, { error: "no such route" });
}

/** One task-queue runtime (store + dispatcher) per server options object. */
const tasksRuntimes = new WeakMap<ServerOptions, TasksApi>();
function tasksApi(options: ServerOptions): TasksApi {
  let api = tasksRuntimes.get(options);
  if (!api) {
    api = createTasksApi(options.tasks ?? {}, {
      launcher: options.launcher ?? nodeLauncher(),
      ...(options.indexFile === undefined ? {} : { indexFile: options.indexFile }),
      ...(options.windowMinutes === undefined ? {} : { windowMinutes: options.windowMinutes }),
      ...(options.isAlive === undefined ? {} : { isAlive: options.isAlive }),
      ...(options.now === undefined ? {} : { now: options.now }),
      // With the real launcher, wait for `npm run build` instead of failing every queued task.
      ...(options.launcher === undefined
        ? {
            notReady: () =>
              existsSync(DEFAULT_CLI)
                ? undefined
                : `The factory is not built (${DEFAULT_CLI} is missing); run "npm run build".`,
          }
        : {}),
    });
    tasksRuntimes.set(options, api);
  }
  return api;
}

/** /api/projects and /api/tasks/* (src/tasks/routes.ts); POSTs get the same local-only checks as runs. */
async function handleTasks(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  options: ServerOptions,
): Promise<void> {
  const method = req.method ?? "GET";
  let body: unknown = {};
  if (method === "POST") {
    const refused = checkWriteRequest(req);
    if (refused) {
      sendJson(res, 403, { error: refused });
      return;
    }
    body = await readBody(req);
  }
  const result = await routeTasks(method, url.pathname, body, tasksApi(options));
  if (result) sendJson(res, result.status, result.body);
  else sendJson(res, 404, { error: "no such route" });
}

export function handler(options: ServerOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const distDir = options.distDir ?? DEFAULT_DIST_DIR;
  return (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const fail = (error: unknown): void => {
      if (res.headersSent) return;
      if (error instanceof ActionError) sendJson(res, error.status, { error: error.message });
      else sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
    };
    if (isTasksRoute(url.pathname)) {
      handleTasks(req, res, url, options).catch(fail);
      return;
    }
    if (req.method === "POST") {
      handlePost(req, res, url, options).catch(fail);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("allow", "GET, HEAD, POST");
      sendJson(res, 405, { error: "only GET, and POST to an action route" });
      return;
    }
    try {
      handleGet(res, url, options, distDir);
    } catch (error) {
      fail(error);
    }
  };
}

export interface DashboardServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

/** Listen on `127.0.0.1:<port>` (default 4317). Loopback only. */
export async function startDashboard(options: ServerOptions): Promise<DashboardServer> {
  const server = createServer(handler(options));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? DEFAULT_PORT, "127.0.0.1", () => {
      resolve();
    });
  });
  // The task dispatcher ticks on a timer only on a server given `tasks` (the home server).
  const dispatcher = options.tasks ? tasksApi(options).dispatcher : undefined;
  const tickMs = options.tasks?.tickMs ?? 5000;
  if (dispatcher && tickMs > 0) {
    dispatcher.start(tickMs);
    void dispatcher.tick();
  }
  const watcher = options.autoAnswer
    ? startAutoAnswer(options.autoAnswer, {
        ...(options.indexFile === undefined ? {} : { indexFile: options.indexFile }),
        actions: {
          launcher: options.launcher ?? nodeLauncher(),
          ...(options.indexFile === undefined ? {} : { indexFile: options.indexFile }),
          ...(options.isAlive === undefined ? {} : { isAlive: options.isAlive }),
        },
        busy: (store) => {
          const other = listRuns(options.indexFile, extraRuns(options), viewOptions(options)).find(
            (r) => r.active && r.runId !== store.runId && sameTarget(r.target, store.target),
          );
          return other === undefined
            ? undefined
            : `Another run is in progress on this project (${other.runId}).`;
        },
      })
    : undefined;
  return {
    server,
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        dispatcher?.stop();
        watcher?.stop();
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/**
 * cut-3 switch: start the dashboard only when `dashboard.enabled`. `run`/`resume` call this. When
 * the home server (`npm run dashboard`) already holds the port, it already shows every run in the
 * index, this one included, so nothing more is started.
 */
export async function maybeStartDashboard(
  ctx: { store: RunStore; config: Config },
  options: Partial<ServerOptions> = {},
): Promise<DashboardServer | undefined> {
  const settings = ctx.config.factory.dashboard;
  if (!settings.enabled) return undefined;
  try {
    return await startDashboard({
      target: ctx.store.target,
      runId: ctx.store.runId,
      port: settings.port,
      team: ctx.config.factory.team,
      focusAt: ctx.config.factory.run.focusAt,
      freezeAt: ctx.config.factory.run.freezeAt,
      ...(ctx.config.factory.run.windowMinutes === undefined
        ? {}
        : { windowMinutes: ctx.config.factory.run.windowMinutes }),
      ...options,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") return undefined;
    throw error;
  }
}
