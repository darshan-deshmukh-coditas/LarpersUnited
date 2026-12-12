#!/usr/bin/env node
/**
 * Factory CLI (M01, spec §0 "Hands off", §8): `factory run | status | answer | resume`.
 *
 * There is no command that edits code. `run` and `resume` drive the state machine; started as the
 * `factory` binary they use the real line (M14 `defaultLine`), spawn the status reporter (M13) and,
 * unless cut-3 is applied, the dashboard. `resume` first resets cards interrupted mid-build to their
 * start commit. `answer` re-queues the cards the question paused. `status` prints the M13 status block.
 */
import { publishToMain, startMainPusher, mainPushEnabled } from "./github/main.js";
import { startRepoLogPusher } from "./github/factory-logs.js";
import { startIssuePoller } from "./github/issues.js";
import { publishRun } from "./github/publish.js";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Command, CommanderError } from "commander";
import { config, loadConfig, setConfig, type Config } from "./core/config.js";
import { DEFAULT_INDEX_FILE, RunIndex } from "./core/run-index.js";
import { RunStore, runsDir } from "./core/run-store.js";
import { systemClock, type Station } from "./core/station.js";
import { defaultLine } from "./orchestrator/line.js";
import { answerQuestion } from "./orchestrator/questions.js";
import { resetInterruptedCards } from "./orchestrator/resume.js";
import { runPipeline, type PipelineResult } from "./orchestrator/state-machine.js";
import { noopStations } from "./orchestrator/stations.js";
import { answerAndResume, nodeLauncher } from "./status/actions.js";
import { EventLog } from "./status/events.js";
import { renderStatus } from "./status/render.js";
import { finalReport, postOption, spawnReporter } from "./status/reporter.js";
import { startRunTelemetry } from "./telemetry/index.js";
import { spawnWatchdog } from "./status/watchdog.js";
import { writeRunReport } from "./status/run-report.js";
import { startHome } from "./status/home.js";
import { maybeStartDashboard } from "./status/server.js";
import { buildSnapshot } from "./status/snapshot.js";

export const COMMANDS = ["run", "status", "answer", "resume"] as const;
export type CommandName = (typeof COMMANDS)[number];

export interface CliDeps {
  /** Use this config instead of loading factory.config.yaml and .env (tests). */
  config?: Config;
  /** Where `run` records runId -> target. Default `<factory>/var/runs.json`. */
  indexFile?: string;
  out?: (text: string) => void;
  err?: (text: string) => void;
  /** The station list. Default: no-op stations (the binary passes `line`). */
  stations?: () => Station[];
  /** The station list for one run (M14 `defaultLine`); wins over `stations`. */
  line?: (store: RunStore, events: EventLog) => Station[];
  /** Start the status reporter at `run` and `resume` (M13). */
  reporter?: (store: RunStore) => { stop(): void | Promise<void> };
  /** Start the dashboard when `dashboard.enabled` (M13, cut-3). */
  dashboard?: (store: RunStore) => Promise<{ close(): Promise<void> }>;
  /** Write `RUN_REPORT.md` when a run stops early (M13). */
  report?: (store: RunStore) => Promise<void>;
  /** Where card worktrees live, for `resume`'s reset. Default `<factory>/var/worktrees`. */
  worktreesRoot?: string;
}

/** An error the user can fix; printed without a stack. */
class UsageError extends Error {}

