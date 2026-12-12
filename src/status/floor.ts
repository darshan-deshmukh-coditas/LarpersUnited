/**
 * Factory Floor reporting (the organisers' big screen, "reporting guide").
 *
 * Three message types, all built from the run's files, never from a model:
 * - `pipeline` once at the start: our stage names, in order;
 * - `heartbeat` every 60 s (and at once when the stage or status changes);
 * - `done` when the run finishes (compulsory: no done means not finished).
 *
 * Configured in `.env`:
 * - `FACTORY_FLOOR_URL`   e.g. `http://SERVER:8787/v1/events`. Unset: nothing is sent.
 * - `FACTORY_FLOOR_TOKEN` the team token, sent as `Authorization: Bearer <token>`.
 * - `FACTORY_FLOOR_INTERVAL_SECONDS` heartbeat period, default 60.
 *
 * Every body passes through the redactor (env secrets, token shapes, emails, organisation names)
 * before it is sent. Every attempt is appended to `<run>/logs/floor-posts.jsonl` (body included,
 * already masked; the URL and token are never written) and the last success time to
 * `<run>/logs/floor-last.json`, which the watchdog reads. A failed post never throws.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { RunStore } from "../core/run-store.js";
import { STATION_NAMES } from "../core/schemas.js";
import { getRedactor } from "../telemetry/index.js";
import { openQuestions, readSnapshot } from "./snapshot.js";

export const FLOOR_POSTS_LOG = "floor-posts.jsonl";
export const FLOOR_LAST_FILE = "floor-last.json";
export const FLOOR_TIMEOUT_MS = 5_000;
export const DEFAULT_FLOOR_INTERVAL_SECONDS = 60;

/** Our stage names, in order (the factory's stations). */
export const FLOOR_STAGES: readonly string[] = STATION_NAMES;

export type FloorStatus = "working" | "blocked" | "waiting_on_human" | "done";

export interface FloorTarget {
  url: string;
  token?: string;
  intervalMs: number;
}

export interface FloorEvent {
  type: "pipeline" | "heartbeat" | "stage_change" | "human_intervention" | "artifact" | "done";
  stages?: string[];
  stage?: string;
  status?: FloorStatus;
  now?: string;
  message?: string;
  progress?: { done: number; total: number };
  tests?: { passed: number; failed: number };
  agents_active?: number;
  human_interventions?: number;
  links?: Record<string, string>;
  usage?: {
    llm_calls: number;
    by_model: {
      model: string;
      input_tokens: number;
      output_tokens: number;
      cost_usd?: number;
    }[];
  };
}

export interface FloorResult {
  ok: boolean;
  status?: number;
  error?: string;
  ms: number;
  reply?: string;
}

/** The target from env vars, or undefined when `FACTORY_FLOOR_URL` is not set. */
export function floorTarget(env: Readonly<Record<string, string | undefined>>): FloorTarget | undefined {
  const url = env["FACTORY_FLOOR_URL"]?.trim();
  if (!url) return undefined;
  const token = env["FACTORY_FLOOR_TOKEN"]?.trim();
  const seconds = Number(env["FACTORY_FLOOR_INTERVAL_SECONDS"] ?? DEFAULT_FLOOR_INTERVAL_SECONDS);
  const intervalMs =
    (Number.isFinite(seconds) && seconds >= 10 ? seconds : DEFAULT_FLOOR_INTERVAL_SECONDS) * 1000;
  return { url, intervalMs, ...(token ? { token } : {}) };
}

/** A URL without credentials (user:pass@ or token query), safe to report. */
/** The target's `origin` URL, read from .git/config (no git process; floorState runs every 15 s). */
function originUrl(target: string): string {
  try {
    const config = readFileSync(path.join(target, ".git", "config"), "utf8");
    const block = /\[remote "origin"\]([^[]*)/.exec(config)?.[1] ?? "";
    return /^\s*url\s*=\s*(\S+)/m.exec(block)?.[1] ?? "";
  } catch {
    return "";
  }
}

function cleanUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    return parsed.toString().replace(/\.git$/, "");
  } catch {
    return "";
  }
}

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

