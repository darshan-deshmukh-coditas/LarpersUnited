#!/usr/bin/env node
/**
 * The status reporter (M13, spec §6 "written by the factory; if it stops, that shows", [S20]).
 *
 * Its own process: `node dist/status/reporter.js <target> <runId> [--interval <seconds>]`. Every
 * interval (default 180 s) it builds the snapshot, renders it, writes `<run>/status.md` atomically
 * and prints the block. It runs apart from the orchestrator, so a dead orchestrator shows up as
 * `stuck on: no progress for N min (last: <station>)`. It keeps `<run>/logs/reporter.pid`.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { config, loadConfig, setConfig } from "../core/config.js";
import { RunStore } from "../core/run-store.js";
import type { RunContext } from "../core/station.js";
import { doneEvent, floorState, floorTarget, sendFloor, startFloorLoop } from "./floor.js";
import { postStatus, postTarget, type PostTarget } from "./post.js";
import { renderStatus } from "./render.js";
import { buildSnapshot, type SnapshotOptions } from "./snapshot.js";

export const STATUS_FILE = "status.md";
export const PID_FILE = "reporter.pid";
export const DEFAULT_INTERVAL_SECONDS = 180;
export const POSTS_LOG = "status-posts.jsonl";

export interface TickOptions extends SnapshotOptions {
  now?: Date;
  templateFile?: string;
}

/** One report: build, render, write `<run>/status.md` atomically. Returns the text written. */
export function tick(target: string, runId: string, options: TickOptions = {}): string {
  const store = RunStore.open(target, runId);
  const snapshot = buildSnapshot(target, runId, options.now ?? new Date(), options);
  const text = renderStatus(
    snapshot,
    options.templateFile === undefined ? {} : { templateFile: options.templateFile },
  );
  store.writeText(STATUS_FILE, text);
  return text;
}

export interface ReporterOptions extends TickOptions {
  intervalMs?: number;
  print?: (text: string) => void;
  clock?: () => Date;
  /** Also POST each block here (the organisers' central URL). */
  post?: PostTarget;
  fetch?: typeof fetch;
}

/**
 * POST one block and append the attempt to `logs/status-posts.jsonl`. Never throws. The log keeps
 * the time, the outcome and the six lines sent; the URL and token are never written.
 */
export async function sendStatus(
  store: RunStore,
  target: PostTarget,
  text: string,
  meta: { team: string; at: Date },
  doFetch?: typeof fetch,
): Promise<boolean> {
  const at = meta.at.toISOString();
  const result = await postStatus(target, text, { team: meta.team, runId: store.runId, at }, doFetch);
  try {
    store.writeLog(POSTS_LOG, `${JSON.stringify({ at, format: target.format, ...result })}\n`, {
      append: true,
    });
  } catch {
    // The trail is best effort; the post itself already happened.
  }
  if (!result.ok) process.stderr.write(`reporter: status post failed: ${result.error ?? "unknown"}\n`);
  return result.ok;
}

/** One last block and post when the run ends, so the central URL sees the final state. */
export async function finalReport(
  target: string,
  runId: string,
  options: { team?: string; post?: PostTarget; fetch?: typeof fetch; now?: Date } = {},
): Promise<void> {
  const now = options.now ?? new Date();
  // Factory Floor first: `done` is compulsory and the finish time counts; nothing below may stop it.
  await finalFloor(target, runId, options.fetch);
  const text = tick(target, runId, { now, ...(options.team === undefined ? {} : { team: options.team }) });
  if (options.post) {
    await sendStatus(
      RunStore.open(target, runId),
      options.post,
      text,
      { team: options.team ?? "LarpersUnited", at: now },
      options.fetch,
    );
  }
}

/**
 * The last Factory Floor message of a run process: `done` when the run finished, otherwise a
 * heartbeat with its real status (blocked / waiting_on_human), so the tile never says "working"
 * for a run that stopped. No-op without `FACTORY_FLOOR_URL`. Never throws.
 */
export async function finalFloor(target: string, runId: string, doFetch?: typeof fetch): Promise<void> {
  const floor = floorTarget(config().env);
  if (!floor) return;
  try {
    const store = RunStore.open(target, runId);
    const state = floorState(target, runId);
    const event = state.status === "done" ? doneEvent(target, runId) : state;
    await sendFloor(store, floor, event, "final", doFetch);
  } catch {
    // Reporting never breaks the run.
  }
}

