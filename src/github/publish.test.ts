/** publishRun against a local bare repo as origin, with gh stubbed. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RunStore } from "../core/run-store.js";
import { mergeRun } from "../status/merge.js";
import { acceptanceSection, publishRun } from "./publish.js";
import { defaultRunner, type Runner } from "./run.js";
import { githubSettings } from "./settings.js";

const ID = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"];
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", [...ID, ...args], { cwd, encoding: "utf8", windowsHide: true }).trim();

let root = "";
let bare = "";
let work = "";
let store: RunStore;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "factory-publish-"));
  bare = path.join(root, "origin.git");
  work = path.join(root, "work");
  git(root, "init", "--quiet", "--bare", "-b", "main", bare);
  git(root, "clone", "--quiet", bare, work);
  git(work, "checkout", "--quiet", "-b", "main");
  writeFileSync(path.join(work, "README.md"), "hi\n");
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "init");
  git(work, "push", "--quiet", "-u", "origin", "main");
  store = RunStore.create(work, { runId: "r1" });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function addRunCommit(): void {
  git(work, "checkout", "--quiet", "-b", "factory/r1");
  writeFileSync(path.join(work, "a.txt"), "a\n");
  git(work, "add", "a.txt");
  git(work, "commit", "--quiet", "-m", "card");
  git(work, "checkout", "--quiet", "main");
}

function stubGh(prs: Map<string, string>, calls: string[][]): Runner {
  return (cmd, args, opts) => {
    if (cmd !== "gh") return defaultRunner(cmd, args, opts);
    calls.push([...args]);
    const branch = args[2] ?? "";
    if (args[1] === "view") {
      const url = prs.get(branch);
      return Promise.resolve(
        url ? { code: 0, stdout: `${url}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "no pr" },
      );
    }
    if (args[1] === "create") {
      const head = args[args.indexOf("--head") + 1] ?? "";
      const url = "https://github.com/o/r/pull/7";
      prs.set(head, url);
      return Promise.resolve({ code: 0, stdout: `${url}\n`, stderr: "" });
    }
    return Promise.resolve({ code: 0, stdout: "", stderr: "" });
  };
}

const ON = { FACTORY_GITHUB: "on" };

describe("publishRun", () => {
  it("skips when there is no run branch", async () => {
    const r = await publishRun({ store }, { final: true, env: ON, runner: stubGh(new Map(), []) });
    expect(r.skipped).toMatch(/no branch/);
    expect(store.loadState().github).toBeUndefined();
  });

  it("skips a non-GitHub origin unless FACTORY_GITHUB=on", async () => {
    addRunCommit();
    const r = await publishRun({ store }, { final: true, env: {}, runner: stubGh(new Map(), []) });
    expect(r.skipped).toMatch(/not GitHub/);
  });

  it("pushes the branch, opens a draft PR, then marks it ready when final", async () => {
    addRunCommit();
    writeFileSync(
      path.join(store.dir, "SPEC.md"),
      "# Spec\n\n## Acceptance criteria\n\n- AC1 works\n\n## Other\n\nx\n",
    );
    const prs = new Map<string, string>();
    const calls: string[][] = [];
    const runner = stubGh(prs, calls);
    const events: unknown[] = [];
    const ctx = { store, events: { append: (e: unknown) => (events.push(e), e) as never } };

    const draft = await publishRun(ctx, { final: false, env: ON, runner });
    expect(draft.github?.push?.ok).toBe(true);
    expect(git(bare, "rev-parse", "--verify", "refs/heads/factory/r1")).toMatch(/^[0-9a-f]{40}$/);
    expect(draft.github?.pr).toMatchObject({ ok: true, draft: true, url: "https://github.com/o/r/pull/7" });
    const create = calls.find((c) => c[1] === "create") ?? [];
    expect(create).toContain("--draft");
    expect(store.loadState().github).toMatchObject({ owner: "local", repo: "origin", base: "main" });
    expect(events.map((e) => (e as { type: string }).type)).toEqual(["github.push", "github.pr"]);

    const final = await publishRun(ctx, { final: true, env: ON, runner });
    expect(final.github?.pr).toMatchObject({ ok: true, draft: false });
    expect(calls.some((c) => c[1] === "edit")).toBe(true);
    expect(calls.some((c) => c[1] === "ready")).toBe(true);

    // a published run is merged via its PR, never locally
    expect(() => mergeRun(store, () => false)).toThrow(/merge via the PR/);
  });

  it("fails soft when gh fails", async () => {
    addRunCommit();
    const runner: Runner = (cmd, args, opts) =>
      cmd === "gh"
        ? Promise.resolve({ code: 1, stdout: "", stderr: "gh: not logged in" })
        : defaultRunner(cmd, args, opts);
    const r = await publishRun({ store }, { final: true, env: ON, runner });
    expect(r.github?.push?.ok).toBe(true);
    expect(r.github?.pr).toMatchObject({ ok: false });
  });

  it("FACTORY_GITHUB_PR=off pushes only; FACTORY_GITHUB=off does nothing", async () => {
    addRunCommit();
    const calls: string[][] = [];
    const r = await publishRun(
      { store },
      { final: true, env: { ...ON, FACTORY_GITHUB_PR: "off" }, runner: stubGh(new Map(), calls) },
    );
    expect(r.github?.push?.ok).toBe(true);
    expect(r.github?.pr).toBeUndefined();
    expect(calls).toEqual([]);
    const off = await publishRun({ store }, { final: true, env: { FACTORY_GITHUB: "off" } });
    expect(off.skipped).toMatch(/off/);
  });
});

describe("helpers", () => {
  it("acceptanceSection takes only that section", () => {
    expect(acceptanceSection("# S\n## Acceptance criteria\n- a\n- b\n## Next\n- c\n")).toBe("- a\n- b");
  });
  it("githubSettings defaults", () => {
    expect(githubSettings({})).toEqual({
      enabled: undefined,
      push: "end",
      pr: "auto",
      workspaces: undefined,
    });
    expect(
      githubSettings({ FACTORY_GITHUB: "off", FACTORY_GITHUB_PUSH: "each-card", FACTORY_GITHUB_PR: "ready" }),
    ).toMatchObject({
      enabled: false,
      push: "each-card",
      pr: "ready",
    });
  });
});
