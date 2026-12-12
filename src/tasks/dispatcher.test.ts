// The dispatcher with a fake launcher (no process is started), fake liveness and a fake GitHub.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RunIndex } from "../core/run-index.js";
import { RunStore } from "../core/run-store.js";
import type { LaunchRequest } from "../status/actions.js";
import { Dispatcher } from "./dispatcher.js";
import type { GitHubOps } from "./github.js";
import { ProjectStore, TaskStore, type Project } from "./store.js";

describe("task dispatcher", () => {
  let dir: string;
  let target: string;
  let projects: ProjectStore;
  let project: Project;
  let alive: Set<number>;
  let launches: LaunchRequest[];
  let nextPid: number;
  let github: GitHubOps & {
    push: ReturnType<typeof vi.fn>;
    openPullRequest: ReturnType<typeof vi.fn>;
  };
  let commits: number;

  const make = (overrides: Partial<ConstructorParameters<typeof Dispatcher>[0]> = {}) =>
    new Dispatcher({
      projects,
      indexFile: path.join(dir, "runs.json"),
      launcher: (request) => {
        launches.push(request);
        const pid = nextPid++;
        alive.add(pid);
        return { pid, command: "fake" };
      },
      isAlive: (pid) => alive.has(pid),
      github: () => Promise.resolve(github),
      commitsOf: () => commits,
      ...overrides,
    });

  const endRun = (runId: string, station: "done" | "build") => {
    const store = RunStore.open(target, runId);
    store.updateState((s) => ({ ...s, station }));
    alive.clear();
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "tasks-dispatch-"));
    target = path.join(dir, "repo");
    mkdirSync(path.join(target, ".git"), { recursive: true });
    writeFileSync(path.join(target, "README.md"), "x");
    projects = new ProjectStore(path.join(dir, "projects.json"));
    project = projects.upsert({ name: "repo", target, defaultBranch: "main" }).project;
    alive = new Set();
    launches = [];
    nextPid = 1000;
    commits = 0;
    github = {
      openRepo: vi.fn(),
      push: vi.fn(() => ({ ok: true })),
      openPullRequest: vi.fn(() => ({ ok: true, url: "https://github.com/o/repo/pull/7" })),
      redact: (t: string) => t.replace(/ghp_\w+/g, "***"),
    };
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("starts the oldest queued task, one run at a time, then the next when it ends", async () => {
    const tasks = new TaskStore(target);
    const a = tasks.add({ projectId: project.id, text: "first task" }, new Date("2026-12-12T08:00:00Z"));
    const b = tasks.add({ projectId: project.id, text: "second task" }, new Date("2026-12-12T09:00:00Z"));
    const d = make();

    await d.tick();
    expect(launches).toHaveLength(1);
    const running = tasks.get(a.id);
    expect(running?.status).toBe("running");
    expect(running?.branch).toBe(`factory/${running?.runId ?? ""}`);
    expect(tasks.get(b.id)?.status).toBe("queued");
    expect(new RunIndex(path.join(dir, "runs.json")).find(running?.runId ?? "")).toBeDefined();
    expect(RunStore.open(target, running?.runId ?? "").dir).toBeTruthy();
    expect(d.view(project)).toMatchObject({
      counts: { queued: 1, running: 1, done: 0 },
      liveRunId: running?.runId,
    });

    await d.tick(); // still live: nothing new
    expect(launches).toHaveLength(1);

    endRun(running?.runId ?? "", "done");
    await d.tick();
    expect(tasks.get(a.id)?.status).toBe("done");
    expect(tasks.get(b.id)?.status).toBe("running");
    expect(launches).toHaveLength(2);
    // eslint-disable-next-line @typescript-eslint/unbound-method -- mock assertion only
    expect(github.push).not.toHaveBeenCalled(); // no repoUrl
  });

  it("a run waiting on a question still holds the project; a stopped run fails the task", async () => {
    const tasks = new TaskStore(target);
    const a = tasks.add({ projectId: project.id, text: "one" });
    tasks.add({ projectId: project.id, text: "two" }, new Date(Date.now() + 1000));
    const d = make();
    await d.tick();
    const runId = tasks.get(a.id)?.runId ?? "";
    RunStore.open(target, runId).updateState((s) => ({
      ...s,
      questions: [
        {
          id: "Q1",
          station: "specify",
          reason: "spec-conflict",
          text: "?",
          askedAt: new Date().toISOString(),
        },
      ],
    }));
    alive.clear();
    await d.tick();
    expect(tasks.get(a.id)?.status).toBe("running");
    expect(launches).toHaveLength(1);

    RunStore.open(target, runId).updateState((s) => ({ ...s, questions: [] }));
    await d.tick();
    expect(tasks.get(a.id)).toMatchObject({ status: "failed" });
    expect(tasks.get(a.id)?.error).toMatch(/stopped/);
    expect(launches).toHaveLength(2);
  });

  it("does not start while another (manual) run on the project is alive", async () => {
    const manual = RunStore.create(target);
    manual.writeText("logs/process.json", JSON.stringify({ pid: 42, mode: "start", startedAt: "x" }));
    new RunIndex(path.join(dir, "runs.json")).record({
      runId: manual.runId,
      target,
      startedAt: "2026-01-01",
    });
    alive.add(42);
    new TaskStore(target).add({ projectId: project.id, text: "wait" });
    const d = make();
    await d.tick();
    expect(launches).toHaveLength(0);
    expect(d.liveRunId(project)).toBe(manual.runId);
  });

  it("pushes and opens a PR after a run with commits on a GitHub project; fails soft", async () => {
    projects = new ProjectStore(path.join(dir, "projects-gh.json"));
    project = projects.upsert({
      name: "repo",
      target,
      defaultBranch: "develop",
      repoUrl: "https://github.com/o/repo",
    }).project;
    const tasks = new TaskStore(target);
    const a = tasks.add({ projectId: project.id, title: "Add filter", text: "filter by name" });
    const d = make();
    await d.tick();
    const runId = tasks.get(a.id)?.runId ?? "";
    writeFileSync(
      path.join(RunStore.open(target, runId).dir, "RUN_REPORT.md"),
      Array.from({ length: 100 }, (_, i) => `line ${String(i)}`).join("\n"),
    );
    commits = 2;
    endRun(runId, "done");
    await d.tick();
    // eslint-disable-next-line @typescript-eslint/unbound-method -- mock assertion only
    expect(github.push).toHaveBeenCalledWith(target, `factory/${runId}`);
    const [, req] = github.openPullRequest.mock.calls[0] as [
      string,
      { branch: string; base: string; title: string; body: string },
    ];
    expect(req).toMatchObject({ branch: `factory/${runId}`, base: "develop", title: "Add filter" });
    expect(req.body.split("\n")).toHaveLength(60);
    expect(tasks.get(a.id)).toMatchObject({ status: "done", prUrl: "https://github.com/o/repo/pull/7" });

    // a failing push is recorded, redacted, and does not throw
    const b = tasks.add({ projectId: project.id, text: "second" });
    github.push.mockImplementation(() => {
      throw new Error("auth failed for ghp_secret123");
    });
    await d.tick();
    const runB = tasks.get(b.id)?.runId ?? "";
    endRun(runB, "done");
    await d.tick();
    const failed = tasks.get(b.id);
    expect(failed?.status).toBe("done");
    expect(failed?.prUrl).toBeUndefined();
    expect(failed?.error).toBe("Pull request not opened: auth failed for ***");
  });

  it("a start that fails marks the task failed; an unbuilt factory keeps it queued", async () => {
    const tasks = new TaskStore(target);
    const a = tasks.add({ projectId: project.id, text: "x" });
    await make({ notReady: () => "not built" }).tick();
    expect(tasks.get(a.id)).toMatchObject({ status: "queued", error: "not built" });
    expect(launches).toHaveLength(0);
    rmSync(path.join(target, ".git"), { recursive: true });
    await make().tick();
    expect(tasks.get(a.id)?.status).toBe("failed");
  });
});
