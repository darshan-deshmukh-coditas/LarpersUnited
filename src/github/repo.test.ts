/** Integration tests against a local bare repo in a temp dir (a folder with a space in it). */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBranch, hasRemote, openRepo, pull, push, syncFromBase } from "./repo.js";
import { defaultRunner, type Runner } from "./run.js";

const ID = [
  "-c",
  "maintenance.auto=false",
  "-c",
  "gc.auto=0",
  "-c",
  "user.name=test",
  "-c",
  "user.email=test@localhost",
  "-c",
  "init.defaultBranch=main",
  "-c",
  "commit.gpgsign=false",
];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", [...ID, ...args], { cwd, encoding: "utf8", windowsHide: true }).trim();
}

function commitFile(cwd: string, file: string, content: string, message = `edit ${file}`): string {
  writeFileSync(path.join(cwd, file), content);
  git(cwd, "add", "-A");
  git(cwd, "commit", "--quiet", "-m", message);
  return git(cwd, "rev-parse", "HEAD");
}

let root = "";
let bare = "";
let url = "";
let seed = "";
let ws = "";

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "gh repo test "));
  seed = path.join(root, "seed");
  mkdirSync(seed);
  git(seed, "init", "--quiet", "-b", "main");
  commitFile(seed, "README.md", "hello\n", "first");
  commitFile(seed, "shared.txt", "line\n", "shared");
  bare = path.join(root, "origin.git");
  git(root, "clone", "--quiet", "--bare", seed, bare);
  git(seed, "remote", "add", "origin", bare);
  git(seed, "fetch", "--quiet", "origin");
  git(seed, "branch", "--quiet", "--set-upstream-to=origin/main", "main");
  url = pathToFileURL(bare).href;
  ws = path.join(root, "work spaces");
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe("openRepo", { timeout: 180_000 }, () => {
  it("clones a URL into <workspaces>/<owner>__<repo>", async () => {
    const result = await openRepo(url, { workspaces: ws });
    expect(result).toMatchObject({
      ok: true,
      cloned: true,
      defaultBranch: "main",
      target: path.join(ws, "local__origin"),
    });
    expect(result.source).toMatchObject({ kind: "github", owner: "local", repo: "origin" });
    expect(existsSync(path.join(result.target, "README.md"))).toBe(true);
    expect(await hasRemote(result.target)).toBe(true);
  });

  it("refreshes an existing clone: fetch --prune and fast-forward the default branch", async () => {
    const head = commitFile(seed, "new.txt", "new\n");
    git(seed, "push", "--quiet", "origin", "main");
    const result = await openRepo(url, { workspaces: ws });
    expect(result).toMatchObject({ ok: true, cloned: false, defaultBranch: "main" });
    expect(git(result.target, "rev-parse", "HEAD")).toBe(head);
  });

  it("fast-forwards the default branch even when another branch is checked out", async () => {
    const target = path.join(ws, "local__origin");
    git(target, "checkout", "--quiet", "-b", "side");
    const head = commitFile(seed, "more.txt", "more\n");
    git(seed, "push", "--quiet", "origin", "main");
    const result = await openRepo(url, { workspaces: ws });
    expect(result.ok).toBe(true);
    expect(git(target, "rev-parse", "main")).toBe(head);
    git(target, "checkout", "--quiet", "main");
  });

  it("accepts a bare repo folder as the remote", async () => {
    const other = path.join(root, "ws2");
    const result = await openRepo(bare, { workspaces: other });
    expect(result).toMatchObject({
      ok: true,
      cloned: true,
      defaultBranch: "main",
      target: path.join(other, "local__origin"),
    });
  });

  it("clones a github.com /tree/<branch> link and checks that branch out", async () => {
    git(seed, "push", "--quiet", "origin", "main:release");
    // send the github URL to the local bare repo instead of the network
    const runner: Runner = (command, args, options) =>
      defaultRunner(
        command,
        args.map((arg) => (arg === "https://github.com/acme/widgets.git" ? url : arg)),
        options,
      );
    const result = await openRepo("https://github.com/acme/widgets/tree/release", {
      workspaces: path.join(root, "ws3"),
      runner,
    });
    expect(result).toMatchObject({
      ok: true,
      cloned: true,
      defaultBranch: "main",
      target: path.join(root, "ws3", "acme__widgets"),
    });
    expect(git(result.target, "symbolic-ref", "--short", "HEAD")).toBe("release");
  });

  it("uses a working folder in place", async () => {
    const result = await openRepo(seed);
    expect(result).toMatchObject({
      ok: true,
      cloned: false,
      target: seed,
      defaultBranch: "main",
      source: { kind: "path", path: seed },
    });
  });

  it("reads the current branch of a folder without a remote", async () => {
    const solo = path.join(root, "solo");
    mkdirSync(solo);
    git(solo, "init", "--quiet", "-b", "trunk");
    commitFile(solo, "a.txt", "a\n");
    const result = await openRepo(solo);
    expect(result).toMatchObject({ ok: true, defaultBranch: "trunk" });
    expect(await hasRemote(solo)).toBe(false);
  });

  it("fails soft on a missing folder, a non-repo and an unreachable URL", async () => {
    const missing = await openRepo(path.join(root, "nope"));
    expect(missing.ok).toBe(false);
    expect(missing.error).toMatch(/not a folder/);

    const plain = path.join(root, "plain");
    mkdirSync(plain);
    expect((await openRepo(plain)).error).toMatch(/not a git repo/);

    const gone = await openRepo(pathToFileURL(path.join(root, "missing.git")).href, {
      workspaces: path.join(root, "ws4"),
    });
    expect(gone).toMatchObject({ ok: false, cloned: false });
    expect(gone.error).toMatch(/git clone failed/);
  });

  it("redacts tokens from git errors", async () => {
    const token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
    const runner: Runner = () =>
      Promise.resolve({
        code: 128,
        stdout: "",
        stderr: `fatal: could not read from https://x-access-token:${token}@github.com/acme/widgets.git`,
      });
    const result = await openRepo("acme/widgets", { workspaces: path.join(root, "ws5"), runner });
    expect(result.ok).toBe(false);
    expect(result.error).not.toContain(token);
    expect(result.error).toContain("***");
  });

  it("never throws, even when the runner does", async () => {
    const runner: Runner = () => Promise.reject(new Error("boom"));
    const result = await openRepo("acme/widgets", { workspaces: path.join(root, "ws6"), runner });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("boom");
  });
});

