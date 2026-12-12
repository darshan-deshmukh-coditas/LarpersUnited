/**
 * The dashboard's write actions: start a run, answer a question, resume a run.
 *
 * These do what the CLI does (`factory run`, `factory answer`, `factory resume`, src/cli.ts) and
 * reuse its building blocks: `RunStore.create` + `PROBLEM.md` + the run index for a new run, M14's
 * `answerQuestion` for answers. Runs are long, so the pipeline itself is driven by a detached
 * `factory resume <runId> --target <target>` process (the built CLI, `dist/cli.js`): for a fresh
 * run that is exactly `factory run` minus the setup done here, and it returns the run id at once.
 * The process's pid goes to `logs/process.json`, its output to `logs/factory.log`.
 */
import { openRepo, parseRepoSource, redact, type RepoSource } from "../github/index.js";
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { FACTORY_ROOT } from "../core/config.js";
import { RunIndex } from "../core/run-index.js";
import { RunStore } from "../core/run-store.js";
import type { Question } from "../core/schemas.js";
import { answerQuestion } from "../orchestrator/questions.js";
import { isEmptyTarget } from "../orchestrator/seed.js";
import { EventLog } from "./events.js";
import { PROCESS_FILE, PROCESS_LOG, readProcess } from "./run-view.js";

/** The built CLI the detached run process uses (`package.json` "bin": `factory`). */
export const DEFAULT_CLI = path.join(FACTORY_ROOT, "dist", "cli.js");

export class ActionError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface LaunchRequest {
  runId: string;
  target: string;
  mode: "start" | "resume";
  /** Absolute path of the log file for stdout and stderr. */
  logFile: string;
}

/** Starts the pipeline process for a run; returns its pid. Injected in tests. */
export type Launcher = (request: LaunchRequest) => { pid: number | undefined; command: string };

/** Spawn `node dist/cli.js resume <runId> --target <target>`, detached, output to the log file. */
export function nodeLauncher(cli = DEFAULT_CLI): Launcher {
  return (request) => {
    if (!existsSync(cli)) {
      throw new ActionError(
        503,
        `The factory is not built (${cli} is missing). Run "npm run build" in the factory folder first.`,
      );
    }
    const args = [cli, "resume", request.runId, "--target", request.target];
    mkdirSync(path.dirname(request.logFile), { recursive: true });
    const fd = openSync(request.logFile, "a");
    try {
      const child = spawn(process.execPath, args, {
        cwd: FACTORY_ROOT,
        detached: true,
        stdio: ["ignore", fd, fd],
        windowsHide: true,
        env: process.env,
      });
      child.unref();
      return { pid: child.pid, command: `factory resume ${request.runId} --target ${request.target}` };
    } finally {
      closeSync(fd);
    }
  };
}

export const StartRunSchema = z.strictObject({
  target: z.string().trim().min(1, "Choose the project folder").max(1024),
  problem: z.string().trim().min(1, "Describe what the factory should build").max(200_000),
  /** Branch to check out when `target` is a GitHub link (already applied by `resolveRunTarget`). */
  branch: z.string().trim().max(255).optional(),
});
export const AnswerSchema = z.strictObject({
  questionId: z.string().trim().min(1).max(100),
  text: z.string().trim().min(1, "Write an answer").max(20_000),
});
export const ResumeSchema = z.strictObject({}).default({});

export interface ActionDeps {
  indexFile?: string;
  launcher: Launcher;
  windowMinutes?: number;
  isAlive?: (pid: number) => boolean;
  /** Ends a run process and its children. Injected in tests. */
  killer?: (pid: number) => void;
  now?: () => Date;
}

/** Kill a process tree: `taskkill /T /F` on Windows (OpenCode children too), SIGTERM elsewhere. */
export function killTree(pid: number): void {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    process.kill(pid, "SIGTERM");
  }
}

function isGitRepo(dir: string): boolean {
  return existsSync(path.join(dir, ".git"));
}