/** Stage, status and the rest of a heartbeat, read from the run's files. */
export function floorState(target: string, runId: string, now: Date = new Date()): FloorEvent {
  const { snapshot, sources } = readSnapshot(target, runId, now);
  const { state, events } = sources;
  const finished = state.station === "done" || events.some((event) => event.type === "run.done");
  const failed =
    events.findLast((event) => event.type === "run.failed" || event.type === "run.done")?.type ===
    "run.failed";
  const waiting = openQuestions(state).filter((q) => !q.autoAnswered);
  // A card being built by the slow model is progress even when no event arrives for minutes.
  const building = Object.values(state.cards).some((c) => c.status === "building" || c.status === "review");
  const stalled = snapshot.stuckOn.startsWith("no progress") && !building;

  let status: FloorStatus = "working";
  if (finished) status = "done";
  else if (waiting.length > 0) status = "waiting_on_human";
  else if (failed || stalled) status = "blocked";

  const cardIds = Object.keys(state.cards);
  const doneCards = cardIds.filter((id) => state.cards[id]?.status === "committed").length;
  const active = cardIds.filter(
    (id) => state.cards[id]?.status === "building" || state.cards[id]?.status === "review",
  ).length;
  const humans = state.questions.filter((q) => q.answer !== undefined && !q.autoAnswered).length;

  let nowText: string;
  if (status === "waiting_on_human") nowText = `Waiting for an answer: ${waiting[0]?.text ?? ""}`;
  else if (status === "blocked")
    nowText = failed ? "Run stopped; needs a restart" : `Stuck: ${snapshot.stuckOn}`;
  else if (status === "done") nowText = "Finished";
  else if (snapshot.task.total > 0)
    nowText = `${snapshot.station}: card ${String(snapshot.task.index)}/${String(snapshot.task.total)} ${snapshot.task.title}`;
  else {
    // No cards yet (preflight, spec, plan): say what the last event was, so the screen never looks frozen.
    const last = events.at(-1);
    const data = (last?.data ?? {}) as { step?: unknown; name?: unknown; model?: unknown; command?: unknown };
    const what = [data.step, data.name, data.command].find(
      (v) => typeof v === "string" && v.trim() !== "",
    ) as string | undefined;
    const verb = last ? last.type.replace(/[._]/g, " ") : "starting";
    nowText = `${snapshot.station}: ${verb}${what ? ` (${what})` : ""}${typeof data.model === "string" ? ` with ${data.model}` : ""}`;
  }

  const github = state.github as { url?: string; repo?: string; pr?: { url?: string } } | undefined;
  const links: Record<string, string> = {};
  const repo = cleanUrl(github?.url ?? originUrl(target));
  if (repo) links["repo"] = repo;
  const pr = cleanUrl(github?.pr?.url ?? "");
  if (pr) links["pr"] = pr;

  return {
    type: "heartbeat",
    stage: snapshot.station,
    status,
    now: clip(nowText, 200),
    progress: { done: doneCards, total: cardIds.length },
    tests: {
      passed: snapshot.tests.passing,
      failed: Math.max(0, snapshot.tests.total - snapshot.tests.passing),
    },
    agents_active: active,
    human_interventions: humans,
    ...(Object.keys(links).length > 0 ? { links } : {}),
    usage: {
      llm_calls: sources.cost.total.calls,
      by_model: sources.cost.byModel.map((model) => ({
        model: model.name,
        input_tokens: model.tokensIn,
        output_tokens: model.tokensOut,
        ...(model.costUsd > 0 ? { cost_usd: Number(model.costUsd.toFixed(4)) } : {}),
      })),
    },
  };
}

/** The `pipeline` message: our stages and where we are. */
export function pipelineEvent(target: string, runId: string): FloorEvent {
  let stage = FLOOR_STAGES[0] ?? "understand";
  try {
    stage = floorState(target, runId).stage ?? stage;
  } catch {
    // A brand-new run may have no state yet.
  }
  return { type: "pipeline", stages: [...FLOOR_STAGES], stage };
}

/** The compulsory `done` message. */
export function doneEvent(target: string, runId: string): FloorEvent {
  const state = floorState(target, runId);
  const tests = state.tests ? `, ${String(state.tests.passed)} tests passing` : "";
  const progress = state.progress
    ? `${String(state.progress.done)}/${String(state.progress.total)} cards committed`
    : "";
  return {
    ...state,
    type: "done",
    status: "done",
    message: clip(`Run ${runId} finished: ${progress}${tests}`, 200),
  };
}

/** POST one message. Masks the body first. Never throws. */
export async function postFloor(
  target: FloorTarget,
  event: FloorEvent,
  doFetch: typeof fetch = fetch,
): Promise<{ result: FloorResult; body: string }> {
  let body: string;
  try {
    // Mask secrets and the org name everywhere except links: they are already stripped of credentials
    // (cleanUrl), and a masked URL would not open for the judges.
    const { links, ...rest } = event;
    const masked = getRedactor().redactDeep(rest) as FloorEvent;
    body = JSON.stringify(links ? { ...masked, links } : masked);
  } catch (error) {
    return {
      result: {
        ok: false,
        status: 0,
        ms: 0,
        error: `could not build the message: ${error instanceof Error ? error.message : String(error)}`,
      },
      body: "",
    };
  }
  // A copy of every post goes to our own local Floor (FACTORY_FLOOR_MIRROR_URL, default the mock on 8787;
  // "off" turns it off). Fire and forget, with a dummy token: the real token never leaves for the mirror.
  const mirror = (process.env["FACTORY_FLOOR_MIRROR_URL"] ?? "http://127.0.0.1:8787/v1/events").trim();
  if (mirror && !/^(0|off|false|no)$/i.test(mirror) && mirror !== target.url) {
    void doFetch(mirror, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer ft_local_mirror" },
      body,
      signal: AbortSignal.timeout(FLOOR_TIMEOUT_MS),
    }).catch(() => undefined);
  }
  const started = Date.now();
  try {
    const response = await doFetch(target.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(target.token ? { authorization: `Bearer ${target.token}` } : {}),
      },
      body,
      signal: AbortSignal.timeout(FLOOR_TIMEOUT_MS),
    });
    const reply = clip(await response.text().catch(() => ""), 500);
    const ms = Date.now() - started;
    return response.ok
      ? { result: { ok: true, status: response.status, ms, reply }, body }
      : {
          result: { ok: false, status: response.status, error: `HTTP ${String(response.status)}`, ms, reply },
          body,
        };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { result: { ok: false, error: reason, ms: Date.now() - started }, body };
  }
}