export function buildProgram(deps: CliDeps = {}): Command {
  const out = deps.out ?? ((text: string) => process.stdout.write(text));
  const err = deps.err ?? ((text: string) => process.stderr.write(text));
  const index = new RunIndex(deps.indexFile ?? DEFAULT_INDEX_FILE);
  const stations = (store: RunStore, events: EventLog): Station[] =>
    deps.line ? deps.line(store, events) : (deps.stations ?? noopStations)();

  const program = new Command("factory")
    .description("Free-model dark software factory")
    .helpCommand(false)
    .exitOverride()
    .configureOutput({ writeOut: out, writeErr: err });

  program
    .command("run")
    .description("Start a run on a target repo")
    .argument("<target>", "path of the target repo")
    .requiredOption("--problem <file>", "the problem statement (Markdown)")
    .action(async (target: string, options: { problem: string }) => {
      const targetDir = path.resolve(target);
      if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
        throw new UsageError(`Target is not a folder: ${targetDir}`);
      }
      const problemFile = path.resolve(options.problem);
      if (!existsSync(problemFile)) throw new UsageError(`Problem file not found: ${problemFile}`);

      const windowMinutes = config().factory.run.windowMinutes;
      const store = RunStore.create(
        realpathSync.native(targetDir),
        windowMinutes === undefined ? {} : { windowMinutes },
      );
      store.writeText("PROBLEM.md", readFileSync(problemFile, "utf8"));
      index.record({ runId: store.runId, target: store.target, startedAt: store.loadState().startedAt });
      out(`run ${store.runId} in ${store.dir}\n`);
      await drive(store, stations, out, deps);
    });

  program
    .command("status")
    .description("Print the status block of a run (the latest one if no id is given)")
    .argument("[runId]")
    .option("--target <path>", "look in this target repo instead of the run index")
    .action((runId: string | undefined, options: { target?: string }) => {
      const store = locate(index, runId, options.target);
      out(
        renderStatus(buildSnapshot(store.target, store.runId, new Date(), { team: config().factory.team })),
      );
    });

  program
    .command("push-main")
    .description("Merge a run into main with its factory-logs/ and push (the latest run if no id is given)")
    .argument("[runId]")
    .option("--target <path>", "look in this target repo instead of the run index")
    .action(async (runId: string | undefined, options: { target?: string }) => {
      const store = locate(index, runId, options.target);
      const events = EventLog.open(store.eventsFile);
      try {
        const result = await publishToMain({ store, events }, { why: "manual" });
        out(`${JSON.stringify(result)}\n`);
      } finally {
        events.close();
      }
    });

  program
    .command("answer")
    .description("Answer a human question")
    .argument("<questionId>")
    .argument("<text>")
    .option("--target <path>", "look in this target repo instead of the run index")
    .option("--no-resume", "only record the answer; do not start the run again")
    .action((questionId: string, text: string, options: { target?: string; resume?: boolean }) => {
      const store = findQuestion(index, questionId, options.target);
      if (options.resume !== false) {
        // The last open question answered on a stopped run starts it again (a run process exits on a question).
        const result = answerAndResume(store, { questionId, text }, { launcher: nodeLauncher() });
        out(
          `answered ${questionId} in run ${store.runId}${result.requeued.length > 0 ? `; re-queued ${result.requeued.join(", ")}` : ""}${result.resumed ? `; the run was started again (pid ${String(result.pid ?? "?")})` : result.note === undefined ? "" : `; not restarted: ${result.note}`}\n`,
        );
        return;
      }
      const events = EventLog.open(store.eventsFile);
      let requeued: string[];
      try {
        ({ requeued } = answerQuestion({ store, events }, questionId, text));
      } finally {
        events.close();
      }
      out(
        `answered ${questionId} in run ${store.runId}${requeued.length > 0 ? `; re-queued ${requeued.join(", ")}` : ""}\n`,
      );
    });

  program
    .command("resume")
    .description("Continue a run from its persisted station")
    .argument("<runId>")
    .option("--target <path>", "look in this target repo instead of the run index")
    .action(async (runId: string, options: { target?: string }) => {
      const store = locate(index, runId, options.target);
      out(`resume ${store.runId} from ${store.loadState().station}\n`);
      const events = EventLog.open(store.eventsFile);
      try {
        const reset = await resetInterruptedCards(
          store,
          events,
          deps.worktreesRoot === undefined ? {} : { worktreesRoot: deps.worktreesRoot },
        );
        if (reset.length > 0) out(`reset ${reset.join(", ")} to their start commit\n`);
      } finally {
        events.close();
      }
      await drive(store, stations, out, deps);
    });

  program
    .command("dashboard")
    .description("Open the factory home screen (start runs, answer questions, resume, stop)")
    .option("--port <port>", "port to listen on (default from config, else 4317)")
    .action(async (options: { port?: string }) => {
      const server = await startHome(options.port === undefined ? [] : ["--port", options.port]);
      out(`factory dashboard on http://127.0.0.1:${String(server.port)}\n`);
      await new Promise<never>(() => undefined);
    });

  return program;
}

