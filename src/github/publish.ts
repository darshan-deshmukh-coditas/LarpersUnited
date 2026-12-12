/**
 * Publish a run to GitHub: push `factory/<runId>`, create or update its PR (draft until final), record
 * `state.github` and emit `github.push` / `github.pr`. Fails soft: every problem is a note, never a failed run.
 * Switches: src/github/settings.ts (FACTORY_GITHUB, FACTORY_GITHUB_PUSH, FACTORY_GITHUB_PR).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RunStore } from "../core/run-store.js";
import type { RunState } from "../core/schemas.js";
import type { EventLog } from "../status/events.js";
import { redact } from "./redact.js";
import { push } from "./repo.js";
import { defaultRunner, type Runner } from "./run.js";
import { githubSettings } from "./settings.js";
import { parseRepoSource } from "./source.js";

export interface PublishContext {
  store: RunStore;
  events?: Pick<EventLog, "append">;
}

export interface PublishOptions {
  /** True when the run finished: the PR leaves draft (unless FACTORY_GITHUB_PR=draft). */
  final: boolean;
  runner?: Runner;
  env?: Record<string, string | undefined>;
}

export type GithubState = NonNullable<RunState["github"]>;

export interface PublishResult {
  skipped?: string;
  github?: GithubState;
}

const BODY_CAP = 60_000;
const PR_URL = /https:\/\/\S+\/pull\/\d+/;

async function gitOut(runner: Runner, cwd: string, args: string[]): Promise<string | undefined> {
  const r = await runner("git", args, { cwd, timeoutMs: 60_000 });
  return r.code === 0 ? r.stdout.trim() : undefined;
}

/** owner/repo of `origin`, or undefined when there is no remote. `github` is false for non-GitHub remotes. */
async function remoteOf(
  runner: Runner,
  target: string,
): Promise<{ url: string; owner: string; repo: string; github: boolean } | undefined> {
  const url = await gitOut(runner, target, ["remote", "get-url", "origin"]);
  if (!url) return undefined;
  try {
    const source = parseRepoSource(url);
    if (source.kind === "github")
      return { url: source.url, owner: source.owner, repo: source.repo, github: source.owner !== "local" };
  } catch {
    // fall through
  }
  const repo = path.basename(url).replace(/\.git$/i, "") || "repo";
  return { url, owner: "local", repo, github: false };
}