function launch(store: RunStore, mode: "start" | "resume", deps: ActionDeps): { pid: number | undefined } {
  const logFile = path.join(store.dir, ...PROCESS_LOG.split("/"));
  const { pid, command } = deps.launcher({ runId: store.runId, target: store.target, mode, logFile });
  if (pid !== undefined) {
    store.writeText(
      PROCESS_FILE,
      `${JSON.stringify({ pid, mode, startedAt: (deps.now?.() ?? new Date()).toISOString(), command }, null, 2)}\n`,
    );
  }
  return { pid };
}

/**
 * A GitHub link (or `owner/repo`) as `target`: clone or refresh it with `openRepo` and return the input with
 * `target` set to the working folder. Folders pass through unchanged. Throws ActionError(400) when it can't open.
 */
export async function resolveRunTarget<T>(input: T, deps: { workspaces?: string } = {}): Promise<T> {
  if (input === null || typeof input !== "object") return input;
  const body = input as { target?: unknown; branch?: unknown };
  if (typeof body.target !== "string" || body.target.trim() === "") return input;
  const raw = body.target.trim();
  if (existsSync(raw)) return input;
  let source: RepoSource;
  try {
    source = parseRepoSource(raw);
  } catch {
    return input;
  }
  if (source.kind !== "github") return input;
  const branch =
    typeof body.branch === "string" && body.branch.trim() !== "" ? body.branch.trim() : source.branch;
  const link = branch ? `https://github.com/${source.owner}/${source.repo}/tree/${branch}` : source.url;
  const opened = await openRepo(source.owner === "local" ? raw : link, {
    ...(deps.workspaces ? { workspaces: deps.workspaces } : {}),
  });
  if (!opened.ok)
    throw new ActionError(400, `Could not open ${redact(raw)}: ${opened.error ?? "unknown error"}`);
  return { ...(input as object), target: opened.target } as T;
}

/** `startRun` that also accepts a GitHub link as `target` (resolved with `openRepo` first). */
export async function startRunFromSource(
  input: unknown,
  deps: ActionDeps,
): Promise<{ runId: string; target: string; pid: number | undefined }> {
  return startRun(await resolveRunTarget(input), deps);
}

/** `factory run <target> --problem <file>` from the dashboard. */
export function startRun(
  input: unknown,
  deps: ActionDeps,
): { runId: string; target: string; pid: number | undefined } {
  const parsed = StartRunSchema.safeParse(input);
  if (!parsed.success) throw new ActionError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const targetDir = path.resolve(parsed.data.target);
  if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
    throw new ActionError(400, `That folder does not exist: ${targetDir}`);
  }
  // An empty folder is fine: preflight runs `git init` and seeds the starter app.
  if (!isGitRepo(targetDir) && !isEmptyTarget(targetDir)) {
    throw new ActionError(400, `That folder is not a git repository: ${targetDir}`);
  }
  const store = RunStore.create(realpathSync.native(targetDir), {
    ...(deps.windowMinutes === undefined ? {} : { windowMinutes: deps.windowMinutes }),
    ...(deps.now ? { now: deps.now() } : {}),
  });
  // A single-line value naming an existing .md file is a path: store the file's text, not the path.
  const problem = parsed.data.problem;
  const isPath = !problem.includes("\n") && /\.md$/i.test(problem) && existsSync(problem);
  store.writeText("PROBLEM.md", `${isPath ? readFileSync(problem, "utf8").trim() : problem}\n`);
  new RunIndex(deps.indexFile).record({
    runId: store.runId,
    target: store.target,
    startedAt: store.loadState().startedAt,
  });
  const { pid } = launch(store, "start", deps);
  return { runId: store.runId, target: store.target, pid };
}

