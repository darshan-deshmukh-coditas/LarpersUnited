// The Multica-style workspace, built with shadcn/ui (Radix + Tailwind) like Multica itself: an icon
// rail, a "Work" sidebar of views and runs (Multica's projects), one kanban board across every run, and
// a detail panel with the card's activity. The factory's own UI never uses Sunset UI.
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Ban,
  Bot,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CirclePause,
  Eye,
  FileCode2,
  Hammer,
  Inbox as InboxIcon,
  LayoutGrid,
  Loader,
  OctagonAlert,
  Plus,
  Sparkles,
  SquareKanban,
  User,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  formatNumber,
  formatTime,
  urls,
  type CardDetail,
  type CardRow,
  type CardStatus,
  type Criterion,
  type FactoryEvent,
  type Fetcher,
  type RunSummary,
} from "./api";
import { PrCard } from "./Output";
import { Timeline } from "./activity/Timeline";
import { AgentChip, CriterionChip, StatusChip } from "./card/CardChips";
import { CardFacts } from "./card/CardFacts";
import { isPlaceholderCommand, isPlaceholderPath } from "./card/placeholder";
import { CARD_STATUS_TEXT, LIFECYCLE_TEXT, RUNGS } from "./ui";
import { shortModel } from "./Views";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type BoardCard = CardRow & { runId: string };
export type BoardData = { runs: RunSummary[]; cards: BoardCard[] };
export type ViewId = "all" | "working" | "needs-you";
export type Page = "work" | "inbox";

/* ---------------- helpers ---------------- */

const RUN_COLORS = ["#2563eb", "#7c3aed", "#db2777", "#ea580c", "#059669", "#0891b2", "#ca8a04", "#4f46e5"];

