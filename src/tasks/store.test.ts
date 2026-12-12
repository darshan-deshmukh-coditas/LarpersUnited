import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ProjectStore,
  TaskStore,
  defaultTitle,
  inboxFile,
  markMergedIntoRun,
  projectIdFor,
} from "./store.js";

describe("task store", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "tasks-store-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("projects are idempotent per target and fill in a missing repoUrl", () => {
    const store = new ProjectStore(path.join(dir, "var", "projects.json"));
    const target = path.join(dir, "repo");
    const first = store.upsert({ name: "repo", target, defaultBranch: "main" });
    expect(first.created).toBe(true);
    expect(first.project.id).toBe(projectIdFor(target));
    const again = store.upsert({
      name: "repo",
      target: `${target}${path.sep}`,
      defaultBranch: "main",
      repoUrl: "https://github.com/o/repo",
    });
    expect(again.created).toBe(false);
    expect(again.project.repoUrl).toBe("https://github.com/o/repo");
    expect(store.list()).toHaveLength(1);
    expect(store.findByTarget(target)?.id).toBe(first.project.id);
    // atomic writes leave no temp files behind
    expect(readdirSync(path.join(dir, "var"))).toEqual(["projects.json"]);
  });

  it("tasks live in <target>/.factory/tasks.json, oldest first, with a default title", () => {
    const tasks = new TaskStore(dir);
    const a = tasks.add(
      { projectId: "p", text: "# Add a filter\nby name" },
      new Date("2026-12-12T10:00:00Z"),
    );
    const b = tasks.add(
      { projectId: "p", title: "Dark mode", text: "add dark mode" },
      new Date("2026-12-12T09:00:00Z"),
    );
    expect(a.title).toBe("Add a filter");
    expect(a.status).toBe("queued");
    expect(tasks.list().map((t) => t.id)).toEqual([b.id, a.id]);
    expect(existsSync(path.join(dir, ".factory", "tasks.json"))).toBe(true);
    const updated = tasks.update(a.id, { status: "failed", error: "x" });
    expect(updated.error).toBe("x");
    expect(tasks.update(a.id, { status: "queued", error: undefined }).error).toBeUndefined();
    expect((JSON.parse(readFileSync(tasks.file, "utf8")) as { tasks: unknown[] }).tasks).toHaveLength(2);
  });

  it("markMergedIntoRun is the inbox consumer's hook", () => {
    const tasks = new TaskStore(dir);
    const t = tasks.add({ projectId: "p", text: "x" });
    const merged = markMergedIntoRun(dir, t.id, "20261212-000000-abcdef");
    expect(merged).toMatchObject({
      status: "merged-into-run",
      runId: "20261212-000000-abcdef",
      branch: "factory/20261212-000000-abcdef",
    });
    expect(inboxFile(dir, "R", t.id)).toBe(path.join(dir, ".factory", "runs", "R", "inbox", `${t.id}.json`));
  });

  it("defaultTitle trims and shortens", () => {
    expect(defaultTitle("\n\n  hello world  \nmore")).toBe("hello world");
    expect(defaultTitle("x".repeat(200))).toHaveLength(120);
  });
});
