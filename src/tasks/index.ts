/** Projects and task queues: the store, the dispatcher and the API routes (see each file). */
import type { Launcher } from "../status/actions.js";
import { Dispatcher } from "./dispatcher.js";
import type { GitHubOps } from "./github.js";
import type { TasksApi } from "./routes.js";
import { ProjectStore } from "./store.js";

export { Dispatcher, type DispatcherDeps } from "./dispatcher.js";
export { loadGitHub, type GitHubOps } from "./github.js";
export { isTasksRoute, routeTasks, type TasksApi, type RouteResult } from "./routes.js";
export * from "./store.js";

export interface TasksOptions {
  /** Default `<factory>/var/projects.json`. */
  projectsFile?: string;
  /** Dispatcher timer in ms (default 5000; 0 = no timer, ticks only after a POST). */
  tickMs?: number;
  github?: GitHubOps;
  log?: (message: string) => void;
}

export function createTasksApi(
  options: TasksOptions,
  base: {
    launcher: Launcher;
    indexFile?: string;
    windowMinutes?: number;
    isAlive?: (pid: number) => boolean;
    now?: () => Date;
    notReady?: () => string | undefined;
  },
): TasksApi {
  const projects = new ProjectStore(options.projectsFile);
  const github = options.github ? () => Promise.resolve(options.github as GitHubOps) : undefined;
  const dispatcher = new Dispatcher({
    projects,
    launcher: base.launcher,
    ...(base.indexFile === undefined ? {} : { indexFile: base.indexFile }),
    ...(base.windowMinutes === undefined ? {} : { windowMinutes: base.windowMinutes }),
    ...(base.isAlive === undefined ? {} : { isAlive: base.isAlive }),
    ...(base.now === undefined ? {} : { now: base.now }),
    ...(github ? { github } : {}),
    ...(options.log ? { log: options.log } : {}),
    ...(base.notReady ? { notReady: base.notReady } : {}),
  });
  return { projects, dispatcher, ...(github ? { github } : {}), ...(base.now ? { now: base.now } : {}) };
}
