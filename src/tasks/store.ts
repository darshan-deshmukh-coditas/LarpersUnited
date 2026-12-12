/**
 * Projects and their task queues.
 *
 * A project is a repo the user opened once (a local folder or a cloned GitHub repo). Many tasks are added
 * to it over time; the dispatcher (dispatcher.ts) runs them one at a time, oldest first.
 *
 * - Projects live in the factory repo: `<factory>/var/projects.json` ({ projects: Project[] }).
 * - Tasks live in the target repo: `<target>/.factory/tasks.json` ({ tasks: Task[] }).
 *
 * Every write is atomic (temp file + rename), so a reader in another process (the run process, a CLI)
 * never sees half a file. Two writers can still lose an update to each other; the server is the main writer.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import { FACTORY_ROOT } from "../core/config.js";
import { FACTORY_DIR, runsDir } from "../core/run-store.js";

export const DEFAULT_PROJECTS_FILE = path.join(FACTORY_ROOT, "var", "projects.json");
export const TASKS_FILE = "tasks.json";
/** Inbox for tasks added while a run is going: `<target>/.factory/runs/<runId>/inbox/<taskId>.json`. */
export const INBOX_DIR = "inbox";

export const TASK_STATUSES = ["queued", "running", "done", "failed", "cancelled", "merged-into-run"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  target: z.string().min(1),
  repoUrl: z.string().optional(),
  defaultBranch: z.string(),
  createdAt: z.string(),
});
export type Project = z.infer<typeof ProjectSchema>;

const TaskSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  title: z.string(),
  text: z.string(),
  status: z.enum(TASK_STATUSES),
  runId: z.string().optional(),
  branch: z.string().optional(),
  prUrl: z.string().optional(),
  error: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Task = z.infer<typeof TaskSchema>;

/** A project as `GET /api/projects` returns it. */
export interface ProjectView extends Project {
  counts: { queued: number; running: number; done: number };
  /** Same numbers, flat, for callers that read `project.queued`. */
  queued: number;
  running: number;
  done: number;
  /** The run going on this project now, or null. */
  liveRunId: string | null;
}

/** Atomic JSON write: a temp file next to the target, then rename over it. */
export function writeJsonAtomic(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${String(process.pid)}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  try {
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/** A folder compared without case on Windows, through its real path, without trailing slashes. */
export function targetKey(target: string): string {
  let full = path.resolve(target);
  try {
    full = realpathSync.native(full);
  } catch {
    /* a folder that is gone: compare as written */
  }
  const r = full.replace(/[\\/]+$/, "");
  return process.platform === "win32" ? r.toLowerCase() : r;
}

export function projectIdFor(target: string): string {
  return `p-${createHash("sha1").update(targetKey(target)).digest("hex").slice(0, 10)}`;
}

export function newTaskId(now = new Date()): string {
  return `t-${now.getTime().toString(36)}-${randomBytes(3).toString("hex")}`;
}

/** The title a task gets when none is given: its first non-empty line, at most 120 characters. */
export function defaultTitle(text: string): string {
  const line =
    text
      .split(/\r?\n/)
      .find((l) => l.trim() !== "")
      ?.trim() ?? "Untitled task";
  const plain = line.replace(/^#+\s*/, "");
  return plain.length > 120 ? `${plain.slice(0, 117)}...` : plain;
}

export class ProjectStore {
  constructor(readonly file: string = DEFAULT_PROJECTS_FILE) {}

  list(): Project[] {
    if (!existsSync(this.file)) return [];
    const raw = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
    return z.object({ projects: z.array(ProjectSchema) }).parse(raw).projects;
  }

  get(id: string): Project | undefined {
    return this.list().find((p) => p.id === id);
  }

  findByTarget(target: string): Project | undefined {
    const key = targetKey(target);
    return this.list().find((p) => targetKey(p.target) === key);
  }

  /** Add a project, or return the one already open on that folder (filling in a repoUrl it lacked). */
  upsert(input: Omit<Project, "id" | "createdAt">, now = new Date()): { project: Project; created: boolean } {
    const projects = this.list();
    const key = targetKey(input.target);
    const index = projects.findIndex((p) => targetKey(p.target) === key);
    const existing = index >= 0 ? projects[index] : undefined;
    if (existing) {
      if (input.repoUrl === undefined || existing.repoUrl !== undefined)
        return { project: existing, created: false };
      const updated = { ...existing, repoUrl: input.repoUrl };
      projects[index] = updated;
      writeJsonAtomic(this.file, { projects });
      return { project: updated, created: false };
    }
    const project: Project = {
      id: projectIdFor(input.target),
      name: input.name,
      target: input.target,
      ...(input.repoUrl === undefined ? {} : { repoUrl: input.repoUrl }),
      defaultBranch: input.defaultBranch,
      createdAt: now.toISOString(),
    };
    writeJsonAtomic(this.file, { projects: [...projects, project] });
    return { project, created: true };
  }
}

/** The task queue of one target repo, `<target>/.factory/tasks.json`. */
export class TaskStore {
  readonly file: string;

  constructor(readonly target: string) {
    this.file = path.join(path.resolve(target), FACTORY_DIR, TASKS_FILE);
  }

  /** Every task, oldest first. */
  list(): Task[] {
    if (!existsSync(this.file)) return [];
    const raw = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
    const tasks = z.object({ tasks: z.array(TaskSchema) }).parse(raw).tasks;
    return [...tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  get(id: string): Task | undefined {
    return this.list().find((t) => t.id === id);
  }

  add(input: { projectId: string; title?: string; text: string }, now = new Date()): Task {
    const stamp = now.toISOString();
    const title = input.title?.trim() ? input.title.trim() : defaultTitle(input.text);
    const task: Task = {
      id: newTaskId(now),
      projectId: input.projectId,
      title,
      text: input.text,
      status: "queued",
      createdAt: stamp,
      updatedAt: stamp,
    };
    writeJsonAtomic(this.file, { tasks: [...this.list(), task] });
    return task;
  }

  /** Change one task (read, patch, atomic write). Fields set to undefined in `patch` are removed. */
  update(id: string, patch: Partial<Omit<Task, "id" | "projectId" | "createdAt">>, now = new Date()): Task {
    const tasks = this.list();
    const index = tasks.findIndex((t) => t.id === id);
    const current = tasks[index];
    if (!current) throw new Error(`No task ${id}`);
    const merged = Object.fromEntries(
      Object.entries({ ...current, ...patch, updatedAt: now.toISOString() }).filter(
        ([, v]) => v !== undefined,
      ),
    );
    const next = TaskSchema.parse(merged);
    tasks[index] = next;
    writeJsonAtomic(this.file, { tasks });
    return next;
  }
}

/** Where a task added during run `runId` is dropped for that run to pick up. */
export function inboxFile(target: string, runId: string, taskId: string): string {
  return path.join(runsDir(target), runId, INBOX_DIR, `${taskId}.json`);
}

/**
 * Mark a task as folded into a live run (for the consumer of the inbox: the orchestrator, when it takes a
 * task from `inbox/`). The dispatcher then never starts a separate run for it.
 */
export function markMergedIntoRun(target: string, taskId: string, runId: string, now = new Date()): Task {
  return new TaskStore(target).update(
    taskId,
    { status: "merged-into-run", runId, branch: `factory/${runId}` },
    now,
  );
}
