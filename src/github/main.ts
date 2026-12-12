/**
 * Push the run's work to the base branch (event rule: "the last commit on main at the freeze is
 * your submission"; "only the factory commits, with its own git name").
 *
 * `FACTORY_GITHUB_MAIN=on` turns it on. Then, at the end of a run and every
 * `FACTORY_MAIN_PUSH_MINUTES` (default 5) while it runs, `publishToMain`:
 *   1. fetches `origin/<base>` and makes a temporary detached worktree from it;
 *   2. merges `factory/<runId>` into it (`--no-ff`, factory identity); on a conflict it aborts and
 *      reports, so main is never left half-merged;
 *   3. copies the run's `factory-logs/<runId>/` (masked verbose log: agent logs and prompts) and
 *      the run's `FACTORY.md` / `RUN_REPORT.md` when present, and commits them;
 *   4. pushes `HEAD:<base>` (one retry from a fresh fetch if main moved);
 *   5. fast-forwards the target's local `<base>` so the next run starts from what was pushed.
 * Never throws; every outcome is an event (`github.main`).
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RunStore } from "../core/run-store.js";
import type { EventLog } from "../status/events.js";
import { TARGET_LOG_FOLDER } from "../telemetry/index.js";
import { redact } from "./redact.js";
import { defaultRunner, errorOf, runGit, type Runner } from "./run.js";

type Env = Readonly<Record<string, string | undefined>>;

export function mainPushEnabled(env: Env): boolean {
  const flag = env["FACTORY_GITHUB_MAIN"]?.trim().toLowerCase();
  return flag === "on" || flag === "1" || flag === "true" || flag === "yes";
}

export function mainPushMinutes(env: Env): number {
  const minutes = Number(env["FACTORY_MAIN_PUSH_MINUTES"] ?? 5);
  return Number.isFinite(minutes) && minutes >= 1 ? minutes : 5;
}

export interface MainResult {
  ok: boolean;
  skipped?: string;
  error?: string;
  merged?: boolean;
  logsCommitted?: boolean;
  head?: string;
}

async function out(runner: Runner, cwd: string, args: string[]): Promise<string | undefined> {
  const result = await runGit(runner, cwd, args);
  return result.code === 0 ? result.stdout.trim() : undefined;
}

async function baseBranch(runner: Runner, target: string): Promise<string> {
  const head = await out(runner, target, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (head) return head.replace(/^origin\//, "");
  for (const name of ["main", "master"]) {
    if (
      (await out(runner, target, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`])) !==
      undefined
    )
      return name;
  }
  return "main";
}

/** Copy the run's trail into the worktree. Returns true when something was copied. */
export function copyTrail(store: RunStore, dir: string): boolean {
  let copied = false;
  const logs = path.join(store.target, ".factory", TARGET_LOG_FOLDER, store.runId);
  if (existsSync(logs)) {
    const dest = path.join(dir, TARGET_LOG_FOLDER, store.runId);
    mkdirSync(dest, { recursive: true });
    for (const name of readdirSync(logs)) {
      // the shipper's cursor is local bookkeeping, not part of the trail
      if (name.endsWith(".cursor")) continue;
      cpSync(path.join(logs, name), path.join(dest, name), { recursive: true });
      copied = true;
    }
  }
  // The Factory Floor and watchdog trails (bodies already masked when written).
  for (const name of ["floor-posts.jsonl", "watchdog.jsonl", "status-posts.jsonl"]) {
    const file = path.join(store.logsDir, name);
    if (existsSync(file)) {
      const dest = path.join(dir, TARGET_LOG_FOLDER, store.runId);
      mkdirSync(dest, { recursive: true });
      cpSync(file, path.join(dest, name));
      copied = true;
    }
  }
  for (const name of ["FACTORY.md"]) {
    const file = path.join(store.dir, name);
    if (existsSync(file)) {
      cpSync(file, path.join(dir, name));
      copied = true;
    }
  }
  return copied;
}