/** `factory answer <questionId> <text>` for one run. */
export function answer(
  store: RunStore,
  input: unknown,
): { questionId: string; requeued: string[]; late?: true } {
  const parsed = AnswerSchema.safeParse(input);
  if (!parsed.success) throw new ActionError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const question = store.loadState().questions.find((q) => q.id === parsed.data.questionId);
  if (!question) throw new ActionError(404, `No question ${parsed.data.questionId} in run ${store.runId}`);
  // Auto-answered (unattended run): the human answer is recorded but the default answer stands.
  if (question.autoAnswered === true && question.lateAnswer === undefined) {
    recordLateAnswer(store, question, parsed.data.text);
    return { questionId: question.id, requeued: [], late: true };
  }
  if (question.answer !== undefined)
    throw new ActionError(409, `Question ${question.id} is already answered`);
  const events = EventLog.open(store.eventsFile);
  try {
    const { requeued } = answerQuestion({ store, events }, question.id, parsed.data.text);
    return { questionId: question.id, requeued };
  } finally {
    events.close();
  }
}

function recordLateAnswer(store: RunStore, question: Question, text: string): void {
  const questionId = question.id;
  store.updateState((state) => ({
    ...state,
    questions: state.questions.map((q) => (q.id === questionId ? { ...q, lateAnswer: text } : q)),
  }));
  const events = EventLog.open(store.eventsFile);
  try {
    events.append({
      runId: store.runId,
      station: question.station,
      type: "question.late_answer",
      data: { questionId, text },
    });
  } finally {
    events.close();
  }
}

export interface AnswerResult {
  questionId: string;
  requeued: string[];
  /** True when the answer restarted the run. */
  resumed: boolean;
  pid?: number;
  /** Why the run was not restarted, when it was not and the reason is worth showing. */
  note?: string;
}

/**
 * Answer a question and, when that was the last open one, start the run again.
 *
 * A run process exits when it asks a question or a step is blocked, and nothing used to start it again: the
 * answer was saved and the run sat there. It is restarted only when no other question is open, the run is not
 * finished, and its process is not alive. `busy` names a reason not to start it (another run on the same
 * project is live); the answer is kept either way.
 */
export function answerAndResume(
  store: RunStore,
  input: unknown,
  deps: ActionDeps,
  busy?: () => string | undefined,
): AnswerResult {
  const answered = answer(store, input);
  if (answered.late) {
    return {
      ...answered,
      resumed: false,
      note: "already auto-answered; your answer was recorded but not applied",
    };
  }
  const state = store.loadState();
  const open = state.questions.filter((q) => q.answer === undefined).length;
  if (open > 0) return { ...answered, resumed: false, note: `${String(open)} question(s) still open` };
  if (state.station === "done") return { ...answered, resumed: false };
  if (readProcess(store.dir, deps.isAlive)?.alive) return { ...answered, resumed: false };
  const reason = busy?.();
  if (reason !== undefined) return { ...answered, resumed: false, note: reason };
  // The answer is saved whatever happens next: a restart that cannot launch (for example the factory is not
  // built) is reported, not thrown, so it never turns a saved answer into an error.
  try {
    const { pid } = launch(store, "resume", deps);
    return { ...answered, resumed: true, ...(pid === undefined ? {} : { pid }) };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { ...answered, resumed: false, note: `could not restart the run: ${why}` };
  }
}

/** `factory resume <runId>`: refused while the run's process is alive or the run is done. */
export function resume(
  store: RunStore,
  input: unknown,
  deps: ActionDeps,
): { runId: string; pid: number | undefined } {
  const parsed = ResumeSchema.safeParse(input ?? {});
  if (!parsed.success) throw new ActionError(400, "resume takes no fields");
  if (store.loadState().station === "done")
    throw new ActionError(409, `Run ${store.runId} is already finished`);
  const proc = readProcess(store.dir, deps.isAlive);
  if (proc?.alive)
    throw new ActionError(409, `Run ${store.runId} is already running (pid ${String(proc.pid)})`);
  const { pid } = launch(store, "resume", deps);
  return { runId: store.runId, pid };
}

/** Stop a run the dashboard started: kills its process; the run can be resumed later. */
export function stop(store: RunStore, deps: ActionDeps): { runId: string; pid: number } {
  const proc = readProcess(store.dir, deps.isAlive);
  if (!proc?.alive) throw new ActionError(409, `Run ${store.runId} has no running process to stop`);
  (deps.killer ?? killTree)(proc.pid);
  return { runId: store.runId, pid: proc.pid };
}