/**
 * Send one message for a run and write the trail (`floor-posts.jsonl`, `floor-last.json`). Never
 * throws. `by` says which process sent it (reporter, watchdog, final).
 */
export async function sendFloor(
  store: RunStore,
  target: FloorTarget,
  event: FloorEvent,
  by: string,
  doFetch?: typeof fetch,
): Promise<boolean> {
  const at = new Date().toISOString();
  const { result, body } = await postFloor(target, event, doFetch);
  try {
    store.writeLog(
      FLOOR_POSTS_LOG,
      `${JSON.stringify({ at, by, type: event.type, ...result, body: JSON.parse(body) as unknown })}\n`,
      { append: true },
    );
    if (result.ok) store.writeLog(FLOOR_LAST_FILE, `${JSON.stringify({ at, by, type: event.type })}\n`);
  } catch {
    // The trail is best effort; the post itself already happened.
  }
  if (!result.ok) process.stderr.write(`floor: ${event.type} post failed: ${result.error ?? "unknown"}\n`);
  return result.ok;
}

/** When the last message reached Factory Floor, from `floor-last.json`. */
export function lastFloorOk(store: RunStore): { at: Date; by: string; type: string } | undefined {
  const file = path.join(store.logsDir, FLOOR_LAST_FILE);
  if (!existsSync(file)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { at?: string; by?: string; type?: string };
    if (!parsed.at) return undefined;
    return { at: new Date(parsed.at), by: parsed.by ?? "", type: parsed.type ?? "" };
  } catch {
    return undefined;
  }
}

export interface FloorLoopOptions {
  fetch?: typeof fetch;
  /** How often to look for a stage or status change between heartbeats. Default 15 s. */
  checkMs?: number;
  by?: string;
}

/**
 * The reporter's loop: `pipeline` now, then a heartbeat every interval, plus one straight away when
 * stage or status changes. Stops sending once the run is done (the final `done` comes from the run
 * process). Returns a stop function.
 */
export function startFloorLoop(
  target: string,
  runId: string,
  floor: FloorTarget,
  options: FloorLoopOptions = {},
): { stop: () => void } {
  const store = RunStore.open(target, runId);
  const by = options.by ?? "reporter";
  let lastKey = "";
  let lastSent = 0;
  let lastStage = "";
  let lastHumans = -1;
  let busy = false;
  let stopped = false;

  const beat = async (force: boolean): Promise<void> => {
    if (busy || stopped) return;
    busy = true;
    try {
      const event = floorState(target, runId);
      const key = `${event.stage ?? ""}|${event.status ?? ""}`;
      const due = Date.now() - lastSent >= floor.intervalMs - 1000;
      if (event.status === "done") return; // the run process sends `done`; never "working" after it
      // The guide's event types: stage_change when the stage moves, human_intervention when a person
      // answered something, else a plain heartbeat. Every one carries the full state.
      const humans = event.human_interventions ?? 0;
      let type: FloorEvent["type"] = "heartbeat";
      let message: string | undefined;
      if (lastStage !== "" && event.stage !== lastStage) {
        type = "stage_change";
        message = `Stage ${lastStage} -> ${event.stage ?? ""}`;
      } else if (lastHumans >= 0 && humans > lastHumans) {
        type = "human_intervention";
        message = `A person answered a question (${String(humans)} so far)`;
      }
      if (force || due || key !== lastKey || type !== "heartbeat") {
        lastKey = key;
        lastSent = Date.now();
        lastStage = event.stage ?? lastStage;
        lastHumans = humans;
        await sendFloor(store, floor, { ...event, type, ...(message ? { message } : {}) }, by, options.fetch);
      }
    } catch (error) {
      process.stderr.write(`floor: ${error instanceof Error ? error.message : String(error)}\n`);
    } finally {
      busy = false;
    }
  };

  void (async () => {
    await sendFloor(store, floor, pipelineEvent(target, runId), by, options.fetch);
    await beat(true);
  })().catch((error: unknown) => {
    process.stderr.write(`floor: start: ${error instanceof Error ? error.message : String(error)}\n`);
  });
  const timer = setInterval(() => void beat(false), options.checkMs ?? 15_000);
  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
