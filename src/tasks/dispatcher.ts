/**
 * The task dispatcher: one run at a time per project, oldest queued task first.
 *
 * On every tick (a timer in the dashboard server, and right after a task is added) and for every project:
 *  1. `settleRunning`: a `running` task whose run has ended becomes `done` (the run reached `done`) or
 *     `failed`. If the run left commits on `factory/<runId>` and the project has a repoUrl, the branch is
 *     pushed and a pull request is opened against the default branch (never merged). Fail soft.
 *  2. `startNext`: when the project has no live run, the oldest `queued` task is started through the same
 *     path as the dashboard's "New run" (`startRun` in src/status/actions.ts: run folder, PROBLEM.md = task
 *     text, run index, detached `dist/cli.js resume` process). The run's branch is `factory/<runId>`.
 *
 * A run counts as live while its process is alive, and also while it is the task's own run and sits on an
 * unanswered question (the process exits to wait; answering restarts it).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { RunIndex } from "../core/run-index.js";
import { startRun, type ActionDeps, type Launcher } from "../status/actions.js";
import { runOutput } from "../status/output.js";
import { readProcess, tryOpen } from "../status/run-view.js";
import { loadGitHub, type GitHubOps } from "./github.js";
import { ProjectStore, TaskStore, targetKey, type Project, type ProjectView, type Task } from "./store.js";

export interface DispatcherDeps {
  projects: ProjectStore;
  launcher: Launcher;
  indexFile?: string;
  windowMinutes?: number;
  isAlive?: (pid: number) => boolean;
  now?: () => Date;
  github?: () => Promise<GitHubOps>;
  /** Commits on the run branch past its base (default: git, via runOutput). */
  commitsOf?: (target: string, runId: string, runDir: string) => number;
  log?: (message: string) => void;
  /**
   * Why runs cannot start right now (e.g. the factory is not built), checked before a run folder is made.
   * A reason keeps the task queued, with the reason as its error, and is checked again next tick.
   */
  notReady?: () => string | undefined;
}

export const PR_BODY_LINES = 60;

