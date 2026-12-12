/**
 * The task-queue API, as pure route handlers (the dashboard server does the HTTP: write checks, body, JSON).
 *
 *   GET  /api/projects                 -> ProjectView[] (counts and liveRunId)
 *   POST /api/projects {source}        -> Project (GitHub URL or local path; idempotent per target)
 *   GET  /api/projects/:id/tasks       -> Task[]
 *   POST /api/projects/:id/tasks {title?, text} -> Task
 *   POST /api/tasks/:id/cancel         -> Task (queued only)
 *
 * A task added while the project has a live run is queued as usual AND dropped into that run's inbox,
 * `<target>/.factory/runs/<runId>/inbox/<taskId>.json`, so the orchestrator can fold it into the live run.
 * Inbox file contract: { id, projectId, title, text, createdAt, runId } (a Task subset). The consumer
 * (not built yet) should call `markMergedIntoRun(target, taskId, runId)` from store.ts when it takes the
 * task, so the dispatcher does not start a separate run for it; tasks it leaves stay queued and run next.
 */
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { runsDir } from "../core/run-store.js";
import type { Dispatcher } from "./dispatcher.js";
import { loadGitHub, repoUrlOf, type GitHubOps } from "./github.js";
import {
  INBOX_DIR,
  TaskStore,
  inboxFile,
  writeJsonAtomic,
  type Project,
  type ProjectStore,
  type Task,
} from "./store.js";

export interface TasksApi {
  projects: ProjectStore;
  dispatcher: Dispatcher;
  github?: () => Promise<GitHubOps>;
  now?: () => Date;
}

export interface RouteResult {
  status: number;
  body: unknown;
}

export const OpenProjectSchema = z.strictObject({
  source: z.string().trim().min(1, "Give a GitHub URL or a local folder").max(2048),
});
export const AddTaskSchema = z.strictObject({
  title: z.string().trim().max(200).optional(),
  text: z.string().trim().min(1, "Describe the task").max(200_000),
});

const PROJECTS = /^\/api\/projects$/;
const PROJECT_TASKS = /^\/api\/projects\/([A-Za-z0-9._-]+)\/tasks$/;
const CANCEL = /^\/api\/tasks\/([A-Za-z0-9._-]+)\/cancel$/;

/** Does this path belong to the task-queue API? */
export function isTasksRoute(pathname: string): boolean {
  return (
    pathname === "/api/projects" ||
    pathname.startsWith("/api/projects/") ||
    pathname.startsWith("/api/tasks/")
  );
}

function issues(error: z.ZodError): string {
  return error.issues.map((i) => i.message).join("; ");
}

/** Run a dispatcher tick without making the caller wait for it. */
function kick(api: TasksApi): void {
  void api.dispatcher.tick().catch(() => undefined);
}

/** Write the task into the live run's inbox (see the file header for the contract). */
export function dropInInbox(project: Project, runId: string, task: Task): string {
  const file = inboxFile(project.target, runId, task.id);
  writeJsonAtomic(file, {
    id: task.id,
    projectId: task.projectId,
    title: task.title,
    text: task.text,
    createdAt: task.createdAt,
    runId,
  });
  return file;
}

/** Remove a task from every run inbox in its project (a cancelled task must not be picked up). */
function removeFromInboxes(target: string, taskId: string): void {
  const dir = runsDir(target);
  if (!existsSync(dir)) return;
  for (const runId of readdirSync(dir)) {
    const file = path.join(dir, runId, INBOX_DIR, `${taskId}.json`);
    if (existsSync(file)) rmSync(file, { force: true });
  }
}

function findTask(
  api: TasksApi,
  taskId: string,
): { project: Project; store: TaskStore; task: Task } | undefined {
  for (const project of api.projects.list()) {
    const store = new TaskStore(project.target);
    const task = store.get(taskId);
    if (task) return { project, store, task };
  }
  return undefined;
}

/** Handle one task-queue request. Undefined when the path is not one of these routes. */
export async function routeTasks(
  method: string,
  pathname: string,
  body: unknown,
  api: TasksApi,
): Promise<RouteResult | undefined> {
  const now = api.now?.() ?? new Date();
  const isGet = method === "GET" || method === "HEAD";
  const isPost = method === "POST";

  if (PROJECTS.test(pathname)) {
    if (isGet) return { status: 200, body: api.projects.list().map((p) => api.dispatcher.view(p)) };
    if (!isPost) return { status: 405, body: { error: "GET or POST" } };
    const parsed = OpenProjectSchema.safeParse(body ?? {});
    if (!parsed.success) return { status: 400, body: { error: issues(parsed.error) } };
    const source = parsed.data.source;
    let opened;
    try {
      const gh = await (api.github ?? loadGitHub)();
      opened = await gh.openRepo(source);
    } catch (error) {
      return { status: 400, body: { error: error instanceof Error ? error.message : String(error) } };
    }
    const repoUrl = repoUrlOf(source, opened);
    const target = path.resolve(opened.target);
    const name = repoUrl
      ? (repoUrl
          .replace(/\.git$/, "")
          .split(/[/:]/)
          .pop() ?? path.basename(target))
      : path.basename(target);
    const { project, created } = api.projects.upsert(
      { name, target, defaultBranch: opened.defaultBranch || "main", ...(repoUrl ? { repoUrl } : {}) },
      now,
    );
    return { status: created ? 201 : 200, body: project };
  }

  const tasksMatch = PROJECT_TASKS.exec(pathname);
  if (tasksMatch?.[1]) {
    const project = api.projects.get(tasksMatch[1]);
    if (!project) return { status: 404, body: { error: `unknown project ${tasksMatch[1]}` } };
    const store = new TaskStore(project.target);
    if (isGet) return { status: 200, body: store.list() };
    if (!isPost) return { status: 405, body: { error: "GET or POST" } };
    const parsed = AddTaskSchema.safeParse(body ?? {});
    if (!parsed.success) return { status: 400, body: { error: issues(parsed.error) } };
    const liveRunId = api.dispatcher.liveRunId(project);
    const task = store.add(
      {
        projectId: project.id,
        text: parsed.data.text,
        ...(parsed.data.title ? { title: parsed.data.title } : {}),
      },
      now,
    );
    if (liveRunId !== undefined) dropInInbox(project, liveRunId, task);
    kick(api);
    return { status: 201, body: task };
  }

  const cancel = CANCEL.exec(pathname);
  if (cancel?.[1]) {
    if (!isPost) return { status: 405, body: { error: "POST only" } };
    const found = findTask(api, cancel[1]);
    if (!found) return { status: 404, body: { error: `unknown task ${cancel[1]}` } };
    if (found.task.status !== "queued") {
      return {
        status: 409,
        body: { error: `Only a queued task can be cancelled; this one is ${found.task.status}` },
      };
    }
    removeFromInboxes(found.project.target, found.task.id);
    return { status: 200, body: found.store.update(found.task.id, { status: "cancelled" }, now) };
  }

  return isTasksRoute(pathname) ? { status: 404, body: { error: "no such route" } } : undefined;
}
