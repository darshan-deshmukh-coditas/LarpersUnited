/**
 * Git helpers for the build loop (M03, spec §2 station 4, §1 ideas 4 and 8).
 *
 * The run branch `factory/<runId>` lives in the target repo. Each card attempt works in its own
 * detached worktree at `<factory>/var/worktrees/<runId>/<cardId>`, started from the run branch
 * head. The target's `node_modules` is linked in (a junction on Windows) and survives resets.
 */
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { FACTORY_ROOT } from "../core/config.js";
import { logCommand } from "../telemetry/index.js";

const execFileAsync = promisify(execFile);

const IDENTITY = ["-c", "user.name=software-factory", "-c", "user.email=factory@localhost"];

export class GitError extends Error {
  constructor(
    readonly args: readonly string[],
    readonly stderr: string,
  ) {
    super(`git ${args.join(" ")} failed: ${stderr.trim()}`);
    this.name = "GitError";
  }
}

/** Run git in `cwd` and return stdout. Throws `GitError` on a non-zero exit. */
export async function git(cwd: string, args: readonly string[]): Promise<string> {
  const started = Date.now();
  try {
    const { stdout } = await execFileAsync("git", [...args], {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    });
    // telemetry hook: git operation into logs/verbose.jsonl (output capped at 64 KB)
    logCommand("git.command", {
      command: `git ${args.join(" ")}`,
      cwd,
      code: 0,
      ms: Date.now() - started,
      output: stdout,
    });
    return stdout;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? (error as Error).message;
    const code = (error as { code?: unknown }).code;
    // telemetry hook: failed git operation
    logCommand("git.command", {
      command: `git ${args.join(" ")}`,
      cwd,
      code: typeof code === "number" ? code : 1,
      ms: Date.now() - started,
      output: stderr,
    });
    throw new GitError(args, stderr);
  }
}

export function runBranch(runId: string): string {
  return `factory/${runId}`;
}

/** The commit a branch (or any rev) points at. */
export async function headOf(repo: string, rev: string): Promise<string> {
  return (await git(repo, ["rev-parse", "--verify", `${rev}^{commit}`])).trim();
}