async function drive(
  store: RunStore,
  stations: (store: RunStore, events: EventLog) => Station[],
  out: (text: string) => void,
  deps: CliDeps,
): Promise<void> {
  const events = EventLog.open(store.eventsFile);
  // Verbose, redacted log: <run>/logs/verbose.jsonl, mirrored to <target>/factory-logs/<runId>/ and
  // shipped to LOG_POST_URL when set. Never throws.
  const telemetry = startRunTelemetry({ runDir: store.dir, runId: store.runId });
  const reporter = deps.reporter?.(store);
  const runEnv = { ...process.env, ...(config().env as Record<string, string | undefined>) };
  // FACTORY_GITHUB_MAIN=on: merge the run into main (with its factory-logs/) every few minutes and at the end.
  const mainPusher = startMainPusher({ store, events }, runEnv);
  // No LOG_POST_URL: the masked logs go to the factory repo's factory-run-logs branch instead.
  const repoLogs = startRepoLogPusher({ store, events }, runEnv);
  // New GitHub issues -> <run>/inbox/issue-<n>.json -> ChangeIntake -> new cards in this run.
  const issuePoller = startIssuePoller({ store, events }, runEnv);
  const dashboard =
    deps.dashboard && config().factory.dashboard.enabled
      ? await deps.dashboard(store).catch(() => undefined)
      : undefined;
  let result: PipelineResult;
  try {
    result = await runPipeline(
      { store, events, config: config(), clock: systemClock },
      stations(store, events),
    );
    // A stop that is not waiting for a person (a check gave up, a model hiccup) retries on its own:
    // FACTORY_AUTO_RETRY times (default 2), from the station that stopped.
    const retries = Math.max(0, Number(runEnv["FACTORY_AUTO_RETRY"] ?? 2) || 0);
    for (let retry = 1; retry <= retries && result.status === "failed"; retry++) {
      const waiting = store.loadState().questions.some((q) => q.answer === undefined);
      if (waiting) break;
      events.append({
        runId: store.runId,
        station: result.station,
        type: "run.retry",
        data: { retry, note: result.note ?? "" },
      });
      result = await runPipeline(
        { store, events, config: config(), clock: systemClock },
        stations(store, events),
      );
    }
    if (result.status === "failed") await deps.report?.(store).catch(() => undefined);
    // GitHub: push factory/<runId> and open/update its PR (ready when done, a draft "partial" one otherwise).
    await publishRun({ store, events }, { final: result.status === "done", env: runEnv }).catch(
      () => undefined,
    );
    await mainPusher.stop();
    if (mainPushEnabled(runEnv))
      await publishToMain({ store, events }, { why: "end" }).catch(() => undefined);
  } finally {
    issuePoller.stop();
    await mainPusher.stop();
    await repoLogs.stop().catch(() => undefined);
    await reporter?.stop();
    await dashboard?.close();
    await telemetry.close();
    events.close();
  }
  if (result.status === "failed") {
    throw new UsageError(
      `run ${store.runId} stopped at ${result.station}${result.note ? `: ${result.note}` : ""}`,
    );
  }
  out(`run ${store.runId} done\n`);
}

/** Find a run by id (or the latest), through `--target` or the run index. */
function locate(index: RunIndex, runId: string | undefined, target: string | undefined): RunStore {
  if (target !== undefined) {
    const id = runId ?? newestRunIn(target);
    if (id === undefined) throw new UsageError(`No runs in ${path.resolve(target)}`);
    return openRun(target, id);
  }
  const entry = runId === undefined ? index.latest() : index.find(runId);
  if (!entry) {
    throw new UsageError(
      runId === undefined
        ? "No runs recorded yet"
        : `Unknown run ${runId} (not in ${index.file}; try --target)`,
    );
  }
  return openRun(entry.target, entry.runId);
}

