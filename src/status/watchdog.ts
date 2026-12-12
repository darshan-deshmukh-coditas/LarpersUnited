#!/usr/bin/env node
/**
 * The heartbeat watchdog: its own process, apart from the reporter that sends the heartbeats.
 *
 * `node dist/status/watchdog.js <target> <runId>`. Every `FACTORY_WATCHDOG_SECONDS` (default 30) it
 * reads `<run>/logs/floor-last.json` (written by every successful Factory Floor post). If the last
 * success is older than `FACTORY_WATCHDOG_STALE_SECONDS` (default 90, under the 3-minute STALLED
 * line), it:
 *   1. sends a heartbeat itself (by: "watchdog"), and
 *   2. restarts the reporter if its process is gone.
 * Each check is appended to `<run>/logs/watchdog.jsonl` and, when `FACTORY_WATCHDOG_POST_URL` is
 * set, also POSTed there (the local mock server shows these). No model is involved: the check is a
 * file read and a clock comparison. It exits by itself once the run is done.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { config, loadConfig, setConfig } from "../core/config.js";
import { RunStore } from "../core/run-store.js";
import type { RunContext } from "../core/station.js";
import { getRedactor } from "../telemetry/index.js";
import { floorState, floorTarget, lastFloorOk, sendFloor, type FloorTarget } from "./floor.js";
import { reporterPid, spawnReporter } from "./reporter.js";

export const WATCHDOG_PID_FILE = "watchdog.pid";
export const WATCHDOG_LOG = "watchdog.jsonl";

export interface WatchdogCheck {
  at: string;
  runId: string;
  lastOkAt?: string;
  lastOkBy?: string;
  ageSeconds?: number;
  healthy: boolean;
  reporterAlive: boolean;
  actions: string[];
  runStatus?: string;
}

export interface WatchdogOptions {
  floor: FloorTarget;
  staleMs: number;
  restartReporter?: () => void;
  postUrl?: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

/** One check. Never throws. */
export async function checkOnce(
  target: string,
  runId: string,
  options: WatchdogOptions,
): Promise<WatchdogCheck> {
  let store: RunStore;
  try {
    store = RunStore.open(target, runId);
  } catch (error) {
    const at = (options.now?.() ?? new Date()).toISOString();
    process.stderr.write(
      `watchdog: cannot open run: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return { at, runId, healthy: false, reporterAlive: false, actions: ["could not open the run"] };
  }
  const now = options.now?.() ?? new Date();
  const last = lastFloorOk(store);
  const ageMs = last ? now.getTime() - last.at.getTime() : undefined;
  const alive = reporterPid(store) !== undefined;
  const check: WatchdogCheck = {
    at: now.toISOString(),
    runId,
    healthy: ageMs !== undefined && ageMs <= options.staleMs,
    reporterAlive: alive,
    actions: [],
    ...(last ? { lastOkAt: last.at.toISOString(), lastOkBy: last.by } : {}),
    ...(ageMs === undefined ? {} : { ageSeconds: Math.round(ageMs / 1000) }),
  };
  try {
    const state = floorState(target, runId, now);
    check.runStatus = state.status ?? "unknown";
    if (state.status === "done") return check;
    if (!check.healthy) {
      const ok = await sendFloor(store, options.floor, state, "watchdog", options.fetch);
      check.actions.push(ok ? "sent heartbeat" : "heartbeat failed");
    }
    if (!alive && options.restartReporter) {
      options.restartReporter();
      check.actions.push("restarted reporter");
    }
  } catch (error) {
    check.actions.push(`error: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    store.writeLog(WATCHDOG_LOG, `${JSON.stringify(check)}\n`, { append: true });
  } catch {
    // best effort
  }
  if (options.postUrl) {
    await (options.fetch ?? fetch)(options.postUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(getRedactor().redactDeep(check)),
      signal: AbortSignal.timeout(5_000),
    }).catch(() => undefined);
  }
  return check;
}

/** The watchdog's pid, if it is alive. */
export function watchdogPid(store: RunStore): number | undefined {
  const file = path.join(store.logsDir, WATCHDOG_PID_FILE);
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

export const WATCHDOG_SCRIPT = fileURLToPath(import.meta.url).replace(/\.ts$/, ".js");

/** Start the watchdog detached for this run (no-op without `FACTORY_FLOOR_URL`). Returns its pid. */
export function spawnWatchdog(ctx: Pick<RunContext, "store" | "config">): number | undefined {
  if (!floorTarget(ctx.config.env)) return undefined;
  const alive = watchdogPid(ctx.store);
  if (alive !== undefined) return alive;
  const child = spawn(process.execPath, [WATCHDOG_SCRIPT, ctx.store.target, ctx.store.runId], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  return child.pid;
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
    process.stderr.write(`watchdog: unhandled: ${error instanceof Error ? error.message : String(error)}\n`);
  });
  process.on("uncaughtException", (error) => {
    process.stderr.write(`watchdog: uncaught: ${error.message}\n`);
  });
  const [target, runId] = process.argv.slice(2);
  if (target === undefined || runId === undefined) {
    process.stderr.write("usage: watchdog <target> <runId>\n");
    process.exit(1);
  }
  setConfig(loadConfig());
  const env = config().env;
  const floor = floorTarget(env);
  if (!floor) {
    process.stderr.write("watchdog: FACTORY_FLOOR_URL is not set; nothing to watch\n");
    process.exit(0);
  }
  const store = RunStore.open(target, runId);
  store.writeLog(WATCHDOG_PID_FILE, `${String(process.pid)}\n`);
  const everyMs = Math.max(30, Number(env["FACTORY_WATCHDOG_SECONDS"] ?? 30) || 30) * 1000;
  const staleMs = Math.max(30, Number(env["FACTORY_WATCHDOG_STALE_SECONDS"] ?? 90) || 90) * 1000;
  const postUrl = env["FACTORY_WATCHDOG_POST_URL"]?.trim();
  const run = async (): Promise<void> => {
    const check = await checkOnce(target, runId, {
      floor,
      staleMs,
      restartReporter: () => spawnReporter({ store, config: config() }),
      ...(postUrl ? { postUrl } : {}),
    });
    process.stdout.write(`${JSON.stringify(check)}\n`);
    if (check.runStatus === "done") shutdown();
  };
  const timer = setInterval(() => void run(), everyMs);
  const shutdown = (): void => {
    clearInterval(timer);
    const pidFile = path.join(store.logsDir, WATCHDOG_PID_FILE);
    if (existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() === String(process.pid)) rmSync(pidFile);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  void run();
}
