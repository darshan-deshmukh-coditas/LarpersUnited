// The Activity feed (Multica timeline, shadcn only): agent cards with content, "↳ handed to" rows,
// "N routine events" folds. Failures are never folded. Grouping lives in buildTimeline.ts.
import { useState, type ReactNode } from "react";
import { Check, ChevronRight, CircleAlert, FileText, GitCommitHorizontal, ListChecks, X } from "lucide-react";
import { formatTime, type FactoryEvent } from "../api";
import { AgentAvatar, EVENT_TONE, eventLine } from "../Workspace";
import { shortModel } from "../Views";
import {
  actorOf as actorName,
  buildTimeline,
  type GatePill,
  type Review,
  type TimelineItem,
} from "./buildTimeline";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

const TONE = {
  ok: "bg-emerald-50 text-emerald-700 border-emerald-200",
  bad: "bg-red-50 text-red-700 border-red-200",
  warn: "bg-amber-50 text-amber-800 border-amber-200",
  muted: "bg-muted text-muted-foreground",
};

function Time({ ts }: { ts: string }) {
  return (
    <time className="text-[11px] whitespace-nowrap text-muted-foreground" title={ts}>
      {formatTime(ts)}
    </time>
  );
}

function Pill({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <Badge variant="outline" className={cn("h-5 gap-1 rounded-md font-normal", ok ? TONE.ok : TONE.bad)}>
      {ok ? <Check className="size-3" aria-hidden="true" /> : <X className="size-3" aria-hidden="true" />}
      {children}
    </Badge>
  );
}

/** One plain row on the spine: avatar, bold actor, sentence, time. */
function Row({ actor, event, tone }: { actor: string; event: FactoryEvent; tone?: string }) {
  return (
    <li className="grid grid-cols-[18px_1fr_auto] items-start gap-2">
      <AgentAvatar name={actor} className="mt-px" />
      <span className="min-w-0 break-words">
        <span className="font-medium">{actor}</span>{" "}
        <span className={tone ?? EVENT_TONE[event.type] ?? "text-muted-foreground"}>{eventLine(event)}</span>
      </span>
      <Time ts={event.ts} />
    </li>
  );
}

/** An agent card: header row (avatar, actor, title, time) and a bordered body. */
function AgentCard({
  actor,
  icon,
  title,
  ts,
  tone,
  children,
}: {
  actor: string;
  icon: ReactNode;
  title: ReactNode;
  ts?: string;
  tone?: "bad";
  children?: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[18px_1fr] items-start gap-2">
      <AgentAvatar name={actor} className="mt-2" />
      <div
        className={cn(
          "min-w-0 rounded-lg border bg-card px-3 py-2.5",
          tone === "bad" && "border-red-200 bg-red-50/40",
        )}
      >
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground [&_svg]:size-3.5">{icon}</span>
          <span className="font-medium">{actor}</span>
          <span className="min-w-0 truncate text-muted-foreground">{title}</span>
          <span className="ml-auto" />
          {ts && <Time ts={ts} />}
        </div>
        {children && <div className="mt-2">{children}</div>}
      </div>
    </li>
  );
}