function openRun(target: string, runId: string): RunStore {
  try {
    return RunStore.open(target, runId);
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function newestRunIn(target: string): string | undefined {
  const dir = runsDir(target);
  if (!existsSync(dir)) return undefined;
  return readdirSync(dir)
    .filter((name) => existsSync(path.join(dir, name, "state.json")))
    .sort()
    .at(-1);
}

/** The run that holds `questionId`, newest run first. */
function findQuestion(index: RunIndex, questionId: string, target: string | undefined): RunStore {
  const candidates =
    target === undefined
      ? index
          .list()
          .reverse()
          .map((entry) => ({ target: entry.target, runId: entry.runId }))
      : (existsSync(runsDir(target)) ? readdirSync(runsDir(target)).sort().reverse() : []).map((runId) => ({
          target,
          runId,
        }));
  for (const candidate of candidates) {
    let store: RunStore;
    try {
      store = RunStore.open(candidate.target, candidate.runId);
    } catch {
      continue; // The target moved or the run was deleted.
    }
    if (store.loadState().questions.some((q) => q.id === questionId)) return store;
  }
  throw new UsageError(`No question ${questionId} in any known run`);
}

/** Run the CLI and return the exit code. */
export async function main(argv: readonly string[], deps: CliDeps = {}): Promise<number> {
  const err = deps.err ?? ((text: string) => process.stderr.write(text));
  const program = buildProgram(deps);
  if (argv.length === 0) {
    err(program.helpInformation());
    return 1;
  }
  try {
    setConfig(deps.config ?? loadConfig());
    await program.parseAsync([...argv], { from: "user" });
    return 0;
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode === 0 ? 0 : error.exitCode || 1;
    const message = error instanceof Error ? error.message : String(error);
    err(`factory: ${message}\n`);
    if (!(error instanceof UsageError) && error instanceof Error && error.stack) err(`${error.stack}\n`);
    return 1;
  }
}

/** True when this file is the script node was started with (not when imported by tests). */
function isEntryScript(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

/** What the `factory` binary runs with: the real line, the reporter, the dashboard and the report. */
export const BINARY_DEPS: CliDeps = {
  line: (store, events) => defaultLine(store, events, config()),
  reporter: (store) => {
    const pid = spawnReporter({ store, config: config() });
    // Checks every 2 min that a heartbeat reached Factory Floor; re-sends and restarts the reporter if not.
    const watchdog = spawnWatchdog({ store, config: config() });
    return {
      stop: async () => {
        // A run process also exits to wait for a person (or when it stops on a problem). The judges' tile
        // must keep its heartbeat then (waiting_on_human / blocked), or it turns STALLED after 3 minutes:
        // only a finished run kills its reporter and watchdog. Both stop themselves on done.
        let finished = false;
        try {
          finished = store.loadState().station === "done";
        } catch {
          finished = false;
        }
        if (!finished) {
          await finalReport(store.target, store.runId, {
            team: config().factory.team,
            ...postOption(),
          }).catch(() => undefined);
          return;
        }
        if (watchdog !== undefined) {
          try {
            process.kill(watchdog);
          } catch {
            // Already gone.
          }
        }
        if (pid !== undefined) {
          try {
            process.kill(pid);
          } catch {
            // Already gone.
          }
        }
        // The final block, posted from here because the killed reporter cannot.
        await finalReport(store.target, store.runId, { team: config().factory.team, ...postOption() }).catch(
          () => undefined,
        );
      },
    };
  },
  dashboard: async (store) => {
    const server = await maybeStartDashboard({ store, config: config() });
    return { close: () => server?.close() ?? Promise.resolve() };
  },
  report: (store) => writeRunReport(store, new Date(), { team: config().factory.team }),
};

if (isEntryScript()) process.exitCode = await main(process.argv.slice(2), BINARY_DEPS);
