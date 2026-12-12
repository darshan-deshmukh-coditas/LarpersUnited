/**
 * The GitHub operations the task queue needs, behind one interface.
 *
 * The real implementation lives in `src/github/` (openRepo, push, openPullRequest, redact). It is loaded
 * at run time so this folder builds and tests even before that module exists; until it does, a local
 * fallback opens local folders only and never pushes or opens pull requests.
 */
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

export interface OpenedRepo {
  target: string;
  source?: unknown;
  defaultBranch: string;
  cloned?: boolean;
}

export interface GitHubOps {
  openRepo(input: string): OpenedRepo | Promise<OpenedRepo>;
  push(target: string, branch: string): unknown;
  openPullRequest(
    target: string,
    request: { branch: string; base: string; title: string; body: string },
  ): { ok: boolean; url?: string; error?: string } | Promise<{ ok: boolean; url?: string; error?: string }>;
  redact?(text: string): string;
}

/** A GitHub URL, `git@github.com:` address or other remote URL (not a local path). */
export function isRemoteSource(input: string): boolean {
  return /^(https?:\/\/|ssh:\/\/|git@)/i.test(input.trim());
}

function git(cwd: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
  } catch {
    return undefined;
  }
}

/** Fallback used until `src/github/` exists: local folders only, no push, no pull requests. */
export const localGitHub: GitHubOps = {
  openRepo(input) {
    if (isRemoteSource(input))
      throw new Error("Opening a GitHub URL needs the github module (src/github), which is not available");
    const target = path.resolve(input.trim());
    if (!existsSync(target) || !statSync(target).isDirectory())
      throw new Error(`That folder does not exist: ${target}`);
    const branch = git(target, ["symbolic-ref", "--short", "HEAD"]);
    return { target, source: target, defaultBranch: branch || "main", cloned: false };
  },
  push() {
    return { ok: false, error: "github module not available" };
  },
  openPullRequest() {
    return { ok: false, error: "github module not available" };
  },
};

// A non-literal specifier keeps tsc from requiring the module at build time.
const GITHUB_MODULE: string = "../github/index.js";

let cached: Promise<GitHubOps> | undefined;

/** The real GitHub module when it is there, else the local fallback. Loaded once. */
export function loadGitHub(): Promise<GitHubOps> {
  cached ??= (async () => {
    try {
      const mod = (await import(GITHUB_MODULE)) as Partial<GitHubOps>;
      if (
        typeof mod.openRepo === "function" &&
        typeof mod.openPullRequest === "function" &&
        typeof mod.push === "function"
      ) {
        return mod as GitHubOps;
      }
    } catch {
      /* not built yet */
    }
    return localGitHub;
  })();
  return cached;
}

/** The repo URL to remember for a project: the source when it was a remote, else none. */
export function repoUrlOf(input: string, opened: OpenedRepo): string | undefined {
  const source = opened.source;
  if (typeof source === "string" && isRemoteSource(source)) return source;
  if (source !== null && typeof source === "object") {
    const s = source as Record<string, unknown>;
    for (const key of ["url", "repoUrl", "cloneUrl", "httpsUrl"]) {
      const v = s[key];
      if (typeof v === "string" && isRemoteSource(v)) return v;
    }
  }
  return isRemoteSource(input) ? input.trim() : undefined;
}
