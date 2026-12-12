/** Pull requests through the `gh` CLI. Fails soft; the body goes through a temp file, never argv. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { redact } from "./redact.js";
import { defaultRunner, errorOf, type Runner } from "./run.js";

export interface PullRequestInput {
  branch: string;
  base: string;
  title: string;
  body: string;
}

export interface PullRequestResult {
  ok: boolean;
  url?: string;
  /** True when a PR for the branch already existed and its URL was returned. */
  existing?: boolean;
  error?: string;
}

export interface GhDeps {
  runner?: Runner;
}

const URL_RE = /https:\/\/\S+\/pull\/\d+/;

async function existingPr(runner: Runner, target: string, branch: string): Promise<string | undefined> {
  const view = await runner("gh", ["pr", "view", branch, "--json", "url", "--jq", ".url"], {
    cwd: target,
    timeoutMs: 60_000,
  });
  if (view.code !== 0) return undefined;
  const url = view.stdout.trim();
  return url.startsWith("http") ? url : (URL_RE.exec(view.stdout)?.[0] ?? undefined);
}

/**
 * `gh pr create` for `branch` into `base`. If a PR for the branch already exists, returns its URL.
 * The branch must already be pushed (see `push`).
 */
export async function openPullRequest(
  target: string,
  input: PullRequestInput,
  deps: GhDeps = {},
): Promise<PullRequestResult> {
  const runner = deps.runner ?? defaultRunner;
  let dir: string | undefined;
  try {
    dir = mkdtempSync(path.join(os.tmpdir(), "factory-pr-"));
    const bodyFile = path.join(dir, "body.md");
    writeFileSync(bodyFile, input.body, "utf8");

    const created = await runner(
      "gh",
      [
        "pr",
        "create",
        "--head",
        input.branch,
        "--base",
        input.base,
        "--title",
        input.title,
        "--body-file",
        bodyFile,
      ],
      { cwd: target, timeoutMs: 120_000 },
    );
    if (created.code === 0) {
      const url = URL_RE.exec(created.stdout)?.[0] ?? created.stdout.trim().split(/\r?\n/).pop()?.trim();
      return url ? { ok: true, url } : { ok: true };
    }
    // gh says a PR for the branch "already exists": return its URL
    if (/already exists/i.test(`${created.stderr}\n${created.stdout}`)) {
      const url = (await existingPr(runner, target, input.branch)) ?? URL_RE.exec(created.stderr)?.[0];
      if (url) return { ok: true, url, existing: true };
    }
    return { ok: false, error: errorOf(created, "gh pr create") };
  } catch (error) {
    return { ok: false, error: redact(error instanceof Error ? error.message : String(error)) };
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

/** True when `gh` is installed and logged in. */
export async function ghAvailable(deps: GhDeps = {}): Promise<boolean> {
  const runner = deps.runner ?? defaultRunner;
  try {
    const version = await runner("gh", ["--version"], { timeoutMs: 15_000 });
    if (version.code !== 0) return false;
    const auth = await runner("gh", ["auth", "status"], { timeoutMs: 30_000 });
    return auth.code === 0;
  } catch {
    return false;
  }
}