async function baseOf(runner: Runner, target: string): Promise<string> {
  const head = await gitOut(runner, target, [
    "symbolic-ref",
    "--quiet",
    "--short",
    "refs/remotes/origin/HEAD",
  ]);
  if (head) return head.replace(/^origin\//, "");
  for (const name of ["main", "master"]) {
    if (
      (await gitOut(runner, target, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`])) !== undefined
    )
      return name;
  }
  return "main";
}

function readIf(file: string): string {
  try {
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  } catch {
    return "";
  }
}

/** The acceptance-criteria section of SPEC.md (heading containing "acceptance"), else "". */
export function acceptanceSection(spec: string): string {
  const lines = spec.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s.*acceptance/i.test(l));
  if (start < 0) return "";
  const level = /^#+/.exec(lines[start] ?? "")?.[0].length ?? 2;
  const end = lines.findIndex((l, i) => i > start && new RegExp(`^#{1,${level}}\\s`).test(l));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join("\n")
    .trim();
}

export function prBody(store: RunStore, state: RunState, final: boolean): string {
  const criteria = acceptanceSection(readIf(path.join(store.dir, "SPEC.md")));
  const cards = Object.entries(state.cards);
  const report = readIf(path.join(store.dir, "RUN_REPORT.md")).trim();
  const parts = [
    `Software factory run \`${store.runId}\`${final ? "" : " (partial: the run stopped before the end)"}.`,
    "",
    "## Acceptance criteria",
    "",
    criteria || "_No SPEC.md acceptance criteria yet._",
    "",
    "## Cards",
    "",
    ...(cards.length === 0
      ? ["_No cards._"]
      : [
          "| Card | Status | Attempts | Model |",
          "| --- | --- | --- | --- |",
          ...cards.map(([id, c]) => `| ${id} | ${c.status} | ${c.attempts} | ${c.model ?? ""} |`),
        ]),
    "",
    "## Run report",
    "",
    report || "_No RUN_REPORT.md yet._",
    "",
  ];
  let body = redact(parts.join("\n"));
  if (body.length > BODY_CAP) body = `${body.slice(0, BODY_CAP)}\n\n_(truncated)_\n`;
  return body;
}

async function createOrUpdatePr(
  runner: Runner,
  target: string,
  input: { branch: string; base: string; title: string; body: string; draft: boolean },
): Promise<{ ok: boolean; url?: string; error?: string }> {
  let dir: string | undefined;
  try {
    dir = mkdtempSync(path.join(os.tmpdir(), "factory-pr-"));
    const bodyFile = path.join(dir, "body.md");
    writeFileSync(bodyFile, input.body, "utf8");
    const opts = { cwd: target, timeoutMs: 120_000 };
    const view = await runner("gh", ["pr", "view", input.branch, "--json", "url", "--jq", ".url"], opts);
    const existing =
      view.code === 0 ? (PR_URL.exec(view.stdout)?.[0] ?? (view.stdout.trim() || undefined)) : undefined;
    if (existing) {
      const edit = await runner(
        "gh",
        ["pr", "edit", input.branch, "--title", input.title, "--body-file", bodyFile],
        opts,
      );
      if (edit.code !== 0)
        return { ok: false, url: existing, error: redact(edit.stderr || "gh pr edit failed") };
      if (!input.draft) await runner("gh", ["pr", "ready", input.branch], opts);
      return { ok: true, url: existing };
    }
    const args = [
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
    ];
    if (input.draft) args.push("--draft");
    const created = await runner("gh", args, opts);
    if (created.code !== 0)
      return { ok: false, error: redact(created.stderr || created.stdout || "gh pr create failed") };
    const url = PR_URL.exec(created.stdout)?.[0] ?? created.stdout.trim().split(/\r?\n/).pop()?.trim();
    return url ? { ok: true, url } : { ok: true };
  } catch (error) {
    return { ok: false, error: redact(error instanceof Error ? error.message : String(error)) };
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

/** Push the run branch and open or update its PR. Never throws. */
export async function publishRun(ctx: PublishContext, options: PublishOptions): Promise<PublishResult> {
  const { store } = ctx;
  const runner = options.runner ?? defaultRunner;
  const settings = githubSettings(options.env ?? process.env);
  const emit = (type: string, data: unknown) => {
    try {
      ctx.events?.append({ runId: store.runId, station: "deploy", type, data });
    } catch {
      // events are best effort
    }
  };
  try {
    if (settings.enabled === false) return { skipped: "FACTORY_GITHUB=off" };
    const target = store.target;
    const remote = await remoteOf(runner, target);
    if (!remote) return { skipped: "no origin remote" };
    if (settings.enabled === undefined && !remote.github) return { skipped: "origin is not GitHub" };
    const branch = `factory/${store.runId}`;
    if (
      (await gitOut(runner, target, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])) ===
      undefined
    )
      return { skipped: `no branch ${branch}` };

    const state = store.loadState();
    const base = state.github?.base ?? (await baseOf(runner, target));
    // a branch with no commits beyond base has nothing to publish
    const ahead = await gitOut(runner, target, ["rev-list", "--count", `${base}..${branch}`]);
    if (ahead === "0") return { skipped: "no commits beyond base" };

    const github: GithubState = {
      url: redact(remote.url),
      owner: remote.owner,
      repo: remote.repo,
      base,
      ...(state.github ?? {}),
    };
    github.base = base;
    const at = () => new Date().toISOString();

    if (settings.push !== "off") {
      const pushed = await push(target, branch, { runner });
      github.push = { ok: pushed.ok, at: at(), ...(pushed.error ? { error: redact(pushed.error) } : {}) };
      emit("github.push", { branch, ...github.push });
    }

    if (settings.pr !== "off" && github.push?.ok !== false) {
      const draft = settings.pr === "draft" || (settings.pr === "auto" && !options.final);
      const title = `factory: run ${store.runId}${options.final ? "" : " (partial)"}`;
      const pr = await createOrUpdatePr(runner, target, {
        branch,
        base,
        title,
        body: prBody(store, state, options.final),
        draft,
      });
      github.pr = {
        ok: pr.ok,
        at: at(),
        draft,
        ...(pr.url ? { url: pr.url } : {}),
        ...(pr.error ? { error: pr.error } : {}),
      };
      emit("github.pr", github.pr);
    }

    store.updateState((s) => ({ ...s, github }));
    return { github };
  } catch (error) {
    const message = redact(error instanceof Error ? error.message : String(error));
    emit("github.error", { error: message });
    return { skipped: `error: ${message}` };
  }
}
