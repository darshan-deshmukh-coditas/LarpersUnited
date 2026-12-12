// "Add task to this run": a compact input under the run header, so adding work mid-run is obvious.
// Finds the run's project by target (creating it from the target if there is none yet), POSTs the task,
// then lists the run's pending added tasks with their status. shadcn/ui only; never Sunset UI.
import { useEffect, useState, type FormEvent } from "react";
import { CircleDashed, GitMerge, ListPlus, Loader } from "lucide-react";
import type { Fetcher, Poster } from "./api";
import { projectUrls, type Project, type Task } from "./Projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Same folder whatever the slashes, trailing slash or drive-letter case. */
export const sameTarget = (a: string, b: string): boolean => {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return norm(a) === norm(b);
};

const PENDING: Task["status"][] = ["queued", "running", "merged-into-run"];

export function AddTaskInline({
  runId,
  target,
  live,
  projects,
  fetcher,
  poster,
  onProjectCreated,
  pollMs = 3000,
}: {
  runId: string;
  target: string;
  live: boolean;
  projects: Project[] | null;
  fetcher: Fetcher;
  poster: Poster;
  onProjectCreated?: () => void;
  pollMs?: number;
}) {
  const known = projects?.find((p) => sameTarget(p.target, target));
  const [created, setCreated] = useState<Project | undefined>(undefined);
  const project = known ?? created;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tick, setTick] = useState(0);

  const projectId = project?.id;
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    const load = async () => {
      try {
        const res = await fetcher(projectUrls.tasks(projectId));
        const list = (Array.isArray(res) ? res : (res as { tasks?: Task[] }).tasks) ?? [];
        if (alive) setTasks(list);
      } catch {
        // no task route yet: show nothing
      }
    };
    void load();
    const id = setInterval(() => void load(), pollMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [fetcher, pollMs, projectId, tick]);

  useEffect(() => {
    if (!toast?.ok) return;
    const id = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(id);
  }, [toast]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() === "") return;
    setBusy(true);
    setToast(null);
    try {
      let p = project;
      if (!p) {
        const res = (await poster(projectUrls.projects(), { source: target })) as
          Project | { project: Project };
        p = "project" in res ? res.project : res;
        setCreated(p);
        onProjectCreated?.();
      }
      await poster(projectUrls.tasks(p.id), { text: text.trim() });
      setText("");
      setToast({
        ok: true,
        text: live
          ? "Queued: the running run will pick it up."
          : "Queued: the next run on this repo picks it up.",
      });
      setTick((t) => t + 1);
    } catch (e2) {
      setToast({
        ok: false,
        text: `Could not add the task: ${e2 instanceof Error ? e2.message : String(e2)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const pending = tasks.filter(
    (t) => PENDING.includes(t.status) && (t.runId === runId || (!t.runId && t.status === "queued")),
  );

  return (
    <div className="shrink-0 border-b bg-background px-4 py-2" aria-label="Add task to this run">
      <form onSubmit={(e) => void submit(e)} className="flex items-center gap-2">
        <ListPlus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <Input
          aria-label="Add task to this run"
          placeholder={
            live ? "Add a task to this run (it is picked up while running)" : "Add a task to this repo"
          }
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-7 flex-1 text-[13px]"
        />
        <Button type="submit" size="xs" disabled={busy || text.trim() === ""}>
          {busy ? "Adding…" : "Add task"}
        </Button>
      </form>
      {toast && (
        <p
          role={toast.ok ? "status" : "alert"}
          className={cn("mt-1.5 text-xs", toast.ok ? "text-emerald-700" : "text-destructive")}
        >
          {toast.text}
        </p>
      )}
      {pending.length > 0 && (
        <ul aria-label="Added tasks" className="mt-1.5 flex flex-wrap gap-1.5">
          {pending.map((t) => (
            <li
              key={t.id}
              title={t.text}
              className="inline-flex max-w-[320px] items-center gap-1 rounded-md border bg-zinc-50 px-1.5 py-px text-[11.5px]"
            >
              {t.status === "running" ? (
                <Loader className="size-3 shrink-0 animate-spin text-blue-600" />
              ) : t.status === "merged-into-run" ? (
                <GitMerge className="size-3 shrink-0 text-violet-600" />
              ) : (
                <CircleDashed className="size-3 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate">{t.title || t.text.split("\n")[0]}</span>
              <span className="shrink-0 text-muted-foreground">
                · {t.status === "merged-into-run" ? "in run" : t.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