function Routine({ events }: { events: FactoryEvent[] }) {
  const [open, setOpen] = useState(false);
  const first = events[0]?.ts ?? "";
  const last = events.at(-1)?.ts ?? "";
  return (
    <li>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="flex w-full items-center gap-1.5 rounded-md py-0.5 pl-[26px] text-left text-[12px] text-muted-foreground hover:text-foreground">
          <ChevronRight
            className={cn("size-3.5 transition-transform", open && "rotate-90")}
            aria-hidden="true"
          />
          <span>
            {events.length} routine events
            {first && last ? ` · ${formatTime(first)} – ${formatTime(last)}` : ""}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ol className="mt-2 space-y-2 border-l pl-3 ml-[8px]">
            {events.map((e, i) => (
              <Row key={i} actor={actorName(e)} event={e} />
            ))}
          </ol>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

function Gates({ gates }: { gates: GatePill[] }) {
  if (gates.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {gates.map((g) => (
        <Pill key={g.label} ok={g.ok}>
          {g.label}
        </Pill>
      ))}
    </div>
  );
}

function ReviewCard({ review }: { review: Review }) {
  const approved = review.status === "done";
  return (
    <AgentCard
      actor="Review Agent"
      icon={<ListChecks />}
      title={
        <>
          {review.reviewer}
          {review.model ? ` · ${shortModel(review.model)}` : ""}
        </>
      }
      tone={approved ? undefined : "bad"}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline" className={cn("h-5 rounded-md font-normal", approved ? TONE.ok : TONE.bad)}>
          {approved ? "approved" : (review.status ?? "no verdict")}
        </Badge>
        <span className="text-muted-foreground">
          {review.findings.length === 0
            ? "no findings"
            : `${String(review.findings.length)} finding${review.findings.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {review.why && <p className="mt-1.5 text-muted-foreground">{review.why}</p>}
      {review.findings.length > 0 && (
        <ul className="mt-2 space-y-1">
          {review.findings.map((f, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-1.5">
              <Badge
                variant="outline"
                className={cn(
                  "h-5 rounded-md font-normal",
                  f.severity === "blocker" || f.severity === "major" ? TONE.bad : TONE.warn,
                )}
              >
                {f.severity ?? "note"}
              </Badge>
              {f.file && (
                <code className="rounded bg-muted px-1 font-mono text-[11px]">
                  {f.file}
                  {f.line ? `:${String(f.line)}` : ""}
                </code>
              )}
              <span className="min-w-0 break-words">{f.message}</span>
            </li>
          ))}
        </ul>
      )}
    </AgentCard>
  );
}

function Item({ item }: { item: TimelineItem }) {
  switch (item.kind) {
    case "routine":
      return <Routine events={item.events} />;
    case "event":
      return <Row actor={item.actor} event={item.event} />;
    case "handoff":
      return (
        <li className="flex items-center gap-1.5 pl-[26px] text-[12px] text-muted-foreground">
          <span aria-hidden="true">↳</span> handed to <AgentAvatar name={item.to} className="size-3.5" />
          <span className="font-medium text-foreground">{item.to}</span>
        </li>
      );
    case "spec":
      return (
        <AgentCard actor="Spec Agent" icon={<FileText />} title="wrote the spec" ts={item.event.ts}>
          <p>
            {item.criteria} acceptance criteri{item.criteria === 1 ? "on" : "a"}
            {item.questions > 0
              ? `, ${String(item.questions)} question${item.questions === 1 ? "" : "s"} for you`
              : ", no open questions"}
            .
          </p>
        </AgentCard>
      );
    case "plan":
      return (
        <AgentCard actor="Plan Agent" icon={<ListChecks />} title="wrote the plan" ts={item.event.ts}>
          {item.steps.length > 0 ? (
            <ul className="space-y-1">
              {item.steps.map((s, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <span className="mt-0.5 size-3.5 shrink-0 rounded-[4px] border" aria-hidden="true" />
                  <span className="min-w-0 break-words">{s}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              Split the work into {item.cards} card{item.cards === 1 ? "" : "s"}.
            </p>
          )}
          {item.warnings.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-amber-800">
              {item.warnings.map((w, i) => (
                <li key={i}>⚠ {w}</li>
              ))}
            </ul>
          )}
        </AgentCard>
      );
    case "commit":
      return (
        <AgentCard
          actor="Coder Agent"
          icon={<GitCommitHorizontal />}
          title={
            <>
              committed <code className="font-mono text-foreground">{item.sha.slice(0, 7)}</code> after{" "}
              {item.attempts} attempt{item.attempts === 1 ? "" : "s"}
            </>
          }
          ts={item.event.ts}
        >
          <Gates gates={item.gates} />
        </AgentCard>
      );
    case "review":
      return <ReviewCard review={item.review} />;
    case "failure":
      return (
        <AgentCard
          actor={item.actor}
          icon={<CircleAlert className="text-red-600" />}
          title={<span className="text-red-700">{eventLine(item.event)}</span>}
          ts={item.event.ts}
          tone="bad"
        >
          {item.output && (
            <pre className="line-clamp-6 rounded-md border bg-muted/50 p-2 font-mono text-[11px] whitespace-pre-wrap">
              {item.output}
            </pre>
          )}
        </AgentCard>
      );
  }
}

export function Timeline({ events, reviews = [] }: { events: FactoryEvent[]; reviews?: Review[] }) {
  const items = buildTimeline(events, reviews);
  if (items.length === 0) return <p className="text-sm text-muted-foreground">No activity yet.</p>;
  return (
    <ol className="relative space-y-3 text-[12.5px]">
      {items.map((item, i) => (
        <Item key={i} item={item} />
      ))}
    </ol>
  );
}
