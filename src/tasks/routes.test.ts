// Task-queue routes: pure handlers, then the same routes through the dashboard server (port 0, fake launcher).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LaunchRequest } from "../status/actions.js";
import { startDashboard } from "../status/server.js";
import { Dispatcher } from "./dispatcher.js";
import type { GitHubOps } from "./github.js";
import { routeTasks, type TasksApi } from "./routes.js";
import { ProjectStore, TaskStore, type Project, type Task } from "./store.js";

describe("task routes", () => {
  let dir: string;
  let target: string;
  let api: TasksApi;
  let alive: Set<number>;
  let launches: LaunchRequest[];
  let github: GitHubOps;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "tasks-routes-"));
    target = path.join(dir, "repo");
    mkdirSync(path.join(target, ".git"), { recursive: true });
    writeFileSync(path.join(target, "README.md"), "x");
    alive = new Set();
    launches = [];
    github = {
      openRepo: vi.fn((input: string) =>
        input.startsWith("https://")
          ? { target, source: { url: input }, defaultBranch: "main", cloned: true }
          : { target: input, source: input, defaultBranch: "master", cloned: false },
      ),
      push: vi.fn(),
      openPullRequest: vi.fn(() => ({ ok: true })),
    };
    const projects = new ProjectStore(path.join(dir, "projects.json"));
    let pid = 500;
    const dispatcher = new Dispatcher({
      projects,
      indexFile: path.join(dir, "runs.json"),
      launcher: (r) => {
        launches.push(r);
        alive.add(pid);
        return { pid: pid++, command: "fake" };
      },
      isAlive: (p) => alive.has(p),
      github: () => Promise.resolve(github),
    });
    api = { projects, dispatcher, github: () => Promise.resolve(github) };
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("opens a project once per target, from a URL or a path", async () => {
    const first = await routeTasks(
      "POST",
      "/api/projects",
      { source: "https://github.com/o/my-app.git" },
      api,
    );
    expect(first?.status).toBe(201);
    const project = first?.body as Project;
    expect(project).toMatchObject({
      name: "my-app",
      repoUrl: "https://github.com/o/my-app.git",
      defaultBranch: "main",
    });
    const again = await routeTasks("POST", "/api/projects", { source: target }, api);
    expect(again?.status).toBe(200);
    expect((again?.body as Project).id).toBe(project.id);
    expect((await routeTasks("POST", "/api/projects", {}, api))?.status).toBe(400);
    const list = await routeTasks("GET", "/api/projects", undefined, api);
    expect(list?.body).toEqual([
      expect.objectContaining({
        id: project.id,
        counts: { queued: 0, running: 0, done: 0 },
        liveRunId: null,
      }),
    ]);
  });

  it("adds tasks, starts the first, drops mid-run tasks in the run inbox, cancels queued ones", async () => {
    const project = (await routeTasks("POST", "/api/projects", { source: target }, api))?.body as Project;
    const t1 = (
      await routeTasks("POST", `/api/projects/${project.id}/tasks`, { text: "Add a filter\nby name" }, api)
    )?.body as Task;
    expect(t1).toMatchObject({ title: "Add a filter", status: "queued", projectId: project.id });
    await api.dispatcher.tick();
    const runId = new TaskStore(target).get(t1.id)?.runId ?? "";
    expect(runId).not.toBe("");
    expect(launches).toHaveLength(1);

    const t2 = (
      await routeTasks("POST", `/api/projects/${project.id}/tasks`, { title: "Dark", text: "dark mode" }, api)
    )?.body as Task;
    expect(t2.status).toBe("queued");
    const inbox = path.join(target, ".factory", "runs", runId, "inbox", `${t2.id}.json`);
    expect(JSON.parse(readFileSync(inbox, "utf8"))).toMatchObject({
      id: t2.id,
      title: "Dark",
      text: "dark mode",
      runId,
    });
    await api.dispatcher.tick();
    expect(launches).toHaveLength(1);

    const list = (await routeTasks("GET", `/api/projects/${project.id}/tasks`, undefined, api))
      ?.body as Task[];
    expect(list.map((t) => t.status)).toEqual(["running", "queued"]);

    const cancelled = await routeTasks("POST", `/api/tasks/${t2.id}/cancel`, {}, api);
    expect(cancelled).toMatchObject({ status: 200, body: { status: "cancelled" } });
    expect(existsSync(inbox)).toBe(false);
    expect((await routeTasks("POST", `/api/tasks/${t1.id}/cancel`, {}, api))?.status).toBe(409);
    expect((await routeTasks("POST", "/api/tasks/nope/cancel", {}, api))?.status).toBe(404);
    expect((await routeTasks("GET", "/api/projects/nope/tasks", undefined, api))?.status).toBe(404);
    expect((await routeTasks("POST", `/api/projects/${project.id}/tasks`, { text: "  " }, api))?.status).toBe(
      400,
    );
    expect(await routeTasks("GET", "/api/runs", undefined, api)).toBeUndefined();
  });

  it("serves the routes through the dashboard server with the write checks", async () => {
    const server = await startDashboard({
      port: 0,
      indexFile: path.join(dir, "runs.json"),
      modelsFile: path.join(dir, "no-models.yaml"),
      launcher: (r) => {
        launches.push(r);
        return { pid: 777, command: "fake" };
      },
      isAlive: () => true,
      tasks: { projectsFile: path.join(dir, "srv-projects.json"), tickMs: 0, github },
    });
    try {
      const base = `http://127.0.0.1:${String(server.port)}`;
      const headers = { "content-type": "application/json", origin: base };
      const refused = await fetch(`${base}/api/projects`, {
        method: "POST",
        headers: { ...headers, origin: "http://evil.example" },
        body: JSON.stringify({ source: target }),
      });
      expect(refused.status).toBe(403);
      const noJson = await fetch(`${base}/api/projects`, {
        method: "POST",
        headers: { origin: base },
        body: "x",
      });
      expect(noJson.status).toBe(403);
      const created = await fetch(`${base}/api/projects`, {
        method: "POST",
        headers,
        body: JSON.stringify({ source: target }),
      });
      expect(created.status).toBe(201);
      const project = (await created.json()) as Project;
      const added = await fetch(`${base}/api/projects/${project.id}/tasks`, {
        method: "POST",
        headers,
        body: JSON.stringify({ text: "do it" }),
      });
      expect(added.status).toBe(201);
      await vi.waitFor(() => {
        expect(launches).toHaveLength(1);
      });
      const tasks = (await (await fetch(`${base}/api/projects/${project.id}/tasks`)).json()) as Task[];
      expect(tasks[0]?.status).toBe("running");
      const projects = (await (await fetch(`${base}/api/projects`)).json()) as { liveRunId: string | null }[];
      expect(projects[0]?.liveRunId).toBe(tasks[0]?.runId);
    } finally {
      await server.close();
    }
  });
});