/** Create `factory/<runId>` from `base` (default HEAD) if it doesn't exist. Returns its head. */
export async function ensureRunBranch(target: string, runId: string, base = "HEAD"): Promise<string> {
  const branch = runBranch(runId);
  try {
    return await headOf(target, `refs/heads/${branch}`);
  } catch {
    try {
      await git(target, ["branch", branch, base]);
    } catch (error) {
      // Parallel cards race to create it: "already exists" means another card won, which is fine.
      if (!/already exists/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
    return headOf(target, `refs/heads/${branch}`);
  }
}

export interface Worktree {
  /** The target repo the worktree belongs to. */
  target: string;
  dir: string;
  /** The run branch head the worktree started from. */
  startCommit: string;
}

/**
 * Card worktrees live OUTSIDE the factory's own git repo: inside it, the coder (OpenCode) took the factory
 * repo for the project and wrote the card's files into the factory instead of the worktree.
 * FACTORY_WORKTREES_DIR overrides; default `<factory>/../factory-worktrees`.
 */
export const DEFAULT_WORKTREES_ROOT =
  process.env["FACTORY_WORKTREES_DIR"] ?? path.join(path.dirname(FACTORY_ROOT), "factory-worktrees");

export interface CreateWorktreeOptions {
  target: string;
  runId: string;
  cardId: string;
  /** Default `<factory>/var/worktrees`. */
  root?: string;
  /** Start here instead of the run branch head. */
  from?: string;
}

/** A detached worktree at `<root>/<runId>/<cardId>` from the run branch head. Replaces a leftover one. */
export async function createWorktree(options: CreateWorktreeOptions): Promise<Worktree> {
  const target = path.resolve(options.target);
  const dir = path.join(options.root ?? DEFAULT_WORKTREES_ROOT, options.runId, options.cardId);
  if (existsSync(dir)) await removeWorktree({ target, dir });
  await git(target, ["worktree", "prune"]);

  const startCommit = options.from ?? (await ensureRunBranch(target, options.runId));
  mkdirSync(path.dirname(dir), { recursive: true });
  await git(target, ["worktree", "add", "--detach", dir, startCommit]);
  linkNodeModules(target, dir);
  copyLocalEnv(target, dir, options.cardId);
  return { target, dir, startCommit };
}

/**
 * Copy the target's untracked local `.env` into the worktree (git ignores it, so it never reaches a commit),
 * so the card's checks find the same database and settings as the baseline. A TEST_DATABASE_URL whose
 * database ends in `_test` gets a per-card name (`<db>_<card>_test`): parallel cards reset their own test
 * database instead of each other's.
 */
function copyLocalEnv(target: string, dir: string, cardId: string): void {
  const source = path.join(target, ".env");
  const dest = path.join(dir, ".env");
  if (!existsSync(source) || existsSync(dest)) return;
  try {
    const card = cardId.toLowerCase().replace(/[^a-z0-9]/g, "");
    const text = readFileSync(source, "utf8").replace(
      /^(TEST_DATABASE_URL=.*\/)([A-Za-z0-9_]+)_test(\s*)$/m,
      (_m, head: string, db: string, tail: string) => `${head}${db}_${card}_test${tail}`,
    );
    writeFileSync(dest, text);
  } catch {
    // best effort
  }
}

/** Link the target's `node_modules` into the worktree so checks can run without an install. */
function linkNodeModules(target: string, dir: string): void {
  // The root and, in a pnpm/npm workspace, every package folder that has its own node_modules.
  for (const rel of nodeModulesDirs(target)) {
    const source = path.join(target, rel);
    const link = path.join(dir, rel);
    if (!existsSync(source) || existsSync(link) || !existsSync(path.dirname(link))) continue;
    try {
      symlinkSync(source, link, process.platform === "win32" ? "junction" : "dir");
    } catch {
      // best effort: a missing link only means that package's checks resolve from the root
    }
  }
}

/** `node_modules` plus `<group>/<pkg>/node_modules` for the usual workspace folders. */
function nodeModulesDirs(target: string): string[] {
  const out = ["node_modules"];
  for (const group of ["apps", "packages", "libs", "services"]) {
    const root = path.join(target, group);
    if (!existsSync(root)) continue;
    try {
      for (const name of readdirSync(root)) {
        if (existsSync(path.join(root, name, "node_modules"))) out.push(path.join(group, name, "node_modules"));
      }
    } catch {
      // unreadable folder
    }
  }
  return out;
}

export interface AddedLine {
  /** Line number in the new file. */
  line: number;
  text: string;
}

export interface ChangedFile {
  /** Path relative to the worktree, with forward slashes. */
  path: string;
  /** A added, M modified, D deleted, R renamed (old path in `from`). */
  status: "A" | "M" | "D" | "R";
  from?: string;
  added: AddedLine[];
}

export interface Diff {
  files: ChangedFile[];
  /** The unified diff, for logs and reviewers. */
  patch: string;
}

/**
 * Everything that changed since `startCommit`, untracked files included. Stages the worktree
 * (`git add -A`), which is harmless: the worktree belongs to one card attempt.
 */
export async function diff(dir: string, startCommit: string): Promise<Diff> {
  await git(dir, ["add", "-A"]);
  const nameStatus = await git(dir, ["diff", "--cached", "--name-status", "-M", "-z", startCommit]);
  const files = parseNameStatus(nameStatus);
  if (files.length === 0) return { files, patch: "" };

  const patch = await git(dir, ["diff", "--cached", "--no-color", "-M", startCommit]);
  const zero = await git(dir, ["diff", "--cached", "--no-color", "-M", "--unified=0", startCommit]);
  const added = parseAddedLines(zero);
  for (const file of files) file.added = added.get(file.path) ?? [];
  return { files, patch };
}

/** Everything that changed between two commits of `repo` (no worktree needed): the merge gate's branch diff. */
export async function diffBetween(repo: string, from: string, to: string): Promise<Diff> {
  const nameStatus = await git(repo, ["diff", "--name-status", "-M", "-z", from, to]);
  const files = parseNameStatus(nameStatus);
  if (files.length === 0) return { files, patch: "" };
  const patch = await git(repo, ["diff", "--no-color", "-M", from, to]);
  const zero = await git(repo, ["diff", "--no-color", "-M", "--unified=0", from, to]);
  const added = parseAddedLines(zero);
  for (const file of files) file.added = added.get(file.path) ?? [];
  return { files, patch };
}

function parseNameStatus(out: string): ChangedFile[] {
  const parts = out.split("\0").filter((part) => part !== "");
  const files: ChangedFile[] = [];
  for (let i = 0; i < parts.length;) {
    const code = parts[i++] ?? "";
    const kind = code.charAt(0);
    if (kind === "R" || kind === "C") {
      const from = parts[i++] ?? "";
      const to = parts[i++] ?? "";
      files.push({
        path: to,
        status: kind === "R" ? "R" : "A",
        ...(kind === "R" ? { from } : {}),
        added: [],
      });
    } else {
      const file = parts[i++] ?? "";
      const status = kind === "A" || kind === "D" ? kind : "M";
      files.push({ path: file, status, added: [] });
    }
  }
  return files;
}

/** Added lines per file from a `--unified=0` diff. */
function parseAddedLines(patch: string): Map<string, AddedLine[]> {
  const result = new Map<string, AddedLine[]>();
  let current: AddedLine[] | undefined;
  let line = 0;
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("+++ ")) {
      const name = raw.slice(4);
      if (name === "/dev/null") {
        current = undefined;
      } else {
        current = [];
        result.set(unquote(name).replace(/^b\//, ""), current);
      }
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (current && raw.startsWith("+")) {
      current.push({ line, text: raw.slice(1).replace(/\r$/, "") });
      line++;
    }
  }
  return result;
}

function unquote(name: string): string {
  if (!name.startsWith('"')) return name;
  try {
    return JSON.parse(name) as string;
  } catch {
    return name.slice(1, -1);
  }
}

/** Back to `startCommit`: hard reset and remove every untracked file except `node_modules`. */
export async function reset(worktree: Pick<Worktree, "dir" | "startCommit">): Promise<void> {
  try {
    await git(worktree.dir, ["reset", "--hard", "--quiet", worktree.startCommit]);
  } catch (error) {
    // A git process killed mid-way (a stop/restart) leaves index.lock behind: remove it and try once more.
    const lock = /Unable to create '([^']+index\.lock)'/.exec(error instanceof Error ? error.message : String(error))?.[1];
    if (!lock) throw error;
    rmSync(lock, { force: true });
    await git(worktree.dir, ["reset", "--hard", "--quiet", worktree.startCommit]);
  }
  await git(worktree.dir, ["clean", "-fdxq", "-e", "node_modules", "-e", "/node_modules", "-e", "/.env"]);
}

/**
 * Commit everything the coder wrote and push it to `refs/heads/<branch>` on origin, WITHOUT touching the
 * worktree's HEAD or index (a private index file and commit-tree), so the card loop's diff, landing and
 * reset are unchanged. Each call adds one commit on top of the branch's previous snapshot. Never throws.
 */
export async function snapshotPush(dir: string, base: string, branch: string, message: string): Promise<string | undefined> {
  const index = path.join(dir, "..", `.${path.basename(dir)}.snapshot-index`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  const run = (args: string[]) =>
    execFileAsync("git", [...IDENTITY, ...args], { cwd: dir, env, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }).then(
      (r) => r.stdout.trim(),
    );
  try {
    await run(["read-tree", base]);
    await run(["add", "-A"]);
    const tree = await run(["write-tree"]);
    const remote = `refs/heads/${branch}`;
    let parent = base;
    const prev = await run(["ls-remote", "origin", remote]).catch(() => "");
    const prevSha = prev.split(/\s+/)[0];
    if (prevSha) {
      await run(["fetch", "--quiet", "origin", remote]).catch(() => "");
      parent = (await run(["rev-parse", "--verify", "--quiet", `${prevSha}^{commit}`]).catch(() => "")) || base;
      if (parent !== base && (await run(["rev-parse", `${parent}^{tree}`]).catch(() => "")) === tree) return parent;
    }
    const commit = await run(["commit-tree", tree, "-p", parent, "-m", message]);
    await run(["push", "--quiet", "--force", "origin", `${commit}:${remote}`]);
    return commit;
  } catch {
    return undefined;
  }
}

/** Stage everything and commit. Returns the new commit. */
export async function commitAll(dir: string, message: string): Promise<string> {
  await git(dir, ["add", "-A"]);
  await git(dir, [...IDENTITY, "commit", "--quiet", "--no-verify", "-m", message]);
  return headOf(dir, "HEAD");
}

/** Move `branch` to `next` only if it still points at `expected` (compare-and-swap). */
export async function advanceBranch(
  repo: string,
  branch: string,
  next: string,
  expected: string,
): Promise<void> {
  await git(repo, ["update-ref", `refs/heads/${branch}`, next, expected]);
}

/** Rebase the worktree's commits onto `onto`. Aborts and throws on a conflict. */
export async function rebaseOnto(dir: string, onto: string, upstream: string): Promise<string> {
  // Shared-files mode: parallel cards edit the same source files. A union merge keeps both sides' lines;
  // the gates run again on the result, so a merge that breaks the code is still refused.
  if (!/^(0|off|false|no)$/i.test(process.env["FACTORY_SHARED_FILES"] ?? "")) {
    try {
      const common = (await git(dir, ["rev-parse", "--git-common-dir"])).trim();
      const file = path.join(path.isAbsolute(common) ? common : path.join(dir, common), "info", "attributes");
      const line = "*.ts merge=union\n*.tsx merge=union\n*.js merge=union\n*.jsx merge=union\n*.css merge=union\n";
      const fs = await import("node:fs");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const have = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      if (!have.includes("merge=union")) fs.appendFileSync(file, line);
    } catch {
      // best effort: without it a conflict fails the landing and the card retries
    }
  }
  try {
    await git(dir, [...IDENTITY, "rebase", "--quiet", "--onto", onto, upstream]);
  } catch (error) {
    await git(dir, ["rebase", "--abort"]).catch(() => undefined);
    throw error;
  }
  return headOf(dir, "HEAD");
}

/** Remove the worktree. Unlinks `node_modules` first so the target's copy is never deleted. */
export async function removeWorktree(worktree: Pick<Worktree, "target" | "dir">): Promise<void> {
  for (const rel of nodeModulesDirs(worktree.target)) {
    const link = path.join(worktree.dir, rel);
    try {
      if (lstatSync(link).isSymbolicLink()) unlinkSync(link);
    } catch {
      // no link
    }
  }
  try {
    await git(worktree.target, ["worktree", "remove", "--force", worktree.dir]);
  } catch {
    // not registered (or already gone): delete the folder ourselves
  }
  rmSync(worktree.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await git(worktree.target, ["worktree", "prune"]).catch(() => undefined);
}