async function attempt(store: RunStore, runner: Runner, base: string): Promise<MainResult> {
  const target = store.target;
  const branch = `factory/${store.runId}`;
  const fetched = await runGit(runner, target, ["fetch", "--quiet", "origin", base]);
  if (fetched.code !== 0) return { ok: false, error: errorOf(fetched, `git fetch origin ${base}`) };
  const tmp = mkdtempSync(path.join(os.tmpdir(), "factory-main-"));
  const dir = path.join(tmp, "wt");
  try {
    const added = await runGit(runner, target, [
      "worktree",
      "add",
      "--detach",
      "--quiet",
      dir,
      `origin/${base}`,
    ]);
    if (added.code !== 0) return { ok: false, error: errorOf(added, "git worktree add") };

    let merged = false;
    const hasBranch =
      (await out(runner, target, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])) !== undefined;
    if (hasBranch) {
      const ahead = await out(runner, dir, ["rev-list", "--count", `HEAD..${branch}`]);
      if (ahead !== undefined && ahead !== "0") {
        const merge = await runGit(runner, dir, [
          "merge",
          "--no-ff",
          "--quiet",
          "-m",
          `factory: merge run ${store.runId}`,
          branch,
        ]);
        if (merge.code !== 0) {
          await runGit(runner, dir, ["merge", "--abort"]);
          return { ok: false, error: errorOf(merge, `merge ${branch} into ${base}`) };
        }
        merged = true;
      }
    }

    let logsCommitted = false;
    if (copyTrail(store, dir)) {
      await runGit(runner, dir, [
        "add",
        "--",
        TARGET_LOG_FOLDER,
        ...(existsSync(path.join(dir, "FACTORY.md")) ? ["FACTORY.md"] : []),
      ]);
      const staged = await runGit(runner, dir, ["diff", "--cached", "--quiet"]);
      if (staged.code !== 0) {
        const commit = await runGit(runner, dir, [
          "commit",
          "--quiet",
          "-m",
          `factory: logs for run ${store.runId}`,
        ]);
        logsCommitted = commit.code === 0;
      }
    }

    if (!merged && !logsCommitted) return { ok: true, skipped: "nothing new for main" };
    const pushed = await runGit(runner, dir, ["push", "--quiet", "origin", `HEAD:refs/heads/${base}`]);
    if (pushed.code !== 0) return { ok: false, error: errorOf(pushed, `git push origin HEAD:${base}`) };
    const head = await out(runner, dir, ["rev-parse", "HEAD"]);

    // Let the next run start from what is on main: fast-forward the local base branch.
    if (head) {
      const current = await out(runner, target, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
      if (current === base) await runGit(runner, target, ["merge", "--ff-only", "--quiet", head]);
      else await runGit(runner, target, ["update-ref", `refs/heads/${base}`, head]);
    }
    return { ok: true, merged, logsCommitted, ...(head ? { head } : {}) };
  } finally {
    await runGit(runner, target, ["worktree", "remove", "--force", dir]);
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Merge the run into the base branch, add its logs, push. Never throws. */
export async function publishToMain(
  ctx: { store: RunStore; events?: EventLog },
  options: { runner?: Runner; why?: string } = {},
): Promise<MainResult> {
  const runner = options.runner ?? defaultRunner;
  const emit = (data: unknown): void => {
    try {
      ctx.events?.append({ runId: ctx.store.runId, station: "deploy", type: "github.main", data });
    } catch {
      // best effort
    }
  };
  try {
    const remote = await out(runner, ctx.store.target, ["remote", "get-url", "origin"]);
    if (!remote) return { ok: false, skipped: "no origin remote" };
    const base = await baseBranch(runner, ctx.store.target);
    let result = await attempt(ctx.store, runner, base);
    // main moved under us (another run pushed): one more go from a fresh fetch
    if (!result.ok && /rejected|non-fast-forward|fetch first/i.test(result.error ?? "")) {
      result = await attempt(ctx.store, runner, base);
    }
    emit({ base, why: options.why ?? "", ...result });
    return result;
  } catch (error) {
    const result = { ok: false, error: redact(error instanceof Error ? error.message : String(error)) };
    emit(result);
    return result;
  }
}

/** Push to main every few minutes while the run goes (serialised). Returns a stop function. */
export function startMainPusher(
  ctx: { store: RunStore; events?: EventLog },
  env: Env,
): { stop: () => Promise<void> } {
  if (!mainPushEnabled(env)) return { stop: () => Promise.resolve() };
  let running: Promise<unknown> = Promise.resolve();
  const timer = setInterval(
    () => {
      running = running.then(() => publishToMain(ctx, { why: "periodic" })).catch(() => undefined);
    },
    mainPushMinutes(env) * 60_000,
  );
  return {
    stop: async () => {
      clearInterval(timer);
      await running;
    },
  };
}