describe("branch, push, pull, sync", { timeout: 180_000 }, () => {
  let a = "";
  let b = "";

  beforeAll(async () => {
    a = (await openRepo(url, { workspaces: path.join(root, "clone a") })).target;
    b = (await openRepo(url, { workspaces: path.join(root, "clone b") })).target;
  });

  it("creates a branch from a base and checks it out", async () => {
    expect(await createBranch(a, "factory/task-1", "main")).toEqual({ ok: true });
    expect(git(a, "symbolic-ref", "--short", "HEAD")).toBe("factory/task-1");
    // again: just checks it out
    git(a, "checkout", "--quiet", "main");
    expect(await createBranch(a, "factory/task-1", "main")).toEqual({ ok: true });
    expect(git(a, "symbolic-ref", "--short", "HEAD")).toBe("factory/task-1");
  });

  it("uses origin/<base> when the base exists only on origin", async () => {
    expect(await createBranch(a, "from-release", "release")).toEqual({ ok: true });
    expect(git(a, "rev-parse", "HEAD")).toBe(git(a, "rev-parse", "origin/release"));
    git(a, "checkout", "--quiet", "factory/task-1");
  });

  it("fails soft on a bad base", async () => {
    const result = await createBranch(a, "x", "no-such-base");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/git checkout -b x failed/);
  });

  it("pushes with upstream and without force", async () => {
    const head = commitFile(a, "feature.txt", "feature\n");
    expect(await push(a, "factory/task-1")).toEqual({ ok: true });
    expect(git(bare, "rev-parse", "refs/heads/factory/task-1")).toBe(head);
    expect(git(a, "rev-parse", "--abbrev-ref", "factory/task-1@{upstream}")).toBe("origin/factory/task-1");

    // a diverged push is refused, not forced
    git(b, "fetch", "--quiet", "origin");
    git(b, "checkout", "--quiet", "-b", "factory/task-1", "origin/factory/task-1");
    commitFile(b, "b.txt", "from b\n");
    git(b, "push", "--quiet", "origin", "factory/task-1");
    git(a, "commit", "--quiet", "--amend", "-m", "rewritten");
    const refused = await push(a, "factory/task-1");
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/git push factory\/task-1 failed/);
    git(a, "reset", "--quiet", "--hard", head);
  });

  it("pulls (fetch + fast-forward only)", async () => {
    const result = await pull(a, "factory/task-1");
    expect(result).toEqual({ ok: true, updated: true, conflicts: [] });
    expect(git(a, "rev-parse", "HEAD")).toBe(git(b, "rev-parse", "HEAD"));
    expect(await pull(a)).toEqual({ ok: true, updated: false, conflicts: [] });
  });

  it("reports a diverged branch instead of merging", async () => {
    commitFile(a, "a-only.txt", "a\n");
    commitFile(b, "b-only.txt", "b\n");
    git(b, "push", "--quiet", "origin", "factory/task-1");
    const result = await pull(a, "factory/task-1");
    expect(result.ok).toBe(false);
    expect(result.updated).toBe(false);
    expect(result.error).toMatch(/fast-forward/);
    git(a, "reset", "--quiet", "--hard", "origin/factory/task-1");
  });

  it("is a no-op for a branch that is not on origin yet", async () => {
    await createBranch(a, "local-only", "main");
    expect(await pull(a)).toEqual({ ok: true, updated: false, conflicts: [] });
    git(a, "checkout", "--quiet", "factory/task-1");
  });

  it("merges origin/base into the branch", async () => {
    commitFile(seed, "base-change.txt", "from base\n");
    git(seed, "push", "--quiet", "origin", "main");
    const result = await syncFromBase(a, "factory/task-1", "main");
    expect(result).toEqual({ ok: true, merged: true, conflicts: [] });
    expect(existsSync(path.join(a, "base-change.txt"))).toBe(true);
    expect(await syncFromBase(a, "factory/task-1", "main")).toEqual({
      ok: true,
      merged: false,
      conflicts: [],
    });
  });

  it("aborts on a conflict and returns the files", async () => {
    commitFile(a, "shared.txt", "branch version\n");
    const before = git(a, "rev-parse", "HEAD");
    commitFile(seed, "shared.txt", "base version\n");
    git(seed, "push", "--quiet", "origin", "main");
    const result = await syncFromBase(a, "factory/task-1", "main");
    expect(result.ok).toBe(false);
    expect(result.conflicts).toEqual(["shared.txt"]);
    expect(result.error).toMatch(/conflicts/);
    expect(git(a, "rev-parse", "HEAD")).toBe(before);
    expect(existsSync(path.join(a, ".git", "MERGE_HEAD"))).toBe(false);
    expect(git(a, "status", "--porcelain")).toBe("");
  });

  it("syncs from a local base when there is no remote", async () => {
    const solo = path.join(root, "solo2");
    mkdirSync(solo);
    git(solo, "init", "--quiet", "-b", "main");
    commitFile(solo, "a.txt", "a\n");
    git(solo, "checkout", "--quiet", "-b", "work");
    git(solo, "checkout", "--quiet", "main");
    commitFile(solo, "b.txt", "b\n");
    expect(await syncFromBase(solo, "work", "main")).toEqual({ ok: true, merged: true, conflicts: [] });
    expect(git(solo, "symbolic-ref", "--short", "HEAD")).toBe("work");
  });

  it("fails soft when pushing without a remote", async () => {
    const result = await push(path.join(root, "solo"), "trunk");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/git push trunk failed/);
  });
});
