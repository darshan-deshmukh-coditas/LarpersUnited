/**
 * Git operations on a target repo: open (clone or refresh), branch, pull, sync from base, push.
 * Every function fails soft: it returns `ok: false` with a redacted `error` and never throws.
 */
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { redact } from "./redact.js";
import { defaultRunner, errorOf, runGit, type Runner } from "./run.js";
import { cloneDirName, parseRepoSource, workspaceDir, type RepoSource } from "./source.js";

export interface GitDeps {
  runner?: Runner;
}

export interface OpenRepoOptions extends GitDeps {
  /** Clone root; default `workspaceDir()`. */
  workspaces?: string;
}

export interface OpenRepoResult {
  ok: boolean;
  error?: string;
  /** The working folder the factory should use as its target. */
  target: string;
  source: RepoSource;
  defaultBranch: string;
  /** True when this call made a fresh clone. */
  cloned: boolean;
}

function fail(error: unknown): string {
  return redact(error instanceof Error ? error.message : String(error));
}

async function gitOut(runner: Runner, cwd: string, args: readonly string[]): Promise<string | undefined> {
  const result = await runGit(runner, cwd, args);
  return result.code === 0 ? result.stdout.trim() : undefined;
}

/** True when `dir` is a bare repo (tests and local mirrors pass one as the "remote"). */
async function isBareRepo(runner: Runner, dir: string): Promise<boolean> {
  if (!existsSync(path.join(dir, "HEAD")) || existsSync(path.join(dir, ".git"))) return false;
  return (await gitOut(runner, dir, ["rev-parse", "--is-bare-repository"])) === "true";
}

