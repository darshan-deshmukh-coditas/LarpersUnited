// M00.T03: tmpRepo copies a fixture into a fresh temp git repo with one "baseline" commit.
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { run } from "./run.js";
import { tmpRepo, type TmpRepo } from "./tmp-repo.js";

describe("M00.T03 tmpRepo", () => {
  let repo: TmpRepo | undefined;

  afterAll(async () => {
    await repo?.cleanup();
  });

  it("copies the sample app into a temp git repo with one baseline commit", async () => {
    repo = await tmpRepo("sample-app", { deps: "none" });

    expect(path.resolve(repo.dir).startsWith(path.resolve(os.tmpdir()))).toBe(true);
    expect(existsSync(path.join(repo.dir, "package.json"))).toBe(true);
    expect(existsSync(path.join(repo.dir, "server", "app.ts"))).toBe(true);
    expect(existsSync(path.join(repo.dir, "node_modules"))).toBe(false);
    expect(repo.sha).toMatch(/^[0-9a-f]{40}$/);

    const log = await run("git", ["log", "--format=%H %s"], { cwd: repo.dir });
    expect(log.stdout.trim().split("\n")).toEqual([`${repo.sha} baseline`]);

    const status = await run("git", ["status", "--porcelain"], { cwd: repo.dir });
    expect(status.stdout.trim()).toBe("");
  });

  it("cleanup removes the temp dir", async () => {
    const other = await tmpRepo("sample-app", { deps: "none" });
    await other.cleanup();
    expect(existsSync(other.dir)).toBe(false);
  });
});
