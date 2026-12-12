/**
 * Telemetry: the verbose run log, its redaction and its HTTP shipper (see docs/LOGGING.md).
 *
 * Hook points elsewhere call the one-line helpers here; each is marked `// telemetry hook` at the call:
 * - `mirrorEvent`       src/status/events.ts   EventLog.append (every event on the bus)
 * - `logModelExchange`  src/router/router.ts   Router.send (full prompt, full reply, tokens, latency)
 * - `logCommand`        src/router/opencode.ts (coder transcript), src/gates/exec.ts (gate commands),
 *                       src/orchestrator/git.ts (git operations)
 * - `logError`          src/orchestrator/state-machine.ts (station errors with stacks), src/cli.ts
 * - `startRunTelemetry` src/cli.ts drive(): opens the run's log, starts the shipper, flushes at the end
 *
 * Nothing here ever throws into the caller. Under vitest the log is off unless `FACTORY_VERBOSE_LOG=1`
 * (so other modules' tests do not grow files in their temp run folders); `FACTORY_VERBOSE_LOG=0`
 * turns it off anywhere.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import dotenv from "dotenv";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import { Redactor, envNamesIn } from "./redact.js";
import { Shipper, logPostTarget, type ShipperOptions } from "./shipper.js";
import { VerboseLog, type Level, type VerboseInput } from "./verbose-log.js";

export { Redactor } from "./redact.js";
export { Shipper, logPostTarget } from "./shipper.js";
export { VerboseLog, type VerboseInput, type VerboseLine } from "./verbose-log.js";

/** Model prompts and replies are logged in full, up to this many bytes per string. */
export const MODEL_CAP = 2 * 1024 * 1024;

let redactor: Redactor | undefined;
const logs = new Map<string, VerboseLog>();
let active: { log: VerboseLog; shipper?: Shipper } | undefined;
let monitorInstalled = false;

/** Is the verbose log on in this process? */
export function telemetryEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const flag = env["FACTORY_VERBOSE_LOG"]?.trim();
  if (flag === "0" || flag === "false") return false;
  if (env["VITEST"] && flag !== "1") return false;
  return true;
}

/**
 * `.env` (read only to learn what to mask and where to ship) under `process.env`, which wins. The
 * factory loads `.env` through its config, not into `process.env`, so without this the redactor
 * would not know the secret values.
 */
export function factoryEnv(): Record<string, string | undefined> {
  let file: Record<string, string> = {};
  try {
    const envFile = path.join(FACTORY_ROOT, ".env");
    if (existsSync(envFile)) file = dotenv.parse(readFileSync(envFile));
  } catch {
    file = {};
  }
  return { ...file, ...process.env };
}

/** The process redactor, built once from `.env` + process.env and the names in `.env.example`. */
export function getRedactor(): Redactor {
  redactor ??= Redactor.fromEnv(factoryEnv(), envNamesIn(path.join(FACTORY_ROOT, ".env.example")));
  return redactor;
}

/** Tests: forget the cached redactor, logs and active run. */
export function resetTelemetry(): void {
  redactor = undefined;
  logs.clear();
  active = undefined;
}

/** The folder, inside the target repo, that carries the agent logs and prompts (event rule). */
export const TARGET_LOG_FOLDER = "factory-logs";

/**
 * Where run logs are copied. `FACTORY_LOG_DIR` when set; otherwise `<target>/.factory/factory-logs`
 * (git-excluded, so it never collides with checkouts); `src/github/main.ts` commits it to the base
 * branch as `factory-logs/<runId>/`. `runDir` is `<target>/.factory/runs/<runId>`; without it the
 * fallback is `<factory>/logs`.
 */
export function repoLogDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
  runDir?: string,
): string {
  const dir = env["FACTORY_LOG_DIR"]?.trim();
  if (dir) return path.resolve(dir);
  if (runDir !== undefined) return path.join(path.resolve(runDir, "..", ".."), TARGET_LOG_FOLDER);
  return path.join(FACTORY_ROOT, "logs");
}

/** Where a run's copy goes (`<logDir>/<runId>`), or undefined when `FACTORY_LOG_VERBOSE` turns it off. */
export function repoRunLogDir(
  runId: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  runDir?: string,
): string | undefined {
  const flag = env["FACTORY_LOG_VERBOSE"]?.trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off") return undefined;
  if (!/^[A-Za-z0-9._-]+$/.test(runId)) return undefined;
  return path.join(repoLogDir(env, runDir), runId);
}

