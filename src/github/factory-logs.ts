/**
 * Run logs into the factory's own repo when no LOG_POST_URL is given.
 *
 * The masked trail (verbose log, Floor and watchdog posts, FACTORY.md) is committed to the branch
 * `factory-run-logs` (FACTORY_LOG_BRANCH) of the factory repo and pushed to its origin every few minutes
 * and at the end of the run. It works in its own worktree outside the factory repo
 * (`../factory-worktrees/_run-logs`), so the factory's checkout and `main` are never touched.
 * FACTORY_REPO_LOGS=off turns it off. Never throws.
 */
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import type { EventLog } from "../status/events.js";
import { copyTrail, mainPushMinutes } from "./main.js";
import { defaultRunner, runGit, type Runner } from "./run.js";

type Env = Readonly<Record<string, string | undefined>>;

export function repoLogsEnabled(env: Env): boolean {
  if (env["LOG_POST_URL"]?.trim()) return false;
  return !/^(0|off|false|no)$/i.test(env["FACTORY_REPO_LOGS"] ?? "");
}

export interface RepoLogsResult {
  ok: boolean;
  pushed?: boolean;
  error?: string;
}

async function ensureWorktree(runner: Runner, dir: string, branch: string): Promise<void> {
  if (existsSync(path.join(dir, ".git"))) return;
  mkdirSync(path.dirname(dir), { recursive: true });
  await runGit(runner, FACTORY_ROOT, ["worktree", "prune"]);
  const fetched = await runGit(runner, FACTORY_ROOT, ["fetch", "--quiet", "origin", branch], 60_000);
  if (fetched.code === 0) {
    const added = await runGit(runner, FACTORY_ROOT, ["worktree", "add", "--force", "-B", branch, dir, `origin/${branch}`]);
    if (added.code !== 0) throw new Error(added.stderr || "worktree add failed");
    return;
  }
  // No such branch yet: an orphan branch holding only the logs.
  const added = await runGit(runner, FACTORY_ROOT, ["worktree", "add", "--force", "--detach", dir, "HEAD"]);
  if (added.code !== 0) throw new Error(added.stderr || "worktree add failed");
  await runGit(runner, dir, ["checkout", "--quiet", "--orphan", branch]);
  await runGit(runner, dir, ["rm", "-rfq", "--cached", "."]);
  await runGit(runner, dir, ["clean", "-fdxq"]);
}

export async function publishLogsToFactoryRepo(
  ctx: { store: RunStore; events?: EventLog },
  options: { why: string; env: Env; runner?: Runner },
): Promise<RepoLogsResult> {
  const runner = options.runner ?? defaultRunner;
  const branch = options.env["FACTORY_LOG_BRANCH"]?.trim() || "factory-run-logs";
  const dir = path.join(path.dirname(FACTORY_ROOT), "factory-worktrees", "_run-logs");
  let result: RepoLogsResult;
  try {
    await ensureWorktree(runner, dir, branch);
    await runGit(runner, dir, ["pull", "--quiet", "--rebase", "origin", branch], 60_000);
    if (!copyTrail(ctx.store, dir)) {
      result = { ok: true, pushed: false };
    } else {
      await runGit(runner, dir, ["add", "-A"]);
      const staged = await runGit(runner, dir, ["diff", "--cached", "--quiet"]);
      if (staged.code === 0) {
        result = { ok: true, pushed: false };
      } else {
        await runGit(runner, dir, ["commit", "--quiet", "-m", `Run logs ${ctx.store.runId} (${options.why})`]);
        const pushed = await runGit(runner, dir, ["push", "--quiet", "origin", `HEAD:refs/heads/${branch}`], 90_000);
        result = pushed.code === 0 ? { ok: true, pushed: true } : { ok: false, error: (pushed.stderr || "push failed").slice(0, 200) };
      }
    }
  } catch (error) {
    result = { ok: false, error: (error instanceof Error ? error.message : String(error)).slice(0, 200) };
  }
  try {
    ctx.events?.append({
      runId: ctx.store.runId,
      station: "deploy",
      type: "github.repo_logs",
      data: { why: options.why, branch, ...result },
    });
  } catch {
    // logging the result is best effort
  }
  return result;
}

/** Push the logs every few minutes while the run goes (serialised). Returns a stop that pushes once more. */
export function startRepoLogPusher(
  ctx: { store: RunStore; events?: EventLog },
  env: Env,
): { stop: () => Promise<void> } {
  if (!repoLogsEnabled(env)) return { stop: () => Promise.resolve() };
  let running: Promise<unknown> = Promise.resolve();
  let stopped = false;
  const timer = setInterval(
    () => {
      running = running.then(() => publishLogsToFactoryRepo(ctx, { why: "periodic", env })).catch(() => undefined);
    },
    mainPushMinutes(env) * 60_000,
  );
  return {
    stop: async () => {
      if (stopped) return running.then(() => undefined);
      stopped = true;
      clearInterval(timer);
      await running;
      await publishLogsToFactoryRepo(ctx, { why: "end", env }).catch(() => undefined);
    },
  };
}
