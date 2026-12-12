/**
 * What a run produced, for the dashboard: the code on the run branch `factory/<runId>` in the target
 * repo (one commit per card), and the files in the run folder. Read-only git, no model.
 */
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { mask } from "../context/truncate.js";

/** A patch longer than this is cut (the panel is not a code review tool). */
export const MAX_PATCH_CHARS = 60_000;

export interface FileChange {
  path: string;
  added: number;
  removed: number;
}

export interface CommitView {
  sha: string;
  short: string;
  subject: string;
  at: string;
  files: FileChange[];
}

export interface CardOutput extends CommitView {
  patch: string;
  truncated: boolean;
}

export interface RunOutput {
  /** The run branch in the target repo. */
  branch: string;
  exists: boolean;
  /** The branch the run started from (main or master), if found. */
  base?: string;
  /** Whether the run branch is already merged into the base branch. */
  merged: boolean;
  commits: CommitView[];
  files: FileChange[];
  /** Files in the run folder worth opening, with their full paths. */
  artifacts: { name: string; path: string; bytes: number }[];
}

function git(target: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      cwd: target,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
  } catch {
    return undefined;
  }
}

function numstat(text: string): FileChange[] {
  return text
    .split("\n")
    .map((line) => /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({
      path: m[3] ?? "",
      added: m[1] === "-" ? 0 : Number(m[1]),
      removed: m[2] === "-" ? 0 : Number(m[2]),
    }));
}

const SEP = "\u001f";

function commitHeader(target: string, rev: string): Omit<CommitView, "files"> | undefined {
  const out = git(target, ["show", "-s", `--format=%H${SEP}%h${SEP}%s${SEP}%cI`, rev]);
  const [sha, short, subject, at] = (out ?? "").trim().split(SEP);
  if (!sha || !short) return undefined;
  return { sha, short, subject: subject ?? "", at: at ?? "" };
}

/** One card's commit: subject, files and the patch (masked, cut at MAX_PATCH_CHARS). */
export function cardOutput(target: string, commit: string): CardOutput | undefined {
  if (!/^[0-9a-f]{4,40}$/i.test(commit)) return undefined;
  const head = commitHeader(target, commit);
  if (!head) return undefined;
  const files = numstat(git(target, ["show", "--numstat", "--format=", head.sha]) ?? "");
  const full = git(target, ["show", "--format=", "--patch", "--no-color", head.sha]) ?? "";
  const truncated = full.length > MAX_PATCH_CHARS;
  return { ...head, files, patch: mask(truncated ? full.slice(0, MAX_PATCH_CHARS) : full), truncated };
}

const ARTIFACTS = ["SPEC.md", "RUN_REPORT.md", "status.md", "PROBLEM.md", "cost.jsonl"];

/** The run branch's commits past its base, the files they change, and the run folder's main files. */
export function runOutput(target: string, runId: string, runDir: string): RunOutput {
  const branch = `factory/${runId}`;
  const artifacts = ARTIFACTS.map((name) => path.join(runDir, name))
    .filter((file) => existsSync(file))
    .map((file) => ({ name: path.basename(file), path: file, bytes: statSync(file).size }));
  const exists = git(target, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]) !== undefined;
  if (!exists) return { branch, exists, merged: false, commits: [], files: [], artifacts };
  const base = ["main", "master"].find(
    (name) => git(target, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]) !== undefined,
  );
  const range = base ? `${base}..${branch}` : branch;
  const shas = (git(target, ["rev-list", "--reverse", range]) ?? "").split("\n").filter(Boolean).slice(-100);
  const commits = shas.flatMap((sha) => {
    const head = commitHeader(target, sha);
    if (!head) return [];
    return [{ ...head, files: numstat(git(target, ["show", "--numstat", "--format=", sha]) ?? "") }];
  });
  const files = base ? numstat(git(target, ["diff", "--numstat", `${base}...${branch}`]) ?? "") : [];
  const merged =
    base !== undefined &&
    commits.length === 0 &&
    git(target, ["merge-base", "--is-ancestor", branch, base]) !== undefined;
  return { branch, exists, ...(base ? { base } : {}), merged, commits, files, artifacts };
}
