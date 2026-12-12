/**
 * "Merge into main" (Gaurav's B3: the factory's code sits on `factory/<runId>` and never reaches main).
 *
 * The factory never merges on its own: main is the project's, and a run can end half done. It is a button the
 * person presses once the output looks right. It only fast-forwards, so it can never rewrite or lose anything,
 * and it refuses when the run is still going, when main has moved since the run started, when the project has
 * another branch checked out, or when it has uncommitted changes to tracked files.
 */
import { spawnSync } from "node:child_process";
import type { RunStore } from "../core/run-store.js";
import { ActionError } from "./actions.js";
import { readProcess } from "./run-view.js";

export interface MergeResult {
  runId: string;
  branch: string;
  base: string;
  /** The commit main points at now. */
  commit: string;
  /** True when there was nothing to do: the branch was already in main. */
  alreadyMerged: boolean;
}

interface GitOutput {
  ok: boolean;
  out: string;
}

function git(cwd: string, args: readonly string[]): GitOutput {
  const result = spawnSync("git", [...args], { cwd, encoding: "utf8", windowsHide: true });
  return { ok: result.status === 0, out: `${result.stdout}${result.stderr}`.trim() };
}

export function mergeRun(store: RunStore, isAlive?: (pid: number) => boolean): MergeResult {
  const target = store.target;
  const branch = `factory/${store.runId}`;
  const github = store.loadState().github;
  if (github)
    throw new ActionError(
      409,
      `This run publishes to GitHub (${github.owner}/${github.repo}): merge via the PR${github.pr?.url ? ` ${github.pr.url}` : ""}.`,
    );
  if (readProcess(store.dir, isAlive)?.alive)
    throw new ActionError(409, `Run ${store.runId} is still running: wait for it to finish, or stop it.`);
  if (!git(target, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).ok)
    throw new ActionError(409, `There is no branch ${branch} to merge: the run has produced no commits.`);
  const base = ["main", "master"].find(
    (name) => git(target, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]).ok,
  );
  if (base === undefined)
    throw new ActionError(409, "The project has no main or master branch to merge into.");

  const current = git(target, ["symbolic-ref", "--short", "HEAD"]).out;
  if (current !== base)
    throw new ActionError(409, `The project has "${current}" checked out. Check out ${base}, then merge.`);
  if (git(target, ["status", "--porcelain", "--untracked-files=no"]).out !== "")
    throw new ActionError(409, `The project has uncommitted changes. Commit or stash them, then merge.`);

  if (git(target, ["merge-base", "--is-ancestor", branch, base]).ok)
    return {
      runId: store.runId,
      branch,
      base,
      commit: git(target, ["rev-parse", base]).out,
      alreadyMerged: true,
    };

  const merged = git(target, ["merge", "--ff-only", branch]);
  if (!merged.ok)
    throw new ActionError(
      409,
      `${base} has moved since the run started, so this cannot be a plain fast-forward. Merge ${branch} by hand: ${merged.out.split("\n")[0] ?? ""}`,
    );
  return {
    runId: store.runId,
    branch,
    base,
    commit: git(target, ["rev-parse", "HEAD"]).out,
    alreadyMerged: false,
  };
}