/** The verbose log of a run folder (cached per folder). */
export function verboseFor(runDir: string, runId = path.basename(runDir)): VerboseLog {
  const key = path.resolve(runDir);
  let log = logs.get(key);
  if (!log) {
    const mirror = repoRunLogDir(runId, factoryEnv(), key);
    log = new VerboseLog({
      dir: path.join(key, "logs"),
      runId,
      redactor: getRedactor(),
      ...(mirror !== undefined && path.resolve(mirror) !== path.join(key, "logs")
        ? { mirrorDir: mirror }
        : {}),
    });
    logs.set(key, log);
  }
  return log;
}

export interface RunTelemetry {
  log: VerboseLog;
  shipper?: Shipper;
  /** Log the end, stop the timer and ship what is left (bounded by `deadlineMs`). Never throws. */
  close(deadlineMs?: number): Promise<void>;
}

export interface StartOptions {
  runDir: string;
  runId: string;
  env?: Readonly<Record<string, string | undefined>>;
  /** Shipper overrides (tests). */
  shipper?: Partial<Omit<ShipperOptions, "dir" | "target">>;
}

const NOOP: RunTelemetry = {
  log: undefined as unknown as VerboseLog,
  close: () => Promise.resolve(),
};

/** Open the run's verbose log as this process's active run and start shipping if `LOG_POST_URL` is set. */
export function startRunTelemetry(options: StartOptions): RunTelemetry {
  const env = options.env ?? factoryEnv();
  if (!telemetryEnabled(env)) return NOOP;
  try {
    const log = verboseFor(options.runDir, options.runId);
    const target = logPostTarget(env);
    const shipper = target
      ? new Shipper({
          ...options.shipper,
          dir: log.dir,
          target,
          runId: options.runId,
          extraPostsFile: repoPostsFile(env),
        }).start()
      : undefined;
    if (shipper)
      log.onWrite = () => {
        shipper.noteWrite();
      };
    active = { log, ...(shipper ? { shipper } : {}) };
    installCrashMonitor();
    log.write({
      kind: "telemetry.start",
      msg: `verbose log open${shipper ? `; shipping as ${target?.format ?? ""}` : "; LOG_POST_URL not set, not shipping"}`,
      data: {
        pid: process.pid,
        node: process.version,
        platform: process.platform,
        argv: process.argv.slice(1),
        cwd: process.cwd(),
        redactedVars: getRedactor().names(),
        shipping: Boolean(shipper),
      },
    });
    return {
      log,
      ...(shipper ? { shipper } : {}),
      close: async (deadlineMs = 20_000) => {
        try {
          log.write({ kind: "telemetry.stop", msg: "run process finished", data: { dropped: log.dropped } });
          if (shipper) {
            const result = await shipper.flush(deadlineMs);
            if (result.left) {
              log.write({
                level: "warn",
                kind: "telemetry.unsent",
                msg: "some lines are not shipped yet; the next run process resumes from verbose.cursor",
                data: result,
              });
            }
          }
        } catch {
          /* never break the exit */
        } finally {
          log.onWrite = undefined;
          if (active?.log === log) active = undefined;
        }
      },
    };
  } catch {
    return NOOP;
  }
}

/** Write to the active run's log (no-op when no run is active in this process). */
export function vlog(input: VerboseInput): void {
  try {
    if (active && telemetryEnabled()) active.log.write(input);
  } catch {
    /* never */
  }
}

/** Level for an event type. */
export function levelOf(type: string, data?: unknown): Level {
  if (/(?:fail|error|crash|blocked)/i.test(type)) return "error";
  if (data && typeof data === "object" && (data as { ok?: unknown }).ok === false) return "warn";
  if (/(?:429|down|fallback|invalid|timeout|retry|stuck|park|rollback|warn)/i.test(type)) return "warn";
  return "info";
}