/** Report now and then every interval until `stop()`. Errors in one tick are printed, not fatal. */
export function startReporter(
  target: string,
  runId: string,
  options: ReporterOptions = {},
): { stop: () => void } {
  const store = RunStore.open(target, runId);
  const print = options.print ?? ((text: string) => process.stdout.write(text));
  const clock = options.clock ?? (() => new Date());
  store.writeLog(PID_FILE, `${String(process.pid)}\n`);
  const once = (): void => {
    try {
      const now = clock();
      const text = tick(target, runId, { ...options, now });
      print(text);
      if (options.post) {
        void sendStatus(
          store,
          options.post,
          text,
          { team: options.team ?? "LarpersUnited", at: now },
          options.fetch,
        );
      }
    } catch (error) {
      process.stderr.write(`reporter: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  };
  once();
  const timer = setInterval(once, options.intervalMs ?? DEFAULT_INTERVAL_SECONDS * 1000);
  return {
    stop: () => {
      clearInterval(timer);
      const pidFile = path.join(store.logsDir, PID_FILE);
      if (existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() === String(process.pid))
        rmSync(pidFile);
    },
  };
}

/** The reporter's pid from its pid file, if it is still alive. */
export function reporterPid(store: RunStore): number | undefined {
  const file = path.join(store.logsDir, PID_FILE);
  if (!existsSync(file)) return undefined;
  const pid = Number.parseInt(readFileSync(file, "utf8"), 10);
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return undefined;
  }
}

/** Where the built reporter lives (`dist/status/reporter.js`); this file when run from `dist/`. */
export const REPORTER_SCRIPT = fileURLToPath(import.meta.url).replace(/\.ts$/, ".js");

export interface SpawnOptions {
  /** Node arguments before the script (tests run the `.ts` source with a loader). */
  execArgv?: string[];
  script?: string;
  intervalSeconds?: number;
}

/**
 * Start the reporter detached for this run, unless one is already alive. `run` and `resume` call
 * this (M14 wires it). Returns the reporter's pid.
 */
export function spawnReporter(
  ctx: Pick<RunContext, "store" | "config">,
  options: SpawnOptions = {},
): number | undefined {
  const alive = reporterPid(ctx.store);
  if (alive !== undefined) return alive;
  const interval = options.intervalSeconds ?? ctx.config.factory.dashboard.intervalSeconds;
  const child = spawn(
    process.execPath,
    [
      ...(options.execArgv ?? []),
      options.script ?? REPORTER_SCRIPT,
      ctx.store.target,
      ctx.store.runId,
      "--interval",
      String(interval),
    ],
    { detached: true, stdio: "ignore", windowsHide: true },
  );
  child.unref();
  return child.pid;
}

/** The central-URL target from `.env`, if one is set. */
export function postOption(): { post?: PostTarget } {
  const target = postTarget(config().env);
  return target ? { post: target } : {};
}

function parseArgs(argv: readonly string[]): { target: string; runId: string; intervalSeconds?: number } {
  const positional: string[] = [];
  let intervalSeconds: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--interval") intervalSeconds = Number(argv[++i]);
    else if (arg !== undefined) positional.push(arg);
  }
  const [target, runId] = positional;
  if (
    target === undefined ||
    runId === undefined ||
    (intervalSeconds !== undefined && !(intervalSeconds > 0))
  ) {
    throw new Error("usage: reporter <target> <runId> [--interval <seconds>]");
  }
  return { target, runId, ...(intervalSeconds === undefined ? {} : { intervalSeconds }) };
}

function isEntryScript(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryScript()) {
  // A detached reporting process must never die on a stray error: log it and keep going.
  process.on("unhandledRejection", (error) => {
    process.stderr.write(`reporter: unhandled: ${error instanceof Error ? error.message : String(error)}\n`);
  });
  process.on("uncaughtException", (error) => {
    process.stderr.write(`reporter: uncaught: ${error.message}\n`);
  });
  try {
    const args = parseArgs(process.argv.slice(2));
    setConfig(loadConfig());
    const reporter = startReporter(args.target, args.runId, {
      intervalMs: (args.intervalSeconds ?? config().factory.dashboard.intervalSeconds) * 1000,
      team: config().factory.team,
      ...postOption(),
    });
    // Factory Floor: pipeline now, heartbeat every 60 s, on its own timer, no model involved.
    const floor = floorTarget(config().env);
    const floorLoop = floor ? startFloorLoop(args.target, args.runId, floor) : undefined;
    const stop = (): void => {
      floorLoop?.stop();
      reporter.stop();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
