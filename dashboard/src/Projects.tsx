// Projects: open a repo once, then add tasks to it at any time, even while a run is going (like Claude
// Code on a repo). shadcn/ui only, Multica look; never Sunset UI. Talks to the server's /api/projects and
// /api/tasks routes; a server without them (404) shows an empty state instead of an error.
import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
  ExternalLink,
  Folder,
  FolderGit2,
  GitBranch,
  GitMerge,
  Loader,
  Plus,
  Send,
} from "lucide-react";
import { HttpError, type Fetcher, type Poster, type RunSummary } from "./api";
import { LIFECYCLE_TEXT } from "./ui";
import { runColor, timeAgo } from "./Workspace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/* ---------------- API contract ---------------- */

export type Project = {
  id: string;
  name: string;
  target: string;
  repoUrl?: string;
  defaultBranch: string;
  createdAt: string;
  queued: number;
  running: number;
  done: number;
  liveRunId?: string;
};

export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled" | "merged-into-run";

export type Task = {
  id: string;
  projectId: string;
  title: string;
  text: string;
  status: TaskStatus;
  runId?: string;
  branch?: string;
  prUrl?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

export const projectUrls = {
  projects: () => "/api/projects",
  tasks: (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/tasks`,
  cancelTask: (taskId: string) => `/api/tasks/${encodeURIComponent(taskId)}/cancel`,
};

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const isMissing = (e: unknown): boolean => e instanceof HttpError && e.status === 404;

/** The server may answer with the object itself or wrap it (`{ project }`, `{ projects: [] }`). */
function unwrap<T>(res: unknown, key: string): T {
  if (res && typeof res === "object" && key in res) return (res as Record<string, unknown>)[key] as T;
  return res as T;
}

/** Polls the project list. `available` is false while the server has no /api/projects route. */
export function useProjects(fetcher: Fetcher, pollMs: number) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const list = unwrap<Project[]>(await fetcher(projectUrls.projects()), "projects");
        if (!alive) return;
        setProjects(Array.isArray(list) ? list : []);
        setAvailable(true);
      } catch (e) {
        if (!alive) return;
        if (isMissing(e)) setAvailable(false);
        setProjects((p) => p ?? []);
      }
    };
    void load();
    const id = setInterval(() => void load(), pollMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [fetcher, pollMs, tick]);
  return { projects, available, reload };
}

/* ---------------- sidebar section ---------------- */

export function ProjectsSection({
  projects,
  available,
  selectedId,
  onSelect,
  onOpenRepo,
}: {
  projects: Project[] | null;
  available: boolean;
  selectedId: string | undefined;
  onSelect: (projectId: string) => void;
  onOpenRepo: () => void;
}) {
  return (
    <div className="mb-4">
      <div className="flex items-center justify-between px-2 pb-1 text-[11.5px] font-medium text-muted-foreground">
        Projects
        <Button variant="ghost" size="icon-xs" onClick={onOpenRepo} aria-label="Open repo">
          <Plus />
        </Button>
      </div>
      {projects === null ? (
        <p className="px-2 text-sm text-muted-foreground">Loading…</p>
      ) : projects.length === 0 ? (
        <button
          type="button"
          onClick={onOpenRepo}
          className="mx-1 flex w-[calc(100%-0.5rem)] items-center gap-2 rounded-md border border-dashed px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-zinc-100"
        >
          <FolderGit2 className="size-3.5" />
          {available ? "Open a repo to add tasks" : "Projects need a newer server"}
        </button>
      ) : (
        <ul aria-label="Projects" className="space-y-px">
          {projects.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onSelect(p.id)}
                title={`${p.name} · ${p.repoUrl ?? p.target}`}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-zinc-100",
                  selectedId === p.id && "bg-zinc-200/70 font-medium hover:bg-zinc-200/70",
                )}
              >
                {p.repoUrl ? (
                  <FolderGit2 className="size-4 shrink-0 text-muted-foreground" aria-label="Git repo" />
                ) : (
                  <Folder className="size-4 shrink-0 text-muted-foreground" aria-label="Local folder" />
                )}
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {p.queued > 0 && (
                  <span
                    className="rounded-full bg-zinc-200 px-1.5 text-[10.5px] font-semibold text-zinc-700 tabular-nums"
                    title={`${p.queued} queued`}
                  >
                    {p.queued}
                  </span>
                )}
                {p.liveRunId && (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-blue-500 ring-3 ring-blue-500/20"
                    aria-label="Run live"
                  />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- open repo dialog ---------------- */

export function OpenRepoDialog({
  open,
  poster,
  onClose,
  onOpened,
}: {
  open: boolean;
  poster: Poster;
  onClose: () => void;
  onOpened: (project: Project) => void;
}) {
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (source.trim() === "") return setErr("Enter a GitHub URL or the full path of a folder.");
    setBusy(true);
    setErr(null);
    try {
      const project = unwrap<Project>(
        await poster(projectUrls.projects(), { source: source.trim() }),
        "project",
      );
      setSource("");
      onOpened(project);
    } catch (e2) {
      setErr(
        isMissing(e2) ? "This server does not support projects yet. Restart it after a pull." : message(e2),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setErr(null);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg" aria-label="Open a repo">
        <DialogHeader>
          <DialogTitle>Open a repo</DialogTitle>
          <DialogDescription>
            Open it once, then add tasks to it whenever you like, even while a run is going.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">GitHub URL or local folder</span>
            <Input
              aria-label="GitHub URL or local folder"
              placeholder="https://github.com/org/repo  or  C:\projects\my-app"
              value={source}
              autoFocus
              onChange={(e) => setSource(e.target.value)}
            />
            <span className="block text-xs text-muted-foreground">
              A URL is cloned; a folder is used where it is.
            </span>
          </label>
          {err && (
            <p role="alert" className="text-sm text-destructive">
              {err}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Opening…" : "Open repo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- project view ---------------- */

export function ProjectView({
  project,
  runs,
  fetcher,
  poster,
  pollMs = 3000,
  onOpenRun,
  onChanged,
}: {
  project: Project;
  runs: RunSummary[];
  fetcher: Fetcher;
  poster: Poster;
  pollMs?: number;
  onOpenRun: (runId: string) => void;
  onChanged?: () => void;
}) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const list = unwrap<Task[]>(await fetcher(projectUrls.tasks(project.id)), "tasks");
        if (!alive) return;
        setTasks(Array.isArray(list) ? list : []);
        setMissing(false);
        setErr(null);
      } catch (e) {
        if (!alive) return;
        if (isMissing(e)) {
          setMissing(true);
          setTasks([]);
        } else setErr(message(e));
      }
    };
    void load();
    const id = setInterval(() => void load(), pollMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [fetcher, pollMs, project.id, tick]);

  const liveRun = project.liveRunId ? runs.find((r) => r.runId === project.liveRunId) : undefined;
  const changed = () => {
    reload();
    onChanged?.();
  };

  const cancel = async (taskId: string) => {
    try {
      await poster(projectUrls.cancelTask(taskId), {});
      changed();
    } catch (e) {
      setErr(`Could not cancel: ${message(e)}`);
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 border-b bg-background/95 px-5 pt-4 pb-3 backdrop-blur">
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
          {project.repoUrl ? (
            <a
              href={project.repoUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
            >
              <FolderGit2 className="size-3.5" /> {project.repoUrl.replace(/^https?:\/\//, "")}
              <ExternalLink className="size-3" />
            </a>
          ) : (
            <span className="inline-flex items-center gap-1" title={project.target}>
              <Folder className="size-3.5" /> {project.target}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <GitBranch className="size-3.5" /> {project.defaultBranch}
          </span>
          <span className="tabular-nums">
            {project.queued} queued · {project.running} running · {project.done} done
          </span>
          {project.liveRunId && (
            <button
              type="button"
              onClick={() => onOpenRun(project.liveRunId as string)}
              className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2 py-px text-xs font-medium text-blue-700 hover:bg-blue-100"
              title="Open the live run"
            >
              <Loader className="size-3 animate-spin" />
              Run live{liveRun ? `: ${LIFECYCLE_TEXT[liveRun.lifecycle].label}, ${liveRun.progress}%` : ""}
            </button>
          )}
        </div>
        <TaskComposer
          projectId={project.id}
          live={Boolean(project.liveRunId)}
          disabled={missing}
          poster={poster}
          onAdded={changed}
        />
      </div>

      <div className="px-5 py-4">
        {err && (
          <p
            role="alert"
            className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {err}
          </p>
        )}
        {missing ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            This server has no task list yet. Restart the dashboard after a pull.
          </p>
        ) : tasks === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <TaskList tasks={tasks} onOpenRun={onOpenRun} onCancel={(id) => void cancel(id)} />
        )}
      </div>
    </div>
  );
}

/* ---------------- composer ---------------- */

function TaskComposer({
  projectId,
  live,
  disabled,
  poster,
  onAdded,
}: {
  projectId: string;
  live: boolean;
  disabled: boolean;
  poster: Poster;
  onAdded: () => void;
}) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const submit = async () => {
    if (text.trim() === "") return setErr("Describe the task first.");
    setBusy(true);
    setErr(null);
    try {
      await poster(projectUrls.tasks(projectId), {
        ...(title.trim() ? { title: title.trim() } : {}),
        text,
      });
      setTitle("");
      setText("");
      setSent(live ? "Added. The running run picks it up, or it is queued next." : "Added to the queue.");
      onAdded();
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <form
      aria-label="Add task"
      className="rounded-xl border bg-background shadow-xs focus-within:ring-2 focus-within:ring-ring/30"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Input
        aria-label="Task title"
        placeholder="Title (optional)"
        value={title}
        disabled={disabled}
        onChange={(e) => setTitle(e.target.value)}
        className="h-8 rounded-none border-0 border-b bg-transparent text-sm font-medium shadow-none focus-visible:ring-0"
      />
      <Textarea
        aria-label="Task description"
        placeholder="What should the factory do in this repo?"
        rows={3}
        value={text}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          if (sent) setSent(null);
        }}
        onKeyDown={onKey}
        // Bounded: a long task scrolls inside the box rather than pushing the list away.
        className="field-sizing-fixed h-24 max-h-[30vh] resize-y overflow-y-auto rounded-none border-0 bg-transparent text-sm shadow-none focus-visible:ring-0"
      />
      <div className="flex items-center gap-3 border-t px-3 py-1.5">
        <span
          className={cn("flex-1 text-xs", err ? "text-destructive" : "text-muted-foreground")}
          role={err ? "alert" : undefined}
        >
          {err ??
            sent ??
            (live
              ? "A run is live: this task will be picked up by the running run, or queued next."
              : "Queued, then picked up by the next run.")}
        </span>
        <span className="hidden text-[11px] text-muted-foreground sm:inline">Ctrl/⌘ + Enter</span>
        <Button type="submit" size="sm" disabled={busy || disabled}>
          <Send /> {busy ? "Adding…" : "Add task"}
        </Button>
      </div>
    </form>
  );
}

/* ---------------- task list ---------------- */

const TASK_STATUS: Record<TaskStatus, { label: string; className: string; icon: typeof CircleCheck }> = {
  queued: { label: "Queued", className: "bg-zinc-100 text-zinc-700 border-zinc-200", icon: CircleDashed },
  running: { label: "Running", className: "bg-blue-50 text-blue-700 border-blue-200", icon: Loader },
  done: { label: "Done", className: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: CircleCheck },
  failed: { label: "Failed", className: "bg-red-50 text-red-700 border-red-200", icon: CircleX },
  cancelled: { label: "Cancelled", className: "bg-muted text-muted-foreground", icon: CircleSlash },
  "merged-into-run": {
    label: "In run",
    className: "bg-violet-50 text-violet-700 border-violet-200",
    icon: GitMerge,
  },
};

export function TaskList({
  tasks,
  onOpenRun,
  onCancel,
  now,
}: {
  tasks: Task[];
  onOpenRun: (runId: string) => void;
  onCancel: (taskId: string) => void;
  now?: Date;
}) {
  if (tasks.length === 0)
    return (
      <div className="py-12 text-center">
        <p className="font-medium">No tasks yet</p>
        <p className="text-sm text-muted-foreground">
          Add one above. You can keep adding while a run is going.
        </p>
      </div>
    );
  const sorted = [...tasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <ul aria-label="Tasks" className="divide-y overflow-hidden rounded-xl border bg-background shadow-xs">
      {sorted.map((t) => {
        const s = TASK_STATUS[t.status] ?? TASK_STATUS.queued;
        return (
          <li key={t.id} className="flex items-start gap-3 px-4 py-3" aria-label={`Task ${t.title}`}>
            <Badge
              variant="outline"
              className={cn("mt-0.5 h-5 min-w-[84px] rounded-md font-normal", s.className)}
            >
              <s.icon className={cn(t.status === "running" && "animate-spin")} aria-hidden="true" />
              {s.label}
            </Badge>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-sm font-medium" title={t.text}>
                  {t.title || t.text.split("\n")[0]}
                </span>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {timeAgo(t.updatedAt || t.createdAt, now)}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {t.runId && (
                  <button
                    type="button"
                    onClick={() => onOpenRun(t.runId as string)}
                    className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
                    aria-label={`Open run ${t.runId}`}
                  >
                    <span className="size-2.5 rounded-[3px]" style={{ background: runColor(t.runId) }} />
                    Run {t.runId}
                  </button>
                )}
                {t.branch && (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                    <GitBranch className="size-3" /> {t.branch}
                  </span>
                )}
                {t.prUrl && (
                  <a
                    href={t.prUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                  >
                    Pull request <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
              {t.error && <p className="mt-1 text-xs break-words text-red-700">{t.error}</p>}
            </div>
            {t.status === "queued" && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => onCancel(t.id)}
                aria-label={`Cancel ${t.title}`}
              >
                Cancel
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
