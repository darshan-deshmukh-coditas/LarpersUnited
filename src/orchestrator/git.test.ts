// M03.T01: run branch, worktree per card, diff, reset (keeps node_modules) and removal.
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { run } from "../../test/support/run.js";
import { tmpRepo, type TmpRepo } from "../../test/support/tmp-repo.js";
import { FACTORY_ROOT } from "../core/config.js";
import {
  advanceBranch,
  commitAll,
  createWorktree,
  diff,
  ensureRunBranch,
  headOf,
  removeWorktree,
  reset,
  runBranch,
  type Worktree,
} from "./git.js";

let repo: TmpRepo;
const runId = `t01-${String(process.pid)}`;
const created: Worktree[] = [];

beforeAll(async () => {
  repo = await tmpRepo("sample-app", { deps: "none" });
  // Stand-in for installed dependencies: worktrees link to it.
  await fs.mkdir(path.join(repo.dir, "node_modules", "dep"), { recursive: true });
  await fs.writeFile(path.join(repo.dir, "node_modules", "dep", "index.js"), "module.exports = 1;\n");
});

afterAll(async () => {
  for (const wt of created) await removeWorktree(wt);
  await fs.rm(path.join(FACTORY_ROOT, "var", "worktrees", runId), { recursive: true, force: true });
  await repo.cleanup();
});

describe("M03.T01 git helpers and worktrees", () => {
  it("creates the run branch from HEAD once", async () => {
    const head = await ensureRunBranch(repo.dir, runId);
    expect(head).toBe(repo.sha);
    expect(await headOf(repo.dir, runBranch(runId))).toBe(repo.sha);
    expect(await ensureRunBranch(repo.dir, runId)).toBe(repo.sha);
  });

  it("makes var/worktrees/<runId>/<cardId> from the run branch head and records startCommit", async () => {
    const wt = await createWorktree({ target: repo.dir, runId, cardId: "C01" });
    created.push(wt);

    expect(wt.dir).toBe(path.join(FACTORY_ROOT, "var", "worktrees", runId, "C01"));
    expect(wt.startCommit).toBe(repo.sha);
    expect(existsSync(path.join(wt.dir, "server", "app.ts"))).toBe(true);
    expect(lstatSync(path.join(wt.dir, "node_modules")).isSymbolicLink()).toBe(true);
    expect(existsSync(path.join(wt.dir, "node_modules", "dep", "index.js"))).toBe(true);

    const status = await run("git", ["status", "--porcelain"], { cwd: wt.dir });
    expect(status.stdout.trim()).toBe("");
  });

  it("diff lists changed, new and deleted files with their added lines", async () => {
    const wt = created[0];
    if (!wt) throw new Error("no worktree");
    const app = path.join(wt.dir, "server", "app.ts");
    writeFileSync(app, `${readFileSync(app, "utf8")}\nexport const ADDED = 1;\n`);
    await fs.mkdir(path.join(wt.dir, "server", "new"), { recursive: true });
    writeFileSync(
      path.join(wt.dir, "server", "new", "util.ts"),
      "export const x = 2;\nexport const y = 3;\n",
    );
    await fs.rm(path.join(wt.dir, "index.html"));

    const changes = await diff(wt.dir, wt.startCommit);
    const byPath = new Map(changes.files.map((file) => [file.path, file]));

    expect(byPath.get("server/app.ts")?.status).toBe("M");
    expect(byPath.get("server/app.ts")?.added.map((line) => line.text)).toContain("export const ADDED = 1;");
    expect(byPath.get("server/new/util.ts")).toMatchObject({ status: "A" });
    expect(byPath.get("server/new/util.ts")?.added).toEqual([
      { line: 1, text: "export const x = 2;" },
      { line: 2, text: "export const y = 3;" },
    ]);
    expect(byPath.get("index.html")?.status).toBe("D");
    expect([...byPath.keys()].some((p) => p.startsWith("node_modules"))).toBe(false);
    expect(changes.patch).toContain("ADDED");
  });

  it("reset returns to startCommit with no untracked files, keeping node_modules", async () => {
    const wt = created[0];
    if (!wt) throw new Error("no worktree");
    writeFileSync(path.join(wt.dir, "scratch.log"), "junk");
    await reset(wt);

    expect((await diff(wt.dir, wt.startCommit)).files).toEqual([]);
    const status = await run("git", ["status", "--porcelain", "--ignored"], { cwd: wt.dir });
    expect(status.stdout.trim().replace(/\/$/, "")).toBe("!! node_modules");
    expect(existsSync(path.join(wt.dir, "node_modules", "dep", "index.js"))).toBe(true);
    expect(existsSync(path.join(repo.dir, "node_modules", "dep", "index.js"))).toBe(true);
  });

  it("commits in the worktree and fast-forwards the run branch only from the expected head", async () => {
    const wt = await createWorktree({ target: repo.dir, runId, cardId: "C02" });
    created.push(wt);
    writeFileSync(path.join(wt.dir, "server", "extra.ts"), "export const extra = true;\n");
    const sha = await commitAll(wt.dir, "C02: extra");
    expect(sha).toMatch(/^[0-9a-f]{40}$/);

    await expect(advanceBranch(repo.dir, runBranch(runId), sha, "0".repeat(40))).rejects.toThrow();
    await advanceBranch(repo.dir, runBranch(runId), sha, wt.startCommit);
    expect(await headOf(repo.dir, runBranch(runId))).toBe(sha);
  });

  it("removeWorktree deletes the folder but never the target's node_modules", async () => {
    const wt = await createWorktree({ target: repo.dir, runId, cardId: "C03" });
    await removeWorktree(wt);
    expect(existsSync(wt.dir)).toBe(false);
    expect(existsSync(path.join(repo.dir, "node_modules", "dep", "index.js"))).toBe(true);
    const list = await run("git", ["worktree", "list"], { cwd: repo.dir });
    expect(list.stdout).not.toContain("C03");
  });
});