/** The current branch name, or undefined on a detached HEAD. */
async function currentBranch(runner: Runner, target: string): Promise<string | undefined> {
  return gitOut(runner, target, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
}

async function refExists(runner: Runner, target: string, ref: string): Promise<boolean> {
  return (
    (await gitOut(runner, target, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) !== undefined
  );
}

/** origin's default branch, else the current branch, else `main`. */
async function readDefaultBranch(runner: Runner, target: string): Promise<string> {
  const head = await gitOut(runner, target, [
    "symbolic-ref",
    "--quiet",
    "--short",
    "refs/remotes/origin/HEAD",
  ]);
  if (head) return head.replace(/^origin\//, "");
  if (await hasRemote(target, { runner })) {
    const ls = await gitOut(runner, target, ["ls-remote", "--symref", "origin", "HEAD"]);
    const match = ls ? /^ref:\s+refs\/heads\/(\S+)\s+HEAD/m.exec(ls) : null;
    if (match?.[1]) {
      await runGit(runner, target, ["remote", "set-head", "origin", match[1]]);
      return match[1];
    }
  }
  return (await currentBranch(runner, target)) ?? "main";
}

/** Move local `branch` to `origin/branch` if that is a fast-forward. */
async function fastForward(
  runner: Runner,
  target: string,
  branch: string,
): Promise<{ ok: boolean; updated: boolean; error?: string }> {
  const remoteRef = `refs/remotes/origin/${branch}`;
  if (!(await refExists(runner, target, remoteRef))) return { ok: true, updated: false };
  const before = await gitOut(runner, target, ["rev-parse", `refs/heads/${branch}`]);
  const after = await gitOut(runner, target, ["rev-parse", remoteRef]);
  if (!before) {
    // no local branch yet: create it tracking origin
    const made = await runGit(runner, target, ["branch", "--track", branch, `origin/${branch}`]);
    return made.code === 0
      ? { ok: true, updated: true }
      : { ok: false, updated: false, error: errorOf(made, "git branch") };
  }
  if (before === after) return { ok: true, updated: false };

  if ((await currentBranch(runner, target)) === branch) {
    const merged = await runGit(runner, target, ["merge", "--ff-only", "--quiet", `origin/${branch}`]);
    if (merged.code !== 0)
      return { ok: false, updated: false, error: errorOf(merged, `fast-forward of ${branch}`) };
    return { ok: true, updated: true };
  }
  const ancestor = await runGit(runner, target, ["merge-base", "--is-ancestor", before, after ?? remoteRef]);
  if (ancestor.code !== 0) {
    return {
      ok: false,
      updated: false,
      error: redact(`fast-forward of ${branch} failed: local and origin have diverged`),
    };
  }
  const moved = await runGit(runner, target, [
    "update-ref",
    `refs/heads/${branch}`,
    after ?? remoteRef,
    before,
  ]);
  return moved.code === 0
    ? { ok: true, updated: true }
    : { ok: false, updated: false, error: errorOf(moved, "git update-ref") };
}

/**
 * Open a target repo. A GitHub link (or file:// URL, or a bare repo folder) is cloned into
 * `<workspaces>/<owner>__<repo>`; an existing clone is fetched (`--prune`) and its default branch
 * fast-forwarded. A plain folder is used in place. A `/tree/<branch>` link checks that branch out.
 */
export async function openRepo(input: string, opts: OpenRepoOptions = {}): Promise<OpenRepoResult> {
  const runner = opts.runner ?? defaultRunner;
  let source: RepoSource;
  try {
    source = parseRepoSource(input);
  } catch (error) {
    return {
      ok: false,
      error: fail(error),
      target: "",
      source: { kind: "path", path: input },
      defaultBranch: "main",
      cloned: false,
    };
  }

  try {
    // a bare repo folder on disk is a remote to clone, not a working target
    if (source.kind === "path" && existsSync(source.path) && (await isBareRepo(runner, source.path))) {
      const repo = path.basename(source.path).replace(/\.git$/i, "") || "repo";
      source = { kind: "github", url: pathToFileURL(source.path).href, owner: "local", repo };
    }

    if (source.kind === "path") {
      const target = source.path;
      if (!existsSync(target) || !statSync(target).isDirectory()) {
        return {
          ok: false,
          error: redact(`not a folder: ${target}`),
          target,
          source,
          defaultBranch: "main",
          cloned: false,
        };
      }
      if ((await gitOut(runner, target, ["rev-parse", "--is-inside-work-tree"])) !== "true") {
        return {
          ok: false,
          error: redact(`not a git repo: ${target}`),
          target,
          source,
          defaultBranch: "main",
          cloned: false,
        };
      }
      const defaultBranch = await readDefaultBranch(runner, target);
      return { ok: true, target, source, defaultBranch, cloned: false };
    }

    const root = opts.workspaces ? path.resolve(opts.workspaces) : workspaceDir();
    const target = path.join(root, cloneDirName(source));
    let cloned = false;

    if (existsSync(path.join(target, ".git"))) {
      const fetched = await runGit(runner, target, ["fetch", "--prune", "--quiet", "origin"]);
      if (fetched.code !== 0) {
        const defaultBranch = await readDefaultBranch(runner, target);
        return { ok: false, error: errorOf(fetched, "git fetch"), target, source, defaultBranch, cloned };
      }
    } else {
      mkdirSync(root, { recursive: true });
      const args = ["clone", "--quiet", "--no-single-branch"];
      const clone = await runGit(runner, root, [...args, source.url, target]);
      if (clone.code !== 0) {
        return {
          ok: false,
          error: errorOf(clone, "git clone"),
          target,
          source,
          defaultBranch: source.branch ?? "main",
          cloned,
        };
      }
      cloned = true;
    }

    const defaultBranch = await readDefaultBranch(runner, target);
    const ff = await fastForward(runner, target, defaultBranch);
    if (!ff.ok)
      return { ok: false, ...(ff.error ? { error: ff.error } : {}), target, source, defaultBranch, cloned };

    if (source.branch && source.branch !== (await currentBranch(runner, target))) {
      const checkout = await runGit(runner, target, ["checkout", "--quiet", source.branch]);
      if (checkout.code !== 0) {
        return {
          ok: false,
          error: errorOf(checkout, `git checkout ${source.branch}`),
          target,
          source,
          defaultBranch,
          cloned,
        };
      }
      const pulled = await fastForward(runner, target, source.branch);
      if (!pulled.ok)
        return {
          ok: false,
          ...(pulled.error ? { error: pulled.error } : {}),
          target,
          source,
          defaultBranch,
          cloned,
        };
    }
    return { ok: true, target, source, defaultBranch, cloned };
  } catch (error) {
    return { ok: false, error: fail(error), target: "", source, defaultBranch: "main", cloned: false };
  }
}

export interface GitResult {
  ok: boolean;
  error?: string;
}

/** True when the repo has an `origin` remote. */
export async function hasRemote(target: string, deps: GitDeps = {}): Promise<boolean> {
  try {
    return (
      (await gitOut(deps.runner ?? defaultRunner, target, ["remote", "get-url", "origin"])) !== undefined
    );
  } catch {
    return false;
  }
}

/**
 * Create `name` from `base` (default: the current HEAD) and check it out. If `base` exists only
 * on origin, `origin/<base>` is used. An existing branch is just checked out.
 */
export async function createBranch(
  target: string,
  name: string,
  base?: string,
  deps: GitDeps = {},
): Promise<GitResult> {
  const runner = deps.runner ?? defaultRunner;
  try {
    if (await refExists(runner, target, `refs/heads/${name}`)) {
      const checkout = await runGit(runner, target, ["checkout", "--quiet", name]);
      return checkout.code === 0
        ? { ok: true }
        : { ok: false, error: errorOf(checkout, `git checkout ${name}`) };
    }
    let start = base ?? "HEAD";
    if (
      base &&
      !(await refExists(runner, target, base)) &&
      (await refExists(runner, target, `refs/remotes/origin/${base}`))
    ) {
      start = `origin/${base}`;
    }
    const made = await runGit(runner, target, ["checkout", "--quiet", "--no-track", "-b", name, start]);
    return made.code === 0 ? { ok: true } : { ok: false, error: errorOf(made, `git checkout -b ${name}`) };
  } catch (error) {
    return { ok: false, error: fail(error) };
  }
}

export interface PullResult extends GitResult {
  /** True when the branch moved. */
  updated: boolean;
  /** Files in conflict (empty for a clean pull). A diverged branch gives ok:false with no files. */
  conflicts: string[];
}

/** Fetch origin and fast-forward `branch` (default: the current branch). Never merges or rebases. */
export async function pull(target: string, branch?: string, deps: GitDeps = {}): Promise<PullResult> {
  const runner = deps.runner ?? defaultRunner;
  try {
    const name = branch ?? (await currentBranch(runner, target));
    if (!name)
      return {
        ok: false,
        updated: false,
        conflicts: [],
        error: "pull failed: detached HEAD and no branch given",
      };
    const fetched = await runGit(runner, target, ["fetch", "--prune", "--quiet", "origin"]);
    if (fetched.code !== 0)
      return { ok: false, updated: false, conflicts: [], error: errorOf(fetched, "git fetch") };
    const ff = await fastForward(runner, target, name);
    return { ok: ff.ok, updated: ff.updated, conflicts: [], ...(ff.error ? { error: ff.error } : {}) };
  } catch (error) {
    return { ok: false, updated: false, conflicts: [], error: fail(error) };
  }
}

export interface SyncResult extends GitResult {
  /** True when a merge brought new commits in. */
  merged: boolean;
  conflicts: string[];
}

/**
 * Merge `origin/<base>` (or local `base` when there is no remote) into `branch`. On a conflict the
 * merge is aborted, the branch is left as it was, and the conflicting files are returned.
 */
export async function syncFromBase(
  target: string,
  branch: string,
  base: string,
  deps: GitDeps = {},
): Promise<SyncResult> {
  const runner = deps.runner ?? defaultRunner;
  try {
    let from = base;
    if (await hasRemote(target, { runner })) {
      const fetched = await runGit(runner, target, ["fetch", "--prune", "--quiet", "origin"]);
      if (fetched.code !== 0)
        return { ok: false, merged: false, conflicts: [], error: errorOf(fetched, "git fetch") };
      if (await refExists(runner, target, `refs/remotes/origin/${base}`)) from = `origin/${base}`;
    }
    if ((await currentBranch(runner, target)) !== branch) {
      const checkout = await runGit(runner, target, ["checkout", "--quiet", branch]);
      if (checkout.code !== 0)
        return {
          ok: false,
          merged: false,
          conflicts: [],
          error: errorOf(checkout, `git checkout ${branch}`),
        };
    }
    const before = await gitOut(runner, target, ["rev-parse", "HEAD"]);
    const merge = await runGit(runner, target, ["merge", "--no-edit", "--quiet", from]);
    if (merge.code === 0) {
      const after = await gitOut(runner, target, ["rev-parse", "HEAD"]);
      return { ok: true, merged: before !== after, conflicts: [] };
    }
    const unmerged = await gitOut(runner, target, ["diff", "--name-only", "--diff-filter=U"]);
    const conflicts = (unmerged ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    await runGit(runner, target, ["merge", "--abort"]);
    return {
      ok: false,
      merged: false,
      conflicts,
      error:
        conflicts.length > 0
          ? redact(`merge of ${from} into ${branch} has conflicts`)
          : errorOf(merge, `git merge ${from}`),
    };
  } catch (error) {
    return { ok: false, merged: false, conflicts: [], error: fail(error) };
  }
}

/** Push `branch` to origin and set its upstream. Never forces. */
export async function push(target: string, branch: string, deps: GitDeps = {}): Promise<GitResult> {
  const runner = deps.runner ?? defaultRunner;
  try {
    const pushed = await runGit(runner, target, ["push", "--quiet", "--set-upstream", "origin", branch]);
    return pushed.code === 0 ? { ok: true } : { ok: false, error: errorOf(pushed, `git push ${branch}`) };
  } catch (error) {
    return { ok: false, error: fail(error) };
  }
}
