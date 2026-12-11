import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fixturePath, REPO_ROOT } from "./paths.js";
import { run } from "./run.js";

export interface TmpRepo {
  /** Absolute path of the temp git repo. */
  dir: string;
  /** SHA of the "baseline" commit. */
  sha: string;
  /** Delete the temp repo. Safe to call more than once. */
  cleanup: () => Promise<void>;
}

export interface TmpRepoOptions {
  /**
   * `link` (default when the fixture has a package-lock.json): link a cached, shared
   * `node_modules` into the copy after the baseline commit. `none`: no dependencies.
   */
  deps?: "link" | "none";
}

/** Folders never copied from a fixture. */
const SKIP = new Set(["node_modules", "dist", "dist-server", "coverage"]);

const GIT_IDENTITY = ["-c", "user.name=factory-test", "-c", "user.email=factory-test@localhost"];

/**
 * Copy a fixture (a name under test/fixtures/ or an absolute path) into a fresh temp dir,
 * `git init` it, commit everything as "baseline", and return the dir and commit SHA.
 */
export async function tmpRepo(fixture: string, options: TmpRepoOptions = {}): Promise<TmpRepo> {
  const source = path.isAbsolute(fixture) ? fixture : fixturePath(fixture);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `factory-${path.basename(source)}-`));
  const cleanup = async () => {
    await unlinkIfLink(path.join(dir, "node_modules"));
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };

  try {
    await fs.cp(source, dir, {
      recursive: true,
      filter: (src) => !SKIP.has(path.basename(src)),
    });
    await git(dir, ["init", "-q", "-b", "main"]);
    await git(dir, ["add", "-A"]);
    await git(dir, [...GIT_IDENTITY, "commit", "-q", "--no-verify", "-m", "baseline"]);
    const sha = (await git(dir, ["rev-parse", "HEAD"])).trim();

    const hasLock = existsSync(path.join(source, "package-lock.json"));
    if ((options.deps ?? (hasLock ? "link" : "none")) === "link") {
      const modules = await cachedNodeModules(source);
      await fs.symlink(
        modules,
        path.join(dir, "node_modules"),
        process.platform === "win32" ? "junction" : "dir",
      );
    }
    return { dir, sha, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/**
 * Install a fixture's dependencies once with `npm ci` into
 * `var/cache/fixture-deps/<name>-<lockhash>/` and return its `node_modules` path.
 * Parallel callers each install into a staging dir; the first rename wins.
 */
export async function cachedNodeModules(fixtureDir: string): Promise<string> {
  const lock = await fs.readFile(path.join(fixtureDir, "package-lock.json"));
  const hash = createHash("sha256").update(lock).digest("hex").slice(0, 16);
  const cacheRoot = path.join(REPO_ROOT, "var", "cache", "fixture-deps");
  const target = path.join(cacheRoot, `${path.basename(fixtureDir)}-${hash}`);
  const modules = path.join(target, "node_modules");
  // `npm ci` writes node_modules/.package-lock.json last: without it the cache is partial or was
  // emptied through a link, so throw it away and install again.
  if (existsSync(path.join(modules, ".package-lock.json"))) return modules;
  if (existsSync(target))
    await fs.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

  await fs.mkdir(cacheRoot, { recursive: true });
  const staging = await fs.mkdtemp(path.join(cacheRoot, ".staging-"));
  try {
    await fs.copyFile(path.join(fixtureDir, "package.json"), path.join(staging, "package.json"));
    await fs.writeFile(path.join(staging, "package-lock.json"), lock);
    const result = await run("npm", ["ci", "--no-audit", "--no-fund"], {
      cwd: staging,
      shell: process.platform === "win32",
    });
    if (result.code !== 0) {
      throw new Error(`npm ci failed for ${fixtureDir}:\n${result.stdout}\n${result.stderr}`);
    }
    try {
      await fs.rename(staging, target);
    } catch (error) {
      if (!existsSync(path.join(modules, ".package-lock.json"))) throw error; // someone else won the race; otherwise a real failure
    }
  } finally {
    await fs.rm(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return modules;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await run("git", args, { cwd });
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}

async function unlinkIfLink(p: string): Promise<void> {
  try {
    const stat = await fs.lstat(p);
    if (stat.isSymbolicLink()) await fs.unlink(p);
  } catch {
    // missing: nothing to do
  }
}
