// The factory's home screen: a Multica-style workspace (shadcn/ui). Every run the factory knows shows up
// on one board; a run opens its own board, an Overview and the Details tabs.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { FileText, FolderGit2, LayoutGrid, Loader, Play, Plus, Square } from "lucide-react";
import {
  defaultFetcher,
  defaultPoster,
  formatMinutes,
  urls,
  type FactoryEvent,
  type Fetcher,
  type Poster,
  type QuestionView,
  type RunDetail,
  type RunSummary,
} from "./api";
import { AddTaskInline } from "./AddTaskInline";
import { OutputTab } from "./Output";
import { OpenRepoDialog, ProjectView, ProjectsSection, useProjects } from "./Projects";
import { StatusLine } from "./StatusLine";
import { LIFECYCLE_TEXT } from "./ui";
import { PipelineExplainer } from "./Views";
import { Overview } from "./run/Overview";
import { Details } from "./run/Details";
import { Report } from "./run/Report";
import {
  Board,
  CardPanel,
  Rail,
  Sidebar,
  isWorking,
  liveRunIds,
  runColor,
  type BoardCard,
  type BoardData,
  type Page,
  type ViewId,
} from "./Workspace";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export const TAIL_CAP = 500;
export type Mode = "simple" | "detailed";
type RunTab = "board" | "output" | "overview" | "details" | "report";

export type AppProps = { fetcher?: Fetcher; poster?: Poster; pollMs?: number; initialMode?: Mode };

function storedTab(): RunTab {
  try {
    const t = localStorage.getItem("factory.tab");
    return t === "overview" || t === "details" || t === "output" || t === "report" ? t : "board";
  } catch {
    return "board";
  }
}

const LIFE_BADGE: Record<string, string> = {
  muted: "bg-muted text-muted-foreground",
  info: "bg-blue-50 text-blue-700 border-blue-200",
  ok: "bg-emerald-50 text-emerald-700 border-emerald-200",
  warn: "bg-amber-50 text-amber-800 border-amber-200",
  bad: "bg-red-50 text-red-700 border-red-200",
};