/** A stable colour per run, like Multica's project icons. */
export function runColor(runId: string): string {
  let h = 0;
  for (const ch of runId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return RUN_COLORS[h % RUN_COLORS.length] as string;
}

/** "just now", "4m ago", "2h ago", "3d ago". */
export function timeAgo(ts: string | undefined, now: Date = new Date()): string {
  if (!ts) return "";
  const then = new Date(ts).getTime();
  if (Number.isNaN(then)) return "";
  const s = Math.max(0, Math.round((now.getTime() - then) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}

export const isWorking = (c: CardRow): boolean => c.status === "building" || c.status === "review";

/** Runs with a live process: only their building and review cards are really being worked on. */
export const liveRunIds = (runs: RunSummary[]): Set<string> =>
  new Set(runs.filter((r) => r.lifecycle === "running" || r.lifecycle === "waiting").map((r) => r.runId));

/** A fix card's title without the long "[fixes: ...]" tail, which the criteria tags already show. */
export const cleanTitle = (title: string): string => title.replace(/\s*\[fixes:[\s\S]*\]\s*$/, "");

/** The run id's last part (`20261211-165816-0dae36` -> `0dae36`), to tell same-titled runs apart. */
export const shortRunId = (runId: string): string => runId.split("-").at(-1) ?? runId;

/** The agent that holds a card in each column (Multica shows an assignee on every card). */
export function agentOf(c: CardRow): { name: string; model?: string } {
  const model = c.model ? shortModel(c.model) : undefined;
  const withModel = (name: string) => (model ? { name, model } : { name });
  switch (c.status) {
    case "building":
      return withModel(c.kind === "fix" ? "Fixer Agent" : "Coder Agent");
    case "review":
      return { name: "Review Agent" };
    case "committed":
      return withModel("Coder Agent");
    case "paused":
      return { name: "You" };
    case "parked":
      return { name: "Parked" };
    default:
      return { name: "Planner Agent" };
  }
}

type Column = { status: CardStatus; label: string; owner: string; icon: LucideIcon; tone: string };

/** Board columns, left to right, with the agent that owns each one. */
export const BOARD_COLUMNS: Column[] = [
  {
    status: "queued",
    label: "Todo",
    owner: "Planner Agent",
    icon: CircleDashed,
    tone: "text-muted-foreground",
  },
  { status: "building", label: "Build", owner: "Coder Agent", icon: Hammer, tone: "text-blue-600" },
  { status: "review", label: "Code review", owner: "Review Agent", icon: Eye, tone: "text-violet-600" },
  { status: "paused", label: "Needs you", owner: "You", icon: OctagonAlert, tone: "text-amber-600" },
  { status: "committed", label: "Done", owner: "Merged", icon: CircleCheck, tone: "text-emerald-600" },
  { status: "parked", label: "Parked", owner: "Ladder", icon: Ban, tone: "text-red-600" },
];

const KIND: Record<CardRow["kind"], { icon: LucideIcon; label: string; tone: string }> = {
  build: { icon: Sparkles, label: "Feature", tone: "text-amber-500" },
  fix: { icon: Wrench, label: "Fix", tone: "text-red-500" },
  setup: { icon: FileCode2, label: "Setup", tone: "text-muted-foreground" },
  unknown: { icon: Sparkles, label: "Card", tone: "text-amber-500" },
};

const STATUS_BADGE: Record<string, string> = {
  muted: "bg-muted text-muted-foreground",
  info: "bg-blue-50 text-blue-700 border-blue-200",
  ok: "bg-emerald-50 text-emerald-700 border-emerald-200",
  warn: "bg-amber-50 text-amber-800 border-amber-200",
  bad: "bg-red-50 text-red-700 border-red-200",
};

export function AgentAvatar({ name, className }: { name: string; className?: string }) {
  const tone =
    name.startsWith("Coder") || name.startsWith("Fixer")
      ? "bg-zinc-900 text-white"
      : name.startsWith("Review")
        ? "bg-violet-100 text-violet-700"
        : name === "You"
          ? "bg-amber-100 text-amber-800"
          : name === "Gate"
            ? "bg-blue-100 text-blue-700"
            : name === "Model call"
              ? "bg-zinc-100 text-zinc-500"
              : "bg-muted text-muted-foreground";
  const Icon = name === "You" ? User : Bot;
  return (
    <Avatar size="sm" className={cn("size-[18px]", className)} aria-hidden="true">
      <AvatarFallback className={cn("text-[9px]", tone)}>
        <Icon className="size-[11px]" />
      </AvatarFallback>
    </Avatar>
  );
}

function Working({ label = "Working" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-1.5 py-px text-[10.5px] font-medium text-blue-700">
      <Loader className="size-3 animate-spin" aria-hidden="true" />
      {label}
    </span>
  );
}

/* ---------------- the icon rail ---------------- */

function RailButton({
  label,
  on,
  onClick,
  icon: Icon,
  badge,
}: {
  label: string;
  on?: boolean;
  onClick: () => void;
  icon: LucideIcon;
  badge?: number;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          aria-label={badge ? `${label}: ${badge}` : label}
          className={cn(
            "relative flex w-11 flex-col items-center gap-0.5 rounded-lg py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            on && "bg-zinc-900 text-white hover:bg-zinc-900 hover:text-white",
          )}
        >
          <Icon className="size-4" />
          <span className="text-[10px] leading-none">{label}</span>
          {badge ? (
            <span className="absolute top-0.5 right-1.5 grid h-[15px] min-w-[15px] place-items-center rounded-full bg-blue-600 px-1 text-[9px] font-bold text-white">
              {badge}
            </span>
          ) : null}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export function Rail({
  page,
  inbox,
  onPage,
  onNew,
}: {
  page: Page;
  inbox: number;
  onPage: (p: Page) => void;
  onNew: () => void;
}) {
  return (
    <nav aria-label="Main" className="flex flex-col items-center gap-1.5 border-r bg-zinc-50 py-2.5">
      <div
        className="mb-2.5 grid size-7 place-items-center rounded-lg bg-zinc-900 text-sm font-bold text-white"
        title="Software Factory"
      >
        F
      </div>
      <RailButton label="New" icon={Plus} onClick={onNew} />
      <RailButton
        label="Inbox"
        icon={InboxIcon}
        on={page === "inbox"}
        onClick={() => onPage("inbox")}
        badge={inbox}
      />
      <RailButton label="Work" icon={SquareKanban} on={page === "work"} onClick={() => onPage("work")} />
    </nav>
  );
}

/* ---------------- the Work sidebar ---------------- */

function SideItem({
  on,
  onClick,
  children,
  title,
  className,
}: {
  on?: boolean;
  onClick: () => void;
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-zinc-100",
        on && "bg-zinc-200/70 font-medium hover:bg-zinc-200/70",
        className,
      )}
    >
      {children}
    </button>
  );
}

const LIFE_DOT: Record<string, string> = {
  running: "bg-blue-500 ring-3 ring-blue-500/20",
  waiting: "bg-amber-500",
  stalled: "bg-amber-500",
  done: "bg-emerald-500",
  failed: "bg-red-500",
  stopped: "bg-zinc-300",
  "not-started": "bg-zinc-300",
};

export function Sidebar({
  board,
  view,
  runId,
  onView,
  onRun,
  onCard,
  onNew,
  projects,
  viewsOff = false,
}: {
  board: BoardData | null;
  view: ViewId;
  runId: string | undefined;
  onView: (v: ViewId) => void;
  onRun: (runId: string) => void;
  onCard: (runId: string, cardId: string) => void;
  onNew: () => void;
  /** The Projects section (Projects.tsx), shown between Views and Runs. */
  projects?: ReactNode;
  /** No view is highlighted (a project is open). */
  viewsOff?: boolean;
}) {
  const cards = board?.cards ?? [];
  const live = liveRunIds(board?.runs ?? []);
  const questions = (board?.runs ?? []).reduce((n, r) => n + r.openQuestions, 0);
  const views: { id: ViewId; label: string; icon: LucideIcon; count: number }[] = [
    { id: "all", label: "All cards", icon: LayoutGrid, count: cards.length },
    {
      id: "working",
      label: "Agents' work",
      icon: Bot,
      count: cards.filter((c) => isWorking(c) && live.has(c.runId)).length,
    },
    {
      id: "needs-you",
      label: "Needs you",
      icon: OctagonAlert,
      count: cards.filter((c) => c.status === "paused" || c.status === "parked").length + questions,
    },
  ];
  return (
    <aside aria-label="Work" className="flex min-h-0 flex-col border-r bg-zinc-50">
      <div className="px-4 pt-3.5 pb-3 text-sm font-semibold">Work</div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2.5">
        <div className="px-2 pb-1 text-[11.5px] font-medium text-muted-foreground">Views</div>
        <ul className="mb-4 space-y-px">
          {views.map((v) => (
            <li key={v.id}>
              <SideItem on={!viewsOff && runId === undefined && view === v.id} onClick={() => onView(v.id)}>
                <v.icon className="size-4 text-muted-foreground" />
                <span className="flex-1 truncate">{v.label}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{v.count}</span>
              </SideItem>
            </li>
          ))}
        </ul>

        {projects}

        <div className="flex items-center justify-between px-2 pb-1 text-[11.5px] font-medium text-muted-foreground">
          Runs
          <Button variant="ghost" size="icon-xs" onClick={onNew} aria-label="Start a new run">
            <Plus />
          </Button>
        </div>
        {board === null && <p className="px-2 text-sm text-muted-foreground">Loading…</p>}
        {board !== null && board.runs.length === 0 && (
          <p className="px-2 text-sm text-muted-foreground">No runs yet.</p>
        )}
        <ul aria-label="Runs" className="space-y-px pb-4">
          {(board?.runs ?? []).map((r) => {
            const active = live.has(r.runId)
              ? cards.filter((c) => c.runId === r.runId && (isWorking(c) || c.status === "paused"))
              : [];
            return (
              <li key={r.runId}>
                <SideItem
                  on={runId === r.runId}
                  onClick={() => onRun(r.runId)}
                  title={`${r.title} · ${LIFECYCLE_TEXT[r.lifecycle].label} · ${r.runId}`}
                >
                  <span className="size-3 shrink-0 rounded-[3px]" style={{ background: runColor(r.runId) }} />
                  <span className="min-w-0 flex-1 truncate">
                    {r.title} <span className="text-[11px] text-muted-foreground">{shortRunId(r.runId)}</span>
                  </span>
                  {r.openQuestions > 0 && (
                    <span className="rounded-full bg-amber-100 px-1.5 text-[10.5px] font-semibold text-amber-800">
                      {r.openQuestions}
                    </span>
                  )}
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {r.cards.committed}/{r.cards.total}
                  </span>
                  <span
                    className={cn("size-1.5 shrink-0 rounded-full", LIFE_DOT[r.lifecycle])}
                    aria-label={LIFECYCLE_TEXT[r.lifecycle].label}
                  />
                </SideItem>
                {active.length > 0 && (
                  <ul className="mt-px mb-1 ml-3.5 space-y-px border-l pl-1.5">
                    {active.slice(0, 4).map((c) => (
                      <li key={c.id}>
                        <SideItem
                          onClick={() => onCard(r.runId, c.id)}
                          className="py-1 text-xs text-muted-foreground"
                        >
                          {c.status === "paused" ? (
                            <CircleDot className="size-3 shrink-0 text-amber-600" />
                          ) : (
                            <Loader className="size-3 shrink-0 animate-spin text-blue-600" />
                          )}
                          <span className="flex-1 truncate">{cleanTitle(c.title)}</span>
                          <AgentAvatar name={agentOf(c).name} className="size-3.5" />
                        </SideItem>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}

/* ---------------- the board ---------------- */

export function Board({
  cards,
  runs,
  showRun,
  selected,
  onCard,
  now,
}: {
  cards: BoardCard[];
  runs: RunSummary[];
  showRun: boolean;
  selected?: { runId: string; cardId: string } | undefined;
  onCard: (runId: string, cardId: string) => void;
  now?: Date;
}) {
  const titleOf = new Map(runs.map((r) => [r.runId, r.title]));
  const live = liveRunIds(runs);
  if (cards.length === 0)
    return (
      <div className="m-auto py-16 text-center">
        <SquareKanban className="mx-auto mb-3 size-8 text-muted-foreground/50" />
        <p className="font-medium">No cards yet</p>
        <p className="text-sm text-muted-foreground">Cards appear when a run reaches planning.</p>
      </div>
    );
  return (
    <section
      aria-label="Cards board"
      className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto px-4 pt-3.5 pb-4"
    >
      {BOARD_COLUMNS.map((col) => {
        const list = cards
          .filter((c) => c.status === col.status)
          .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
        return (
          <div
            key={col.status}
            data-status={col.status}
            className={cn(
              "flex max-h-full min-h-32 flex-col rounded-xl bg-zinc-100/80 p-2 transition-[width,flex] duration-300",
              list.length > 0 ? "min-w-[248px] flex-1 basis-0" : "w-[176px] shrink-0",
            )}
          >
            <header
              className="flex items-center gap-1.5 px-1 pb-2 text-[13px]"
              title={CARD_STATUS_TEXT[col.status].help}
            >
              <col.icon className={cn("size-3.5", col.tone)} aria-hidden="true" />
              <span className="font-semibold whitespace-nowrap">{col.label}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{list.length}</span>
              {list.length > 0 ? (
                <span className="ml-auto inline-flex items-center gap-1 rounded-md border bg-background py-px pr-1.5 pl-0.5 text-[11px] whitespace-nowrap text-muted-foreground">
                  <AgentAvatar name={col.owner} className="size-3.5" />
                  {col.owner}
                </span>
              ) : (
                <span className="ml-auto" title={col.owner}>
                  <AgentAvatar name={col.owner} className="size-3.5" />
                </span>
              )}
            </header>
            <ul aria-label={`${col.label} cards`} className="flex flex-col gap-1.5 overflow-y-auto">
              {list.map((c) => {
                const agent = agentOf(c);
                const busy = isWorking(c) && live.has(c.runId);
                const on = selected?.runId === c.runId && selected.cardId === c.id;
                const Kind = KIND[c.kind];
                return (
                  <li
                    key={`${c.runId}/${c.id}/${c.status}`}
                    className="animate-in fade-in-0 slide-in-from-bottom-1 duration-300"
                  >
                    <button
                      type="button"
                      onClick={() => onCard(c.runId, c.id)}
                      aria-label={`${c.id} ${c.title}`}
                      className={cn(
                        "flex w-full flex-col gap-1.5 rounded-lg border bg-background px-2.5 py-2 text-left shadow-xs transition-all hover:border-zinc-300 hover:shadow-sm",
                        on && "border-blue-500 ring-3 ring-blue-500/15 hover:border-blue-500",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
                        <Kind.icon className={cn("size-3 shrink-0", Kind.tone)} aria-label={Kind.label} />
                        <span className="shrink-0 whitespace-nowrap tabular-nums">{c.id}</span>
                        {showRun && (
                          <span
                            className="inline-flex min-w-0 items-center gap-1 truncate"
                            title={titleOf.get(c.runId) ?? c.runId}
                          >
                            <span
                              className="size-2 shrink-0 rounded-[2px]"
                              style={{ background: runColor(c.runId) }}
                            />
                            <span className="truncate">{titleOf.get(c.runId) ?? c.runId}</span>
                          </span>
                        )}
                        {busy && (
                          <span className="ml-auto shrink-0">
                            <Working />
                          </span>
                        )}
                      </span>
                      <span
                        className="line-clamp-3 text-[13px] leading-snug font-medium text-foreground"
                        title={c.title}
                      >
                        {cleanTitle(c.title)}
                      </span>
                      {(c.attempts > 1 || c.findings.blocker > 0 || c.lastGate || c.criteria.length > 0) && (
                        <span className="flex flex-wrap gap-1">
                          {c.criteria.slice(0, 3).map((id) => (
                            <span
                              key={id}
                              className="rounded border bg-muted/50 px-1 text-[10.5px] text-muted-foreground"
                            >
                              {id}
                            </span>
                          ))}
                          {c.attempts > 1 && (
                            <span className="rounded border bg-muted/50 px-1 text-[10.5px] text-muted-foreground">
                              {c.attempts} attempts
                            </span>
                          )}
                          {c.lastGate && (
                            <span
                              className={cn(
                                "rounded border px-1 text-[10.5px]",
                                c.lastGate.ok ? STATUS_BADGE.ok : STATUS_BADGE.bad,
                              )}
                            >
                              {c.lastGate.gate} {c.lastGate.ok ? "✓" : "✗"}
                            </span>
                          )}
                          {c.findings.blocker > 0 && (
                            <span className={cn("rounded border px-1 text-[10.5px]", STATUS_BADGE.bad)}>
                              {c.findings.blocker} blocker
                            </span>
                          )}
                        </span>
                      )}
                      {busy && c.doing && (
                        <span className="flex items-center gap-1 text-[11.5px] text-blue-700" title={c.doing}>
                          <Loader className="size-3 shrink-0 animate-spin" aria-hidden="true" />
                          <span className="truncate">{c.doing}</span>
                        </span>
                      )}
                      <span className="flex items-center gap-1.5 text-[11.5px]">
                        <AgentAvatar name={agent.name} />
                        <span className="min-w-0 flex-1 truncate">
                          {agent.name}
                          {agent.model && <span className="text-muted-foreground"> · {agent.model}</span>}
                        </span>
                        <span className="text-[11px] whitespace-nowrap text-muted-foreground">
                          {timeAgo(c.updatedAt, now)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

/* ---------------- the card panel ---------------- */

const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const short = (v: unknown): string => (typeof v === "string" ? shortModel(v) : "");
const k = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

type Data = Record<string, unknown>;
const text = (v: unknown, fallback = ""): string => {
  if (typeof v !== "string" || v.trim() === "") return fallback;
  const flat = v.replace(/\s+/g, " ").trim();
  return flat.length > 200 ? `${flat.slice(0, 199)}…` : flat;
};
const list = (v: unknown): string =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").join(", ") : "";
const count = (n: number, noun: string): string => `${String(n)} ${noun}${n === 1 ? "" : "s"}`;
const secs = (ms: unknown): string => (num(ms) > 0 ? ` in ${(num(ms) / 1000).toFixed(0)} s` : "");

const STATION_WORD: Record<string, string> = {
  understand: "preflight",
  specify: "the spec",
  plan: "planning",
  build: "the build",
  test: "testing",
  review: "review",
  deploy: "the deploy",
  watch: "the watch",
};

/** Plain-language lines for every event the factory writes (Multica: "<actor> <sentence>"), never raw JSON. */
export const EVENT_TEXT: Record<string, (d: Data, e: FactoryEvent) => string> = {
  // the run and its stations
  "run.start": () => "started the run",
  "run.resume": () => "resumed the run",
  "run.done": () => "finished the run",
  "run.failed": (d) => `stopped the run: ${text(d.note ?? d.message, "no reason recorded")}`,
  "station.start": (_, e) => `started ${STATION_WORD[e.station] ?? e.station}`,
  "station.end": (d, e) =>
    d.ok === false
      ? `stopped at ${STATION_WORD[e.station] ?? e.station}${d.note ? `: ${text(d.note)}` : ""}`
      : `finished ${STATION_WORD[e.station] ?? e.station}${secs(d.ms)}${d.note ? `: ${text(d.note)}` : ""}`,
  "station.error": (d, e) =>
    `crashed during ${STATION_WORD[e.station] ?? e.station}: ${text(d.message, "no message")}`,
  // preflight, spec, sealed tests, plan
  "preflight.step": (d) => `ran the preflight check "${text(d.step, "step")}"`,
  "preflight.refused": (d) => `refused to start: ${text(d.text ?? d.note, "a check failed")}`,
  "target.seeded": () => "the project folder was empty, so it was given the starter app as its first commit",
  "spec.written": (d) =>
    `wrote the spec with ${count(num(d.criteria), "criterion")}${num(d.questions) > 0 ? ` and ${count(num(d.questions), "question")} for you` : ""}`,
  "sealed.written": (d) => `wrote ${count(Array.isArray(d.files) ? d.files.length : 0, "sealed test file")}`,
  "sealed.broken": (d) => `a sealed test does not load: ${text(d.file)}`,
  "sealed.discarded": (d) => `dropped the sealed test ${text(d.file)}: ${text(d.why, "it did not work")}`,
  "sealed.dropped": (d) => `dropped the sealed test ${text(d.file)}: ${text(d.why, "it proves nothing")}`,
  "sealed.unchecked": (d) => `kept the sealed test ${text(d.file)} unchecked: ${text(d.why)}`,
  "sealed.missing": (d) => `asked for sealed tests for ${list(d.criteria) || "the missing criteria"}`,
  "sealed.ready": (d) =>
    `sealed ${count(num(d.files), "test file")}${list(d.uncovered) ? `; still uncovered: ${list(d.uncovered)}` : ""}`,
  "sealed.waiting_model": (d) =>
    `is waiting for a free model (try ${String(num(d.attempt))}, ${(num(d.waitMs) / 1000).toFixed(0)} s)`,
  "plan.written": (d) => `wrote the plan: ${count(num(d.cards), "card")}`,
  "plan.rejected": (d) =>
    `the plan checker sent the plan back${Array.isArray(d.problems) && d.problems.length > 0 ? `: ${text(d.problems[0])}` : ""}`,
  // the line and the queue
  "queue.start": () => "picked the card up from the queue",
  "queue.done": (d) => `finished the queue: ${num(d.committed)} committed, ${num(d.parked)} parked`,
  "queue.freeze": () => "stopped taking new cards (the run clock froze)",
  "line.freeze": (d) => `froze the line: ${text(d.why, "run clock")}`,
  "line.loop": (d) => `went around again (round ${String(num(d.round))}): ${text(d.why, "failures to fix")}`,
  // cards
  "card.start": (d) => `started work${d.model ? ` with ${short(d.model)}` : ""}`,
  "card.rung": (d) => `moved to rung ${String(d.rung ?? "")} — ${RUNGS[Number(d.rung)] ?? ""}`,
  "card.attempt": (d) =>
    `started attempt ${String(d.attempt ?? "")}${d.model ? ` on ${short(d.model)}` : ""}`,
  "card.gate.pass": (d) => text(d.headline, `${text(d.gate, "gate")} passed`),
  "card.gate.fail": (d) => text(d.headline, `${text(d.gate, "gate")} failed`),
  "gate.pass": (d) => text(d.headline, `${text(d.gate, "gate")} passed`),
  "gate.fail": (d) => text(d.headline, `${text(d.gate, "gate")} failed`),
  "card.note": (d) => `wrote a failure note for the next attempt (${text(d.gate)})`,
  "card.stuck": (d) => `got stuck (${text(d.signal, "no progress")}): ${text(d.detail)}`,
  "card.reset": (d) => `reset the card${d.reason ? ` (${text(d.reason)})` : ""}`,
  "card.committed": (d) =>
    `committed ${String(d.commit ?? d.sha ?? "").slice(0, 7)} after ${String(d.attempts ?? 1)} attempt(s)`,
  "card.parked": (d) => `parked the card: ${text(d.reason)}`,
  "fix.created": (d) =>
    `created a fix card${d.cardId ? ` ${text(d.cardId)}` : ""}${list(d.criteria) ? ` for ${list(d.criteria)}` : ""}`,
  // questions
  "question.asked": (d) => `asked: ${text(d.text)}`,
  "question.answered": (d) =>
    `got your answer${d.text ? `: ${text(d.text)}` : ""}${Array.isArray(d.requeued) && d.requeued.length > 0 ? `; requeued ${list(d.requeued)}` : ""}`,
  // models
  "model.start": (d) => `asked ${short(d.model)}`,
  "model.call": (d) =>
    `${short(d.model)} · ${k(num(d.tokensIn))} in / ${k(num(d.tokensOut))} out · ${(num(d.ms) / 1000).toFixed(1)}s${d.status && d.status !== "ok" ? ` · ${String(d.status)}` : ""}`,
  "model.fallback": (d) =>
    `switched from ${short(d.from)} to ${short(d.to)} (${text(d.reason, "it failed")})`,
  "model.down": (d) =>
    `${short(d.model)} is down (${text(d.reason, "no answer")}); skipping it for ${num(d.minutes)} min`,
  "model.429": (d) => `${short(d.model)} is rate limited`,
  "model.next_after_invalid": (d) => `${short(d.model)} gave invalid output; trying the next model`,
  "model.schema_invalid": (d) => `${short(d.model)} gave output that did not fit the format`,
  // reviews
  "review.finding_dropped": (d) =>
    `dropped a ${text(d.severity, "review")} finding with no evidence (${text(d.reason, "no file or line")})`,
  "review.ui_skipped": (d) => `skipped the UI review: ${text(d.why)}`,
  "review.waiting_budget": (d) => `is waiting for the ${text(d.reviewer, "reviewer")}'s model budget`,
  "harness.start": () => "started the UI checks",
  "harness.end": (d) =>
    `finished the UI checks: ${count(num(d.findings), "finding")}${num(d.new) > 0 ? `, ${num(d.new)} new` : ""}`,
  "harness.finding": (d) => `UI check: ${text(d.message, text(d.rule, "a finding"))}`,
  // integration, acceptance, merge
  "integration.result": (d) => `ran the full test suite: ${num(d.passing)} of ${num(d.total)} passing`,
  "integration.blocked": (d) => `could not run the integration tests: ${text(d.note)}`,
  "integration.app-failed": (d) => `the app did not start for the tests: ${text(d.why)}`,
  "integration.login": (d) => `ran the sign-in tests: ${num(d.passed)} of ${num(d.total)} passed`,
  "integration.note": (d) => text(d.note, "added a note to the test run"),
  "acceptance.pass": (d) => `accepted the result: all ${num(d.criteria)} criteria covered`,
  "acceptance.gaps": (d) =>
    `found gaps in ${list(d.criteria) || "the spec"}; queued ${count(num(d.cards), "fix card")}`,
  "acceptance.gaps_dropped": (d) => `ignored ${count(num(d.count), "gap")} (${text(d.why)})`,
  "acceptance.blocked": (d) => `could not check the result: ${text(d.why)}`,
  "merge.passed": () => "the merge gate passed",
  "merge.failed": (d) =>
    `the merge gate failed${Array.isArray(d.problems) && d.problems.length > 0 ? `: ${text(d.problems[0])}` : ""}`,
  // deploy and watch
  "deploy.start": () => "started the deploy",
  "deploy.preview_started": (d) => `started a preview${d.url ? ` at ${text(d.url)}` : ""}`,
  "deploy.smoke": (d) => (d.ok === false ? "the smoke tests failed" : "the smoke tests passed"),
  "deploy.promoted": (d) => `promoted the build${d.tag ? ` as ${text(d.tag)}` : ""}`,
  "deploy.rolled_back": (d) =>
    `rolled back${d.restoredTag ? ` to ${text(d.restoredTag)}` : ""}: ${text(d.reason)}`,
  "deploy.failed": (d) => `the deploy failed: ${text(d.reason)}`,
  "deploy.blocked": (d) => `the deploy is blocked: ${text(d.question)}`,
  "deploy.no_fix_card": (d) => `could not make a fix card: ${text(d.why)}`,
  "watch.start": () => "started watching the live app",
  "watch.quiet": (d) => `the live app stayed quiet (${count(num(d.polls), "health check")})`,
  "watch.problem": (d) => `found a problem in the live app: ${text(d.problem)}`,
  "watch.skipped": (d) => `skipped the watch: ${text(d.why)}`,
  // GitHub target repo and change requests
  "github.clone": (d) =>
    `cloned ${text(d.repo ?? d.url, "the target repo")}${d.branch ? ` (branch ${text(d.branch)})` : ""}`,
  "github.sync": (d) =>
    `pulled the latest ${text(d.branch, "changes")} from GitHub${d.sha ? ` (${String(d.sha).slice(0, 7)})` : ""}`,
  "github.push": (d) =>
    `pushed ${text(d.branch, "the run branch")} to GitHub${d.sha ? ` at ${String(d.sha).slice(0, 7)}` : ""}`,
  "github.pr": (d) =>
    `opened a pull request${d.number ? ` #${String(d.number)}` : ""}${d.title ? `: ${text(d.title)}` : ""}${d.url ? ` (${text(d.url)})` : ""}`,
  "github.failed": (d) => `could not reach GitHub: ${text(d.reason ?? d.message, "no reason recorded")}`,
  "change.received": (d) =>
    `received a change request${(d.text ?? d.title) ? `: ${text(d.text ?? d.title)}` : ""}`,
  "change.planned": (d) =>
    `planned the change as ${count(Array.isArray(d.cards) ? d.cards.length : num(d.cards), "card")}`,
  "change.rejected": (d) =>
    `turned the change request down: ${text(d.reason ?? d.why, "no reason recorded")}`,
  "question.auto_answered": (d) =>
    `answered its own question${d.question ? ` "${text(d.question)}"` : ""}${d.answer ? `: ${text(d.answer)}` : ""}`,
  "plan.warnings": (d) =>
    `noted ${count(Array.isArray(d.problems) ? d.problems.length : 0, "warning")} on the plan${Array.isArray(d.problems) && d.problems.length > 0 ? `: ${text(d.problems[0])}` : ""}`,
};

/** The event name in words ("card some thing"), when no sentence is written for it. Never the data. */
const inWords = (type: string): string => type.replace(/[._-]+/g, " ");

export function eventLine(e: FactoryEvent): string {
  const d: Data = e.data !== null && typeof e.data === "object" ? (e.data as Data) : {};
  const known = EVENT_TEXT[e.type];
  return known ? known(d, e) : inWords(e.type);
}

export const EVENT_TONE: Record<string, string> = {
  "card.gate.pass": "text-emerald-700",
  "gate.pass": "text-emerald-700",
  "card.gate.fail": "text-red-700",
  "gate.fail": "text-red-700",
  "card.committed": "text-emerald-700",
  "card.parked": "text-red-700",
  "question.asked": "text-amber-800",
  "run.failed": "text-red-700",
  "station.error": "text-red-700",
  "preflight.refused": "text-red-700",
  "merge.failed": "text-red-700",
  "deploy.failed": "text-red-700",
  "integration.blocked": "text-red-700",
  "acceptance.blocked": "text-red-700",
  "card.stuck": "text-amber-800",
  "plan.rejected": "text-amber-800",
  "model.down": "text-amber-800",
  "change.rejected": "text-red-700",
  "github.failed": "text-red-700",
  "plan.warnings": "text-amber-800",
};

function Prop({ children, tone }: { children: ReactNode; tone?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn("h-5 gap-1 rounded-md font-normal", tone ? STATUS_BADGE[tone] : "")}
    >
      {children}
    </Badge>
  );
}

/** A5: a red badge for an allowed file or test command that is a description, not a real path/command. */
function NotReal({ what }: { what: "file" | "command" }) {
  return (
    <Badge
      variant="outline"
      className="h-4 rounded-md border-red-200 bg-red-50 px-1 text-[10px] font-medium text-red-700"
      title={`The planner wrote a description here, not a real ${what === "file" ? "file path" : "command"}.`}
    >
      not a real {what}
    </Badge>
  );
}

function Section({ children }: { children: ReactNode }) {
  return (
    <>
      <Separator className="my-4" />
      <h3 className="mb-2.5 text-[13px] font-semibold">{children}</h3>
    </>
  );
}

export function CardPanel({
  runId,
  runTitle,
  cardId,
  fetcher,
  onClose,
  live,
}: {
  runId: string;
  runTitle: string;
  cardId: string;
  fetcher: Fetcher;
  onClose: () => void;
  /** The run's process is alive (as `liveRunIds` reads it). Only then is anyone working on the card. */
  live: boolean;
}) {
  const [data, setData] = useState<CardDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setData(null);
    const load = () =>
      (fetcher(urls.card(runId, cardId)) as Promise<CardDetail>)
        .then((d) => {
          if (alive) {
            setData(d);
            setError(null);
          }
        })
        .catch((e: unknown) => {
          if (alive) setError(e instanceof Error ? e.message : String(e));
        });
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [fetcher, runId, cardId]);

  // The criterion texts for the AC-n popovers live in the run view, not the card payload.
  const [criteria, setCriteria] = useState<Criterion[]>([]);
  useEffect(() => {
    let alive = true;
    setCriteria([]);
    (fetcher(urls.run(runId)) as Promise<{ criteria?: Criterion[] }>)
      .then((r) => {
        if (alive) setCriteria(r.criteria ?? []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [fetcher, runId]);
  const callsRef = useRef<HTMLDivElement>(null);
  const scrollToCalls = () => callsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  const row = data?.row;
  const agent = row ? agentOf(row) : undefined;
  const activity = (data?.events ?? []).filter((e) => e.type !== "model.call" && e.type !== "model.start");
  const inProgress = row !== undefined && isWorking(row);
  return (
    <aside
      role="dialog"
      aria-label={`Card ${cardId}`}
      className="flex min-h-0 min-w-0 flex-col border-l bg-background animate-in fade-in-0 slide-in-from-right-4 duration-200"
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3.5 text-[12.5px]">
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
          <span className="size-2 shrink-0 rounded-[2px]" style={{ background: runColor(runId) }} />
          <span className="truncate text-muted-foreground">{runTitle}</span>
          <span className="text-muted-foreground">›</span>
          <span className="font-medium">{cardId}</span>
        </span>
        <span className="ml-auto" />
        {inProgress && live && agent && <Working label={`${agent.name} is working`} />}
        {inProgress && !live && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-1.5 py-px text-[10.5px] font-medium text-zinc-600">
                <CirclePause className="size-3" aria-hidden="true" />
                Run not running
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              The run's process is not running, so nothing is working on this card. Resume the run to
              continue.
            </TooltipContent>
          </Tooltip>
        )}
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close card">
          <X />
        </Button>
      </header>
      {error && <p className="p-4 text-sm text-destructive">{error}</p>}
      {!data && !error && <p className="p-4 text-sm text-muted-foreground">Loading…</p>}
      {data && row && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="px-[18px] pt-4 pb-6">
            <h2 className="mb-3 text-[17px] leading-snug font-semibold">{cleanTitle(row.title)}</h2>
            <div className="flex flex-wrap gap-1.5">
              <StatusChip status={row.status} parkedReason={row.parkedReason}>
                <Prop tone={CARD_STATUS_TEXT[row.status].tone}>{CARD_STATUS_TEXT[row.status].label}</Prop>
              </StatusChip>
              <Prop>{KIND[row.kind].label}</Prop>
              {agent &&
                (data.calls.length > 0 ? (
                  <AgentChip onClick={scrollToCalls}>
                    <Prop>
                      <AgentAvatar name={agent.name} className="size-3.5" /> {agent.name}
                      {agent.model ? ` · ${agent.model}` : ""}
                    </Prop>
                  </AgentChip>
                ) : (
                  <Prop>
                    <AgentAvatar name={agent.name} className="size-3.5" /> {agent.name}
                    {agent.model ? ` · ${agent.model}` : ""}
                  </Prop>
                ))}
              {row.criteria.map((c) => (
                <CriterionChip key={c} id={c} criterion={criteria.find((x) => x.id === c)}>
                  <Prop tone="info">{c}</Prop>
                </CriterionChip>
              ))}
              {row.contextTier && <Prop>tier {row.contextTier}</Prop>}
              <Prop>{row.attempts} attempts</Prop>
              <Prop>{formatNumber(row.tokens)} tokens</Prop>
              {row.commit && <Prop tone="ok">commit {row.commit.slice(0, 7)}</Prop>}
            </div>
            {inProgress && live && row.doing && (
              <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-blue-700">
                <Loader className="size-3 shrink-0 animate-spin" aria-hidden="true" />
                <span>{row.doing}</span>
              </p>
            )}
            {data.output && (
              <div className="mt-4">
                <h3 className="mb-2 text-[13px] font-semibold">
                  Code produced <span className="font-normal text-muted-foreground">· on the run branch</span>
                </h3>
                <PrCard
                  commit={data.output}
                  patch={{ patch: data.output.patch, truncated: data.output.truncated }}
                />
              </div>
            )}
            <CardFacts data={data} running={inProgress && live} />
            {data.card && (
              <dl className="mt-4 space-y-2.5 text-[12.5px]">
                <div>
                  <dt className="mb-1 text-[11.5px] text-muted-foreground">Files the coder may change</dt>
                  <dd className="flex flex-col gap-0.5">
                    {data.card.allowedFiles.map((f) => (
                      <span key={f} className="inline-flex items-center gap-1.5">
                        <code className="w-fit rounded bg-muted px-1.5 py-px font-mono text-[11.5px]">
                          {f}
                        </code>
                        {isPlaceholderPath(f) && <NotReal what="file" />}
                      </span>
                    ))}
                  </dd>
                </div>
                <div>
                  <dt className="mb-1 text-[11.5px] text-muted-foreground">Test command</dt>
                  <dd className="inline-flex items-center gap-1.5">
                    <code className="rounded bg-muted px-1.5 py-px font-mono text-[11.5px]">
                      {data.card.testCommand}
                    </code>
                    {isPlaceholderCommand(data.card.testCommand) && <NotReal what="command" />}
                  </dd>
                </div>
                {data.card.dependsOn.length > 0 && (
                  <div>
                    <dt className="mb-1 text-[11.5px] text-muted-foreground">Waits for</dt>
                    <dd>{data.card.dependsOn.join(", ")}</dd>
                  </div>
                )}
              </dl>
            )}

            <Section>Activity</Section>
            <Timeline events={activity} reviews={data.reviews} />

            {data.reviews.length > 0 && (
              <>
                <Section>Reviews</Section>
                <div className="space-y-2">
                  {data.reviews.map((r) => (
                    <div key={r.file} className="rounded-lg border px-3 py-2.5 text-[12.5px]">
                      <div className="flex items-center gap-1.5">
                        <AgentAvatar name="Review Agent" />
                        <span className="font-medium">{r.reviewer}</span>
                        {r.model && <span className="text-muted-foreground">· {shortModel(r.model)}</span>}
                        <span className="ml-auto">
                          <Prop tone={r.status === "done" ? "ok" : "bad"}>{r.status ?? "?"}</Prop>
                        </span>
                      </div>
                      {r.why && <p className="mt-1.5 text-muted-foreground">{r.why}</p>}
                      {r.findings.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {r.findings.map((f, i) => (
                            <li key={i} className="flex flex-wrap items-baseline gap-1.5">
                              <Prop
                                tone={
                                  f.severity === "blocker"
                                    ? "bad"
                                    : f.severity === "major"
                                      ? "warn"
                                      : undefined
                                }
                              >
                                {f.severity ?? "note"}
                              </Prop>
                              <span>{f.message}</span>
                              {f.file && (
                                <code className="font-mono text-[11px] text-muted-foreground">
                                  {f.file}
                                  {f.line !== undefined ? `:${f.line}` : ""}
                                </code>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}

            {data.calls.length > 0 && (
              <div ref={callsRef} className="scroll-mt-2">
                <Section>
                  Model calls{" "}
                  <span className="font-normal text-muted-foreground">
                    · {data.calls.length} calls · {formatNumber(row.tokens)} tokens
                  </span>
                </Section>
                <table className="w-full text-[12px]">
                  <tbody>
                    {data.calls.map((c, i) => (
                      <tr key={i} className="border-b last:border-0">
                        <td className="py-1 text-muted-foreground">{formatTime(c.ts)}</td>
                        <td className="py-1">{shortModel(c.model)}</td>
                        <td className="py-1 text-right tabular-nums">{c.tokensIn + c.tokensOut}</td>
                        <td className="py-1 pl-3 text-muted-foreground">{c.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
