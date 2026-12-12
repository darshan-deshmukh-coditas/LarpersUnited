import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isEmptyTarget, seedIfEmpty, STARTER_DIR } from "./seed.js";

const temp: string[] = [];
afterEach(() => {
  for (const d of temp.splice(0)) rmSync(d, { recursive: true, force: true });
});

function folder(name = "My Todo"): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "factory-seed-"));
  temp.push(root);
  const dir = path.join(root, name);
  mkdirSync(dir);
  return dir;
}

const gitOut = (dir: string, args: string[]) =>
  execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();

describe("seedIfEmpty", () => {
  it("copies the starter into an empty git repo with a .factory folder and commits it", async () => {
    const dir = folder();
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    mkdirSync(path.join(dir, ".factory", "runs"), { recursive: true });
    writeFileSync(path.join(dir, ".factory", "runs", "state.json"), "{}");

    const result = await seedIfEmpty(dir);

    expect(result.seeded).toBe(true);
    if (!result.seeded) return;
    expect(result.gitInit).toBe(false);
    expect(gitOut(dir, ["rev-parse", "HEAD"])).toBe(result.commit);
    const files = gitOut(dir, ["ls-files"]).split("\n");
    expect(files).toContain("package.json");
    expect(files).toContain("package-lock.json");
    expect(files.some((f) => f.startsWith(".factory"))).toBe(false);
    expect(files.some((f) => f.includes("node_modules"))).toBe(false);
    expect(gitOut(dir, ["status", "--porcelain"])).toBe("");
    const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as {
      name: string;
      scripts: Record<string, string>;
    };
    expect(pkg.name).toBe("my-todo");
    expect(Object.keys(pkg.scripts)).toEqual(
      expect.arrayContaining(["test", "lint", "typecheck", "build", "start"]),
    );
  });

  it("runs git init when the empty folder is not a repo yet", async () => {
    const dir = folder();
    const result = await seedIfEmpty(dir);
    expect(result).toMatchObject({ seeded: true, gitInit: true });
    expect(existsSync(path.join(dir, ".git"))).toBe(true);
  });

  it("never touches a folder that already has files", async () => {
    const dir = folder();
    writeFileSync(path.join(dir, "README.md"), "mine\n");
    expect(isEmptyTarget(dir)).toBe(false);
    expect(await seedIfEmpty(dir)).toEqual({ seeded: false });
    expect(existsSync(path.join(dir, "package.json"))).toBe(false);
  });

  it("fails clearly when the starter is missing", async () => {
    const dir = folder();
    await expect(seedIfEmpty(dir, path.join(STARTER_DIR, "nope"))).rejects.toThrow(/Starter app not found/);
  });
});
