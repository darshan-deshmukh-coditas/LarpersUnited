/**
 * New GitHub issues become tasks of the live run (event rule: "more stories might arrive during the
 * run, as GitHub issues in your repo").
 *
 * While a run process is alive it lists the target repo's open issues every
 * `FACTORY_ISSUES_POLL_SECONDS` (default 60) with `gh issue list`, and writes each one it has not
 * seen to `<run>/inbox/issue-<n>.json`, the same inbox the dashboard's "add task" uses, so
 * ChangeIntake folds it into the run as new cards (and records it, so it is never taken twice).
 *
 * - `FACTORY_GITHUB_ISSUES=off` turns it off (default on when the origin is on GitHub).
 * - `FACTORY_ISSUES_SINCE=start` (default) takes only issues opened after the run started (the
 *   problem statement itself is handed in separately); `all` takes every open issue.
 * Never throws. Each new issue is an event (`github.issue`).
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { RunStore } from "../core/run-store.js";
import type { EventLog } from "../status/events.js";
import { defaultRunner, runGit, type Runner } from "./run.js";

type Env = Readonly<Record<string, string | undefined>>;

interface GhIssue {
  number: number;
  title: string;
  body?: string;
  createdAt?: string;
  url?: string;
  labels?: { name: string }[];
}

export function issuesEnabled(env: Env): boolean {
  const flag = (env["FACTORY_GITHUB_ISSUES"] ?? "").trim().toLowerCase();
  const github = (env["FACTORY_GITHUB"] ?? "").trim().toLowerCase();
  if (["off", "0", "false", "no"].includes(flag)) return false;
  return !["off", "0", "false", "no"].includes(github);
}

/** List open issues with gh. Undefined when gh fails (no GitHub remote, no auth). */
export async function listIssues(
  target: string,
  runner: Runner = defaultRunner,
): Promise<GhIssue[] | undefined> {
  const result = await runner(
    "gh",
    [
      "issue",
      "list",
      "--state",
      "open",
      "--limit",
      "100",
      "--json",
      "number,title,body,createdAt,url,labels",
    ],
    { cwd: target, timeoutMs: 30_000 },
  );
  if (result.code !== 0) return undefined;
  try {
    return JSON.parse(result.stdout) as GhIssue[];
  } catch {
    return undefined;
  }
}

/** Write new issues into the run's inbox. Returns the issue numbers taken this pass. */
export async function pollIssues(
  ctx: { store: RunStore; events?: EventLog },
  env: Env,
  runner: Runner = defaultRunner,
): Promise<number[]> {
  const taken: number[] = [];
  try {
    const remote = await runGit(runner, ctx.store.target, ["remote", "get-url", "origin"]);
    if (remote.code !== 0 || !/github\.com/i.test(remote.stdout)) return taken;
    const issues = await listIssues(ctx.store.target, runner);
    if (!issues) return taken;
    const since = (env["FACTORY_ISSUES_SINCE"] ?? "start").trim().toLowerCase();
    const startedAt = Date.parse(ctx.store.loadState().startedAt);
    const inbox = path.join(ctx.store.dir, "inbox");
    for (const issue of issues.sort((a, b) => a.number - b.number)) {
      if (
        since !== "all" &&
        issue.createdAt &&
        Number.isFinite(startedAt) &&
        Date.parse(issue.createdAt) < startedAt
      )
        continue;
      if (issue.labels?.some((l) => /^(wontfix|factory-ignore)$/i.test(l.name))) continue;
      const id = `issue-${String(issue.number)}`;
      const file = path.join(inbox, `${id}.json`);
      if (existsSync(file)) continue;
      mkdirSync(inbox, { recursive: true });
      const text = `GitHub issue #${String(issue.number)}: ${issue.title}\n\n${issue.body ?? ""}`.trim();
      const tmp = `${file}.tmp`;
      writeFileSync(
        tmp,
        JSON.stringify(
          { id, title: issue.title, text, createdAt: issue.createdAt ?? new Date().toISOString() },
          null,
          2,
        ),
      );
      // rename is atomic on the same volume, so ChangeIntake never reads half a file
      renameSync(tmp, file);
      taken.push(issue.number);
      try {
        ctx.events?.append({
          runId: ctx.store.runId,
          station: "understand",
          type: "github.issue",
          data: { number: issue.number, title: issue.title, ...(issue.url ? { url: issue.url } : {}) },
        });
      } catch {
        // best effort
      }
    }
  } catch {
    // never break the run
  }
  return taken;
}

/** Poll for new issues while the run goes. Returns a stop function. */
export function startIssuePoller(
  ctx: { store: RunStore; events?: EventLog },
  env: Env,
): { stop: () => void } {
  if (!issuesEnabled(env)) return { stop: () => undefined };
  const seconds = Math.max(20, Number(env["FACTORY_ISSUES_POLL_SECONDS"] ?? 60) || 60);
  let busy = false;
  const tick = (): void => {
    if (busy) return;
    busy = true;
    void pollIssues(ctx, env).finally(() => {
      busy = false;
    });
  };
  tick();
  const timer = setInterval(tick, seconds * 1000);
  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}