export class Dispatcher {
  private ticking: Promise<void> | undefined;
  private again = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(readonly deps: DispatcherDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private log(message: string): void {
    this.deps.log?.(message);
  }

  /** Tick every `ms` until `stop()`. The timer does not keep the process alive. */
  start(ms = 5000): void {
    this.stop();
    this.timer = setInterval(() => {
      void this.tick();
    }, ms);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass over every project. Overlapping calls are folded into one more pass after the current one. */
  tick(): Promise<void> {
    if (this.ticking) {
      this.again = true;
      return this.ticking;
    }
    this.ticking = (async () => {
      try {
        do {
          this.again = false;
          await this.pass();
          // pass() awaits, and a tick() call meanwhile sets `again`; TS cannot see that.
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        } while (this.again);
      } finally {
        this.ticking = undefined;
      }
    })();
    return this.ticking;
  }

  private async pass(): Promise<void> {
    let projects: Project[];
    try {
      projects = this.deps.projects.list();
    } catch (error) {
      this.log(`tasks: cannot read projects: ${String(error)}`);
      return;
    }
    for (const project of projects) {
      try {
        await this.settleRunning(project);
        this.startNext(project);
      } catch (error) {
        this.log(`tasks: project ${project.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** Is this run still going: process alive, or (for a task's own run) waiting on a human answer. */
  runIsLive(target: string, runId: string, countWaiting = true): boolean {
    const store = tryOpen(target, runId);
    if (!store) return false;
    if (readProcess(store.dir, this.deps.isAlive)?.alive) return true;
    if (!countWaiting) return false;
    const state = store.loadState();
    return state.station !== "done" && state.questions.some((q) => q.answer === undefined);
  }

  /** The run going on a project now: a running task's run, else any indexed run on it with a live process. */
  liveRunId(project: Project, tasks: Task[] = new TaskStore(project.target).list()): string | undefined {
    for (const task of tasks) {
      if (task.status === "running" && task.runId && this.runIsLive(project.target, task.runId))
        return task.runId;
    }
    let entries: { runId: string; target: string }[] = [];
    try {
      entries = new RunIndex(this.deps.indexFile).list();
    } catch {
      entries = [];
    }
    const key = targetKey(project.target);
    for (const entry of [...entries].reverse()) {
      if (targetKey(entry.target) === key && this.runIsLive(project.target, entry.runId, false))
        return entry.runId;
    }
    return undefined;
  }

  view(project: Project): ProjectView {
    const tasks = new TaskStore(project.target).list();
    const count = (s: Task["status"]) => tasks.filter((t) => t.status === s).length;
    const counts = { queued: count("queued"), running: count("running"), done: count("done") };
    return { ...project, counts, ...counts, liveRunId: this.liveRunId(project, tasks) ?? null };
  }

  async settleRunning(project: Project): Promise<void> {
    const store = new TaskStore(project.target);
    for (const task of store.list()) {
      if (task.status !== "running") continue;
      if (!task.runId) {
        store.update(task.id, { status: "failed", error: "running without a run id" }, this.now());
        continue;
      }
      if (this.runIsLive(project.target, task.runId)) continue;
      await this.finish(project, store, task, task.runId);
    }
  }

  private async finish(project: Project, store: TaskStore, task: Task, runId: string): Promise<void> {
    const run = tryOpen(project.target, runId);
    if (!run) {
      store.update(task.id, { status: "failed", error: `run ${runId} not found` }, this.now());
      return;
    }
    const state = run.loadState();
    const ok = state.station === "done";
    let updated = store.update(
      task.id,
      ok
        ? { status: "done", error: undefined }
        : { status: "failed", error: `The run stopped at ${state.station} before finishing` },
      this.now(),
    );
    this.log(`tasks: ${task.id} ${updated.status} (run ${runId})`);
    if (project.repoUrl === undefined) return;
    let commits = 0;
    try {
      commits = (this.deps.commitsOf ?? ((t, r, d) => runOutput(t, r, d).commits.length))(
        project.target,
        runId,
        run.dir,
      );
    } catch {
      commits = 0;
    }
    if (commits === 0) return;
    const pr = await this.publish(project, updated, runId, run.dir, ok);
    updated = store.update(task.id, pr, this.now());
  }

  /** Push `factory/<runId>` and open a pull request against the default branch. Never throws. */
  private async publish(
    project: Project,
    task: Task,
    runId: string,
    runDir: string,
    ok: boolean,
  ): Promise<{ prUrl?: string; error?: string }> {
    const branch = `factory/${runId}`;
    let gh: GitHubOps | undefined;
    try {
      gh = await (this.deps.github ?? loadGitHub)();
      const pushed = (await gh.push(project.target, branch)) as { ok?: boolean; error?: string } | undefined;
      if (pushed && typeof pushed === "object" && pushed.ok === false) {
        throw new Error(`push failed${pushed.error ? `: ${pushed.error}` : ""}`);
      }
      const reportFile = path.join(runDir, "RUN_REPORT.md");
      const body = existsSync(reportFile)
        ? readFileSync(reportFile, "utf8").split(/\r?\n/).slice(0, PR_BODY_LINES).join("\n")
        : `Factory run ${runId}.\n\n${task.text.split(/\r?\n/).slice(0, PR_BODY_LINES).join("\n")}`;
      const result = await gh.openPullRequest(project.target, {
        branch,
        base: project.defaultBranch,
        title: ok ? task.title : `WIP: ${task.title}`,
        body,
      });
      if (result.ok && result.url) return { prUrl: result.url };
      if (result.ok) return {};
      throw new Error(result.error ?? "pull request not opened");
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      const message = gh?.redact ? gh.redact(raw) : raw;
      this.log(`tasks: ${task.id} PR not opened: ${message}`);
      return { error: `Pull request not opened: ${message}` };
    }
  }

  /** Start the oldest queued task when the project has no live run. Returns the task started, if any. */
  startNext(project: Project): Task | undefined {
    const store = new TaskStore(project.target);
    const tasks = store.list();
    const next = tasks.find((t) => t.status === "queued");
    if (!next || this.liveRunId(project, tasks) !== undefined) return undefined;
    const blocked = this.deps.notReady?.();
    if (blocked !== undefined) {
      if (next.error !== blocked) store.update(next.id, { error: blocked }, this.now());
      return undefined;
    }
    const actionDeps: ActionDeps = {
      launcher: this.deps.launcher,
      ...(this.deps.indexFile === undefined ? {} : { indexFile: this.deps.indexFile }),
      ...(this.deps.windowMinutes === undefined ? {} : { windowMinutes: this.deps.windowMinutes }),
      ...(this.deps.isAlive === undefined ? {} : { isAlive: this.deps.isAlive }),
      ...(this.deps.now === undefined ? {} : { now: this.deps.now }),
    };
    try {
      const started = startRun({ target: project.target, problem: next.text }, actionDeps);
      const updated = store.update(
        next.id,
        { status: "running", runId: started.runId, branch: `factory/${started.runId}`, error: undefined },
        this.now(),
      );
      this.log(`tasks: started ${next.id} as run ${started.runId}`);
      return updated;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.update(next.id, { status: "failed", error: message }, this.now());
      return undefined;
    }
  }
}
