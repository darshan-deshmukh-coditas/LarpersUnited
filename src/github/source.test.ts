import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { cloneDirName, parseRepoSource, workspaceDir } from "./source.js";

const gh = (owner: string, repo: string, branch?: string) => ({
  kind: "github",
  url: `https://github.com/${owner}/${repo}.git`,
  owner,
  repo,
  ...(branch ? { branch } : {}),
});

describe("parseRepoSource", () => {
  it.each([
    ["https://github.com/acme/widgets", gh("acme", "widgets")],
    ["https://github.com/acme/widgets.git", gh("acme", "widgets")],
    ["https://github.com/acme/widgets/", gh("acme", "widgets")],
    ["http://github.com/acme/widgets", gh("acme", "widgets")],
    ["https://www.github.com/acme/widgets", gh("acme", "widgets")],
    ["github.com/acme/widgets", gh("acme", "widgets")],
    ["  https://github.com/acme/widgets  ", gh("acme", "widgets")],
    ["https://github.com/Acme-Co/my.repo_1", gh("Acme-Co", "my.repo_1")],
    ["https://github.com/acme/widgets/tree/dev", gh("acme", "widgets", "dev")],
    ["https://github.com/acme/widgets/tree/feature/login", gh("acme", "widgets", "feature/login")],
    ["https://github.com/acme/widgets/tree/dev/", gh("acme", "widgets", "dev")],
    ["https://github.com/acme/widgets?tab=readme", gh("acme", "widgets")],
    ["https://github.com/acme/widgets#readme", gh("acme", "widgets")],
    ["git@github.com:acme/widgets.git", gh("acme", "widgets")],
    ["git@github.com:acme/widgets", gh("acme", "widgets")],
    ["ssh://git@github.com/acme/widgets.git", gh("acme", "widgets")],
    ["acme/widgets", gh("acme", "widgets")],
    ["acme/widgets.git", gh("acme", "widgets")],
  ])("%s", (input, expected) => {
    expect(parseRepoSource(input)).toEqual(expected);
  });

  it("treats other links and words as paths", () => {
    for (const input of [
      "https://gitlab.com/acme/widgets",
      "https://github.com/acme",
      "https://github.com/acme/widgets/pulls",
      "a/b/c",
    ]) {
      expect(parseRepoSource(input).kind).toBe("path");
    }
  });

  it("resolves a path against the cwd", () => {
    expect(parseRepoSource("./some/dir")).toEqual({ kind: "path", path: path.resolve("./some/dir") });
    const abs = path.resolve(os.tmpdir(), "with space", "repo");
    expect(parseRepoSource(abs)).toEqual({ kind: "path", path: abs });
  });

  describe("on disk", () => {
    let dir = "";
    const cwd = process.cwd();
    afterEach(() => {
      process.chdir(cwd);
      if (dir) rmSync(dir, { recursive: true, force: true });
      dir = "";
    });

    it("prefers an existing folder over o/r shorthand", () => {
      dir = mkdtempSync(path.join(os.tmpdir(), "gh-src-"));
      mkdirSync(path.join(dir, "acme", "widgets"), { recursive: true });
      process.chdir(dir);
      expect(parseRepoSource("acme/widgets")).toEqual({
        kind: "path",
        path: path.join(dir, "acme", "widgets"),
      });
    });
  });

  it("accepts file:// URLs as a clonable remote", () => {
    const bare = path.join(os.tmpdir(), "some dir", "origin.git");
    const url = pathToFileURL(bare).href;
    expect(parseRepoSource(url)).toEqual({ kind: "github", url, owner: "local", repo: "origin" });
  });
});

describe("workspaceDir", () => {
  const saved = process.env.FACTORY_WORKSPACES;
  afterEach(() => {
    if (saved === undefined) delete process.env.FACTORY_WORKSPACES;
    else process.env.FACTORY_WORKSPACES = saved;
  });

  it("defaults to <factory>/var/workspaces", () => {
    delete process.env.FACTORY_WORKSPACES;
    expect(workspaceDir()).toMatch(/[\\/]var[\\/]workspaces$/);
  });

  it("honours FACTORY_WORKSPACES", () => {
    const custom = path.join(os.tmpdir(), "ws here");
    process.env.FACTORY_WORKSPACES = custom;
    expect(workspaceDir()).toBe(path.resolve(custom));
  });

  it("names a clone <owner>__<repo>", () => {
    expect(cloneDirName({ kind: "github", url: "x", owner: "acme", repo: "widgets" })).toBe("acme__widgets");
  });
});