/** Mirror one event from the bus (`EventLog.append`) into the run's verbose log. */
export function mirrorEvent(
  eventsFile: string,
  event: {
    ts: string;
    runId: string;
    station: string;
    cardId?: string | undefined;
    type: string;
    data?: unknown;
  },
): void {
  try {
    if (!telemetryEnabled()) return;
    const runDir = path.dirname(path.resolve(eventsFile));
    if (!existsSync(path.join(runDir, "state.json"))) return; // not a run folder
    const data = event.data as { agent?: unknown; model?: unknown; provider?: unknown } | null | undefined;
    verboseFor(runDir, event.runId).write({
      ts: event.ts,
      level: levelOf(event.type, event.data),
      kind: `event.${event.type}`,
      station: event.station,
      cardId: event.cardId,
      ...(typeof data?.agent === "string" ? { agent: data.agent } : {}),
      ...(typeof data?.model === "string" ? { model: data.model } : {}),
      ...(typeof data?.provider === "string" ? { provider: data.provider } : {}),
      msg: event.type,
      data: event.data ?? null,
    });
  } catch {
    /* never */
  }
}

export interface ModelExchange {
  station: string;
  cardId?: string | undefined;
  pool?: string | undefined;
  model: string;
  provider: string;
  /** The request as sent (messages and params), minus nothing: redaction happens on write. */
  request: unknown;
  reply?: string | undefined;
  toolCalls?: unknown;
  tokensIn: number;
  tokensOut: number;
  ms: number;
  status: string;
  error?: string | undefined;
  timeoutMs?: number | undefined;
}

/** One model request and its response (or failure), in full. */
export function logModelExchange(x: ModelExchange): void {
  vlog({
    level: x.status === "ok" ? "info" : "warn",
    kind: "model.exchange",
    station: x.station,
    cardId: x.cardId,
    model: x.model,
    provider: x.provider,
    msg: `${x.model} ${x.status} in ${String(x.ms)} ms (${String(x.tokensIn)} in / ${String(x.tokensOut)} out)`,
    cap: MODEL_CAP,
    data: {
      pool: x.pool,
      status: x.status,
      ms: x.ms,
      tokensIn: x.tokensIn,
      tokensOut: x.tokensOut,
      timeoutMs: x.timeoutMs,
      failoverReason: x.status === "ok" ? undefined : (x.error ?? x.status),
      request: x.request,
      reply: x.reply,
      toolCalls: x.toolCalls,
    },
  });
}

export interface CommandRecord {
  command: string;
  cwd?: string | undefined;
  code: number | null;
  ms: number;
  timedOut?: boolean;
  output?: string | undefined;
  stdin?: string | undefined;
  station?: string | undefined;
  cardId?: string | undefined;
  model?: string | undefined;
  agent?: string | undefined;
}

/** A child process run (gate command, git, coder): command, exit code, output (capped at 64 KB per string). */
export function logCommand(kind: string, r: CommandRecord): void {
  vlog({
    level: r.code === 0 ? "info" : "warn",
    kind,
    station: r.station,
    cardId: r.cardId,
    model: r.model,
    agent: r.agent,
    msg: `${r.command} -> ${r.code === null ? "no exit code" : `exit ${String(r.code)}`}${r.timedOut ? " (timed out)" : ""} in ${String(r.ms)} ms`,
    data: {
      command: r.command,
      cwd: r.cwd,
      code: r.code,
      ms: r.ms,
      timedOut: r.timedOut ?? false,
      stdin: r.stdin,
      output: r.output,
    },
  });
}

/** An error with its stack. */
export function logError(kind: string, error: unknown, context: Record<string, unknown> = {}): void {
  const e = error instanceof Error ? error : new Error(String(error));
  vlog({
    level: "error",
    kind,
    station: typeof context["station"] === "string" ? context["station"] : undefined,
    cardId: typeof context["cardId"] === "string" ? context["cardId"] : undefined,
    msg: `${e.name}: ${e.message}`,
    data: { ...context, name: e.name, message: e.message, stack: e.stack },
  });
}

/** `<FACTORY_LOG_DIR>/log-posts.jsonl`: every run's shipment results in one place (no payloads). */
function repoPostsFile(env: Readonly<Record<string, string | undefined>>): string | undefined {
  try {
    const dir = repoLogDir(env);
    mkdirSync(dir, { recursive: true });
    return path.join(dir, "log-posts.jsonl");
  } catch {
    return undefined;
  }
}

function installCrashMonitor(): void {
  if (monitorInstalled) return;
  monitorInstalled = true;
  // `uncaughtExceptionMonitor` observes without changing how the process crashes.
  process.on("uncaughtExceptionMonitor", (error, origin) => {
    logError("process.uncaught", error, { origin });
  });
}