export function App({
  fetcher = defaultFetcher,
  poster = defaultPoster,
  pollMs = 4000,
  initialMode,
}: AppProps) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [page, setPage] = useState<Page>("work");
  const [view, setView] = useState<ViewId>("all");
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [tab, setTabState] = useState<RunTab>(initialMode === "detailed" ? "details" : storedTab());
  const [card, setCard] = useState<{ runId: string; cardId: string } | undefined>(undefined);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  // Events stay polled for the activity views; the run tabs no longer read them here.
  const [, setEvents] = useState<FactoryEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [showOpenRepo, setShowOpenRepo] = useState(false);
  const [projectId, setProjectId] = useState<string | undefined>(undefined);
  const {
    projects,
    available: projectsAvailable,
    reload: reloadProjects,
  } = useProjects(fetcher, Math.min(pollMs, 3000));
  const [showQuestions, setShowQuestions] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const lastTs = useRef<{ run?: string; ts?: string }>({});
  const [tick, setTick] = useState(0);

  const setTab = (t: RunTab) => {
    setTabState(t);
    try {
      localStorage.setItem("factory.tab", t);
    } catch {
      // storage unavailable
    }
  };
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // Escape closes the card panel (the dialogs close themselves on Escape).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !showNew && !showQuestions && !showOpenRepo) setCard(undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showNew, showQuestions, showOpenRepo]);

  // The board across runs, and the selected run's detail and events.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const b = (await fetcher(urls.board())) as BoardData;
        if (!alive) return;
        setBoard(b);
        if (!selected) {
          setDetail(null);
          setError(null);
          return;
        }
        const [d, ev] = await Promise.all([
          fetcher(urls.run(selected)) as Promise<RunDetail>,
          fetcher(
            urls.events(selected, lastTs.current.run === selected ? lastTs.current.ts : undefined),
          ) as Promise<FactoryEvent[]>,
        ]);
        if (!alive) return;
        setDetail(d);
        if (lastTs.current.run !== selected) {
          lastTs.current = { run: selected };
          setEvents(ev.slice(-TAIL_CAP));
        } else if (ev.length > 0) {
          setEvents((prev) => [...prev, ...ev].slice(-TAIL_CAP));
        }
        const last = ev.at(-1);
        if (last) lastTs.current = { run: selected, ts: last.ts };
        setError(null);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const id = setInterval(() => void load(), pollMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [fetcher, pollMs, selected, tick]);

  const runs = board?.runs ?? [];
  const allCards = board?.cards ?? [];
  const inbox = runs.reduce((n, r) => n + r.openQuestions, 0);
  const openQs = detail?.questions.filter((q) => q.open) ?? [];
  const runId = detail?.runId;
  const titleOf = (id: string) => runs.find((r) => r.runId === id)?.title ?? detail?.title ?? id;

  const boardCards: BoardCard[] = selected
    ? (detail?.cards ?? allCards.filter((c) => c.runId === selected)).map((c) => ({ ...c, runId: selected }))
    : view === "working"
      ? allCards.filter((c) => isWorking(c) && liveRunIds(runs).has(c.runId))
      : view === "needs-you"
        ? allCards.filter((c) => c.status === "paused" || c.status === "parked")
        : allCards;
  const live = liveRunIds(runs);
  const working = (selected ? boardCards : allCards).filter((c) => isWorking(c) && live.has(c.runId)).length;

  const project = projectId ? projects?.find((p) => p.id === projectId) : undefined;
  const openProject = (id: string) => {
    setPage("work");
    setProjectId(id);
    setSelected(undefined);
    setDetail(null);
    setCard(undefined);
  };

  const openRun = (id: string) => {
    setPage("work");
    setProjectId(undefined);
    setSelected(id);
    setDetail(null);
    setEvents([]);
    setCard(undefined);
  };
  const openView = (v: ViewId) => {
    setPage("work");
    setProjectId(undefined);
    setView(v);
    setSelected(undefined);
    setDetail(null);
    setCard(undefined);
  };

  const resume = async () => {
    if (!runId) return;
    try {
      await poster(urls.resume(runId), {});
      setNotice("Resumed. The factory continues from where it stopped.");
      refresh();
    } catch (e) {
      setNotice(`Could not resume: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const stop = async () => {
    if (!runId || !window.confirm("Stop this run? You can resume it later.")) return;
    try {
      await poster(urls.stop(runId), {});
      setNotice("Stopped. Resume it whenever you are ready.");
      refresh();
    } catch (e) {
      setNotice(`Could not stop: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const viewName = { all: "All cards", working: "Agents' work", "needs-you": "Needs you" }[view];
  const life = detail ? LIFECYCLE_TEXT[detail.lifecycle] : undefined;

  return (
    <TooltipProvider delayDuration={300}>
      <div
        className={cn(
          "grid h-screen bg-background text-foreground antialiased",
          card ? "grid-cols-[60px_252px_minmax(0,1fr)_440px]" : "grid-cols-[60px_252px_minmax(0,1fr)]",
        )}
      >
        <Rail page={page} inbox={inbox} onPage={setPage} onNew={() => setShowNew(true)} />
        <Sidebar
          board={board}
          view={view}
          runId={page === "work" ? selected : undefined}
          onView={openView}
          onRun={openRun}
          onCard={(r, c) => {
            openRun(r);
            setTab("board");
            setCard({ runId: r, cardId: c });
          }}
          onNew={() => setShowNew(true)}
          viewsOff={page === "work" && project !== undefined}
          projects={
            <ProjectsSection
              projects={projects}
              available={projectsAvailable}
              selectedId={page === "work" ? projectId : undefined}
              onSelect={openProject}
              onOpenRepo={() => setShowOpenRepo(true)}
            />
          }
        />

        <main className="flex min-w-0 flex-col overflow-hidden">
          <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4">
            {page === "inbox" ? (
              <div className="flex items-center gap-2 text-sm font-medium">Inbox</div>
            ) : project && !selected ? (
              <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <FolderGit2 className="size-4 shrink-0 text-muted-foreground" />
                <span className="max-w-[340px] truncate" title={project.target}>
                  {project.name}
                </span>
                <span className="font-normal text-muted-foreground">· project</span>
              </div>
            ) : selected ? (
              <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <span className="size-3 shrink-0 rounded-[3px]" style={{ background: runColor(selected) }} />
                <span className="max-w-[340px] truncate" title={selected}>
                  {titleOf(selected)}
                </span>
                {life && (
                  <Badge
                    variant="outline"
                    className={cn("h-5 rounded-md font-normal", LIFE_BADGE[life.tone])}
                    title={life.help}
                  >
                    {life.label}
                  </Badge>
                )}
                <Tabs value={tab} onValueChange={(v) => setTab(v as RunTab)} className="ml-2">
                  <TabsList className="h-7">
                    <TabsTrigger value="board" className="px-2.5 text-xs">
                      Board
                    </TabsTrigger>
                    <TabsTrigger value="output" className="px-2.5 text-xs">
                      Output
                    </TabsTrigger>
                    <TabsTrigger value="overview" className="px-2.5 text-xs">
                      Overview
                    </TabsTrigger>
                    <TabsTrigger value="details" className="px-2.5 text-xs">
                      Details
                    </TabsTrigger>
                    <TabsTrigger value="report" className="px-2.5 text-xs">
                      Report
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm font-medium">
                <LayoutGrid className="size-4 text-muted-foreground" /> {viewName}
                <span className="font-normal text-muted-foreground">· {runs.length} runs</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              {working > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                  <Loader className="size-3 animate-spin" /> {working} {working === 1 ? "agent" : "agents"}{" "}
                  working
                </span>
              )}
              {detail?.preview?.url && (
                <Button variant="outline" size="sm" asChild>
                  <a href={detail.preview.url} target="_blank" rel="noreferrer">
                    Open app ↗
                  </a>
                </Button>
              )}
              {detail?.reportExists && (
                <Button variant="outline" size="sm" onClick={() => setTab("report")}>
                  <FileText /> Report
                </Button>
              )}
              {detail?.canResume && (
                <Button size="sm" onClick={() => void resume()}>
                  <Play /> Resume
                </Button>
              )}
              {detail?.process?.alive && (
                <Button variant="outline" size="sm" onClick={() => void stop()}>
                  <Square /> Stop
                </Button>
              )}
              <Button size="sm" onClick={() => setShowNew(true)}>
                <Plus /> New run
              </Button>
            </div>
          </header>

          {/* `activity` is missing when an older server answers: skip the line rather than blank the page. */}
          {page === "work" && selected && detail?.activity && (
            <StatusLine
              activity={detail.activity}
              canResume={detail.canResume}
              onResume={() => void resume()}
              onAnswer={() => setShowQuestions(true)}
            />
          )}

          {page === "work" && selected && detail && (
            <AddTaskInline
              runId={detail.runId}
              target={detail.target}
              live={Boolean(detail.process?.alive)}
              projects={projects}
              fetcher={fetcher}
              poster={poster}
              onProjectCreated={reloadProjects}
            />
          )}

          {error && (
            <div
              role="alert"
              className="mx-4 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              Cannot reach the factory: {error}
            </div>
          )}
          {notice && (
            <div
              role="status"
              className="mx-4 mt-3 flex items-center gap-3 rounded-lg border bg-muted/50 px-3 py-2 text-sm"
            >
              <span className="flex-1">{notice}</span>
              <Button variant="ghost" size="xs" onClick={() => setNotice(null)}>
                Dismiss
              </Button>
            </div>
          )}
          {page === "work" && openQs.length > 0 && !showQuestions && (
            <div
              role="status"
              className="mx-4 mt-3 flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              <span className="flex-1">
                The factory has {openQs.length === 1 ? "a question" : `${openQs.length} questions`} for you.
              </span>
              <Button size="xs" onClick={() => setShowQuestions(true)}>
                Answer now
              </Button>
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-zinc-50/50">
            {page === "inbox" ? (
              <Inbox runs={runs} fetcher={fetcher} poster={poster} onAnswered={refresh} onOpenRun={openRun} />
            ) : project && !selected ? (
              <ProjectView
                key={project.id}
                project={project}
                runs={runs}
                fetcher={fetcher}
                poster={poster}
                pollMs={Math.min(pollMs, 3000)}
                onOpenRun={openRun}
                onChanged={reloadProjects}
              />
            ) : board === null && !error ? (
              <p className="p-6 text-sm text-muted-foreground">Loading…</p>
            ) : runs.length === 0 && board !== null ? (
              <div className="legacy p-6">
                <Welcome fetcher={fetcher} onStart={() => setShowNew(true)} />
              </div>
            ) : selected && tab === "output" ? (
              <OutputTab runId={selected} fetcher={fetcher} poster={poster} />
            ) : selected && tab !== "board" ? (
              detail ? (
                tab === "overview" ? (
                  <Overview detail={detail} onAnswer={() => setShowQuestions(true)} />
                ) : tab === "report" ? (
                  <Report detail={detail} fetcher={fetcher} />
                ) : (
                  <Details detail={detail} fetcher={fetcher} />
                )
              ) : (
                <p className="p-6 text-sm text-muted-foreground">Loading…</p>
              )
            ) : (
              <>
                {selected && detail ? <RunStrip detail={detail} /> : <WorkspaceStrip board={board} />}
                <Board
                  cards={boardCards}
                  runs={runs}
                  showRun={!selected}
                  selected={card}
                  onCard={(r, c) => setCard({ runId: r, cardId: c })}
                />
              </>
            )}
          </div>
        </main>

        {card && (
          <CardPanel
            runId={card.runId}
            runTitle={titleOf(card.runId)}
            cardId={card.cardId}
            fetcher={fetcher}
            live={live.has(card.runId)}
            onClose={() => setCard(undefined)}
          />
        )}

        <NewRunDialog
          open={showNew}
          poster={poster}
          onClose={() => setShowNew(false)}
          onStarted={(id) => {
            setShowNew(false);
            openRun(id);
            setNotice(`Run ${id} started. Follow it here; it takes a while.`);
            refresh();
          }}
        />
        <OpenRepoDialog
          open={showOpenRepo}
          poster={poster}
          onClose={() => setShowOpenRepo(false)}
          onOpened={(p) => {
            setShowOpenRepo(false);
            reloadProjects();
            if (p?.id) openProject(p.id);
            setNotice(`Opened ${p?.name ?? "the repo"}. Add tasks to it any time.`);
          }}
        />
        {detail && (
          <QuestionsDialog
            open={showQuestions}
            questions={detail.questions}
            runId={detail.runId}
            poster={poster}
            onClose={() => setShowQuestions(false)}
            onAnswered={() => refresh()}
          />
        )}
      </div>
    </TooltipProvider>
  );
}

/* ---------------- numbers above the board ---------------- */

function Strip({ stats }: { stats: [string, string | number][] }) {
  return (
    <dl className="mx-4 mt-3.5 flex shrink-0 overflow-x-auto rounded-xl border bg-background shadow-xs">
      {stats.map(([k, v]) => (
        <div key={k} className="min-w-[84px] flex-1 border-r px-3.5 py-2 last:border-r-0">
          <dt className="text-[11px] text-muted-foreground">{k}</dt>
          <dd className="mt-0.5 truncate text-[15px] font-semibold tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The whole workspace: runs live, cards per column, questions. */
function WorkspaceStrip({ board }: { board: BoardData | null }) {
  if (!board) return null;
  const c = board.cards;
  const live = board.runs.filter((r) => r.lifecycle === "running" || r.lifecycle === "waiting").length;
  return (
    <Strip
      stats={[
        ["Runs live", `${live} / ${board.runs.length}`],
        ["Cards", c.length],
        ["Building", c.filter((x) => x.status === "building").length],
        ["In review", c.filter((x) => x.status === "review").length],
        ["Done", c.filter((x) => x.status === "committed").length],
        ["Parked", c.filter((x) => x.status === "parked").length],
        ["Questions", board.runs.reduce((n, r) => n + r.openQuestions, 0)],
      ]}
    />
  );
}

/** The selected run: progress, step, cards, criteria, tests, calls, cost, time. */
function RunStrip({ detail }: { detail: RunDetail }) {
  const k = detail.kpis;
  return (
    <>
      <Strip
        stats={[
          ["Progress", `${detail.progress}%`],
          ["Step", detail.stages.find((s) => s.id === detail.stage)?.plain ?? detail.station],
          ["Cards done", `${k.cards.committed} / ${k.cards.total}`],
          ["Criteria", `${k.criteria.done} / ${k.criteria.total}`],
          ["Tests", k.tests.total > 0 ? `${k.tests.passing} / ${k.tests.total}` : "—"],
          ["Model calls", k.calls],
          ["Cost", `$${k.costUsd.toFixed(2)}`],
          ["Elapsed", formatMinutes(detail.clock.elapsedMinutes)],
        ]}
      />
      <div className="mx-4 mt-2.5 h-1 overflow-hidden rounded-full bg-zinc-200" aria-label="Run progress">
        <div
          className="h-full rounded-full bg-zinc-900 transition-[width] duration-700"
          style={{ width: `${detail.progress}%` }}
        />
      </div>
      <p className="mx-4 mt-2 text-[12.5px] text-muted-foreground">{detail.headline}</p>
    </>
  );
}

/* ---------------- inbox ---------------- */

/** Every open question across runs, answerable in place. */
function Inbox({
  runs,
  fetcher,
  poster,
  onAnswered,
  onOpenRun,
}: {
  runs: RunSummary[];
  fetcher: Fetcher;
  poster: Poster;
  onAnswered: () => void;
  onOpenRun: (runId: string) => void;
}) {
  const asking = runs.filter((r) => r.openQuestions > 0);
  const [details, setDetails] = useState<RunDetail[]>([]);
  const key = asking.map((r) => `${r.runId}:${r.openQuestions}`).join(",");
  useEffect(() => {
    let alive = true;
    const ids = key === "" ? [] : key.split(",").map((k) => k.split(":")[0] as string);
    void Promise.all(ids.map((id) => fetcher(urls.run(id)) as Promise<RunDetail>))
      .then((list) => {
        if (alive) setDetails(list);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [fetcher, key]);
  if (asking.length === 0)
    return (
      <div className="m-auto py-16 text-center">
        <p className="font-medium">Inbox zero</p>
        <p className="text-sm text-muted-foreground">When a run needs a decision, its question lands here.</p>
      </div>
    );
  return (
    <div className="flex max-w-3xl flex-col gap-4 p-5">
      {details.map((d) => (
        <section key={d.runId} className="rounded-xl border bg-background p-4 shadow-xs">
          <button
            type="button"
            className="mb-3 flex items-center gap-2 text-sm font-semibold hover:underline"
            onClick={() => onOpenRun(d.runId)}
          >
            <span className="size-3 rounded-[3px]" style={{ background: runColor(d.runId) }} />
            {d.title} <span className="font-normal text-muted-foreground">· {d.runId}</span>
          </button>
          <div className="space-y-3">
            {d.questions
              .filter((q) => q.open)
              .map((q) => (
                <AnswerForm key={q.id} q={q} runId={d.runId} poster={poster} onAnswered={onAnswered} />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ---------------- welcome and dialogs ---------------- */

function Welcome({ fetcher, onStart }: { fetcher: Fetcher; onStart: () => void }) {
  return (
    <div className="welcome">
      <h1>Welcome to the factory</h1>
      <p className="lead">
        Describe what you want built, point the factory at your project, and it will write a spec, plan the
        work, build it feature by feature, test and review every change, and deploy a preview. You can follow
        every step here.
      </p>
      <button type="button" className="primary big" onClick={onStart}>
        Start your first run
      </button>
      <PipelineExplainer fetcher={fetcher} />
    </div>
  );
}

function NewRunDialog({
  open,
  poster,
  onClose,
  onStarted,
}: {
  open: boolean;
  poster: Poster;
  onClose: () => void;
  onStarted: (runId: string) => void;
}) {
  const [target, setTarget] = useState(() => {
    try {
      return localStorage.getItem("factory.lastTarget") ?? "";
    } catch {
      return "";
    }
  });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (target.trim() === "") return setErr("Enter the folder of your project (a git repository).");
    if (problem.trim() === "") return setErr("Describe what the factory should build.");
    setBusy(true);
    setErr(null);
    try {
      const res = (await poster(urls.startRun(), { target: target.trim(), problem })) as { runId: string };
      try {
        localStorage.setItem("factory.lastTarget", target.trim());
      } catch {
        // ignore
      }
      setProblem("");
      onStarted(res.runId);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {/* A long prompt must never push the buttons out of reach: the fields scroll, the footer stays put. */}
      <DialogContent className="flex max-h-[90vh] flex-col gap-4 sm:max-w-xl" aria-label="Start a new run">
        <DialogHeader>
          <DialogTitle>Start a new run</DialogTitle>
          <DialogDescription>
            Runs go side by side on one board. One run per project at a time.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="flex min-h-0 flex-1 flex-col gap-4">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-0.5">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Project folder</span>
              <Input
                aria-label="Project folder"
                placeholder="C:\projects\my-app"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
              <span className="block text-xs text-muted-foreground">
                The full path of a git repository on this computer.
              </span>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">What should the factory build?</span>
              <Textarea
                aria-label="Problem statement"
                rows={10}
                // The shadcn textarea grows with its content; a long prompt would fill the screen. Fixed height, own scrollbar.
                className="field-sizing-fixed h-48 max-h-[40vh] resize-y overflow-y-auto font-mono text-xs"
                placeholder={
                  "# Risk filters on the items page\n\nUsers should be able to filter items by risk level...\n\nDone when:\n- ..."
                }
                value={problem}
                onChange={(e) => setProblem(e.target.value)}
              />
              {problem !== "" && (
                <span className="block text-xs text-muted-foreground">
                  {problem.split("\n").length} lines · {problem.length} characters
                </span>
              )}
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">…or load a Markdown file</span>
              <Input
                aria-label="Load problem file"
                type="file"
                accept=".md,.markdown,.txt"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void f.text().then(setProblem);
                }}
              />
            </label>
          </div>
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
              {busy ? "Starting…" : "Start the run"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const REASON_TITLE: Record<QuestionView["reason"], string> = {
  "spec-conflict": "The spec needs a decision",
  "ladder-exhausted": "A task is stuck",
  "missing-secret": "Something is missing",
};

function QuestionsDialog({
  open,
  questions,
  runId,
  poster,
  onClose,
  onAnswered,
}: {
  open: boolean;
  questions: QuestionView[];
  runId: string;
  poster: Poster;
  onClose: () => void;
  onAnswered: () => void;
}) {
  const pending = questions.filter((q) => q.open);
  const answered = questions.filter((q) => !q.open);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-h-[85vh] overflow-y-auto sm:max-w-xl"
        aria-label="Questions from the factory"
      >
        <DialogHeader>
          <DialogTitle>Questions from the factory</DialogTitle>
          <DialogDescription>Other work keeps going while a question waits.</DialogDescription>
        </DialogHeader>
        {pending.length === 0 && <p className="text-sm text-muted-foreground">No open questions.</p>}
        <div className="space-y-3">
          {pending.map((q) => (
            <AnswerForm key={q.id} q={q} runId={runId} poster={poster} onAnswered={onAnswered} />
          ))}
        </div>
        {answered.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Answered ({answered.length})</summary>
            <div className="mt-2 space-y-2">
              {answered.map((q) => (
                <div key={q.id} className="rounded-lg border p-3">
                  <p className="font-medium">{q.text}</p>
                  <p className="mt-1 text-muted-foreground">→ {q.answer}</p>
                </div>
              ))}
            </div>
          </details>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AnswerForm({
  q,
  runId,
  poster,
  onAnswered,
}: {
  q: QuestionView;
  runId: string;
  poster: Poster;
  onAnswered: () => void;
}) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() === "") return setErr("Write an answer first.");
    setState("busy");
    setErr(null);
    try {
      await poster(urls.answer(runId), { questionId: q.id, text });
      setState("done");
      onAnswered();
    } catch (e2) {
      setState("idle");
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  };
  if (state === "done")
    return (
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
        Thanks — your answer was sent. Paused work resumes.
      </div>
    );
  return (
    <form
      className="space-y-2 rounded-lg border p-3"
      onSubmit={(e) => void submit(e)}
      aria-label={`Question ${q.id}`}
    >
      <div className="text-xs font-medium text-amber-700">{REASON_TITLE[q.reason]}</div>
      <p className="text-sm font-medium">{q.text}</p>
      <p className="text-xs text-muted-foreground">{q.help}</p>
      {q.blocks.length > 0 && (
        <p className="text-xs text-muted-foreground">Waiting on this: {q.blocks.join(", ")}</p>
      )}
      <Textarea
        aria-label={`Answer to ${q.id}`}
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Your answer"
      />
      {err && (
        <p role="alert" className="text-sm text-destructive">
          {err}
        </p>
      )}
      <Button type="submit" size="sm" disabled={state === "busy"}>
        {state === "busy" ? "Sending…" : "Send answer"}
      </Button>
    </form>
  );
}
