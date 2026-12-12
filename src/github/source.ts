/** Where a target repo comes from: a GitHub link (or shorthand) or a folder on disk. */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FACTORY_ROOT } from "../core/config.js";

export type RepoSource =
  | { kind: "github"; url: string; owner: string; repo: string; branch?: string }
  | { kind: "path"; path: string };

const NAME = /^[A-Za-z0-9_.-]+$/;

function stripGit(repo: string): string {
  return repo.replace(/\.git$/i, "");
}

function github(owner: string, repoRaw: string, branch?: string): RepoSource | undefined {
  const repo = stripGit(repoRaw);
  if (!NAME.test(owner) || !NAME.test(repo) || repo === "." || repo === "..") return undefined;
  return {
    kind: "github",
    url: `https://github.com/${owner}/${repo}.git`,
    owner,
    repo,
    ...(branch ? { branch } : {}),
  };
}

/**
 * Parse a repo link or path.
 * - `https://github.com/o/r`, `https://github.com/o/r.git`, `.../tree/<branch>` (branch may contain `/`)
 * - `git@github.com:o/r.git`, `ssh://git@github.com/o/r.git`
 * - `o/r` shorthand (unless a folder of that name exists)
 * - `file:///…` URLs (tests, local mirrors): kind `github`, owner `local`, url kept as given
 * - anything else: a path, resolved against the cwd
 */
export function parseRepoSource(input: string): RepoSource {
  const raw = input.trim();

  const https =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s?#]+)(?:\/tree\/([^?#\s]+?))?\/?(?:[?#].*)?$/i.exec(
      raw,
    );
  if (https) {
    const branch = https[3] ? decodeURIComponent(https[3]) : undefined;
    const parsed = github(https[1] ?? "", https[2] ?? "", branch);
    if (parsed) return parsed;
  }

  const ssh = /^(?:ssh:\/\/)?git@github\.com[:/]([^/\s]+)\/([^/\s]+?)\/?$/i.exec(raw);
  if (ssh) {
    const parsed = github(ssh[1] ?? "", ssh[2] ?? "");
    if (parsed) return parsed;
  }

  if (/^file:\/\//i.test(raw)) {
    let local: string;
    try {
      local = fileURLToPath(raw);
    } catch {
      local = raw.replace(/^file:\/\//i, "");
    }
    const repo = stripGit(path.basename(local.replace(/[\\/]+$/, ""))) || "repo";
    return { kind: "github", url: raw, owner: "local", repo };
  }

  const short = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(raw);
  if (short && !existsSync(path.resolve(raw)) && !raw.startsWith(".")) {
    const parsed = github(short[1] ?? "", short[2] ?? "");
    if (parsed) return parsed;
  }

  return { kind: "path", path: path.resolve(raw) };
}

/** Where cloned repos live: `FACTORY_WORKSPACES` or `<factory>/var/workspaces`. */
export function workspaceDir(): string {
  const override = process.env.FACTORY_WORKSPACES?.trim();
  return override ? path.resolve(override) : path.join(FACTORY_ROOT, "var", "workspaces");
}

/** The folder name of a clone: `<owner>__<repo>`. */
export function cloneDirName(source: Extract<RepoSource, { kind: "github" }>): string {
  return `${source.owner}__${source.repo}`;
}
