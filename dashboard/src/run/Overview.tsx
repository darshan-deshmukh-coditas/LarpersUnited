// Run view, Overview tab: problem, step progress, criteria, cards, cost/time/calls, latest question.
import { CheckCircle2, Circle, MessageCircleQuestion } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardAction } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { formatMinutes, formatNumber, formatTime, formatUsd, type CardStatus, type RunDetail } from "../api";
import { CARD_STATUS_TEXT } from "../ui";
import { StateBadge, StepIcon, stepState } from "./shared";

const CARD_ORDER: CardStatus[] = ["committed", "building", "review", "queued", "paused", "parked"];

export function Overview({ detail, onAnswer }: { detail: RunDetail; onAnswer?: () => void }) {
  const stages = detail.stages ?? [];
  const criteria = detail.criteria ?? [];
  const k = detail.kpis;
  const latestQ = [...(detail.questions ?? [])].sort((a, b) => b.askedAt.localeCompare(a.askedAt))[0];
  const minutes = Object.values(detail.minutesPerStation ?? {}).reduce((s, m) => s + (m ?? 0), 0);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-5">
      {latestQ && (
        <Card size="sm" className={latestQ.open ? "ring-amber-300" : ""}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageCircleQuestion className="size-4 text-amber-600" />
              {latestQ.open ? "The factory is waiting on you" : "Latest question"}
            </CardTitle>
            <CardDescription>
              {latestQ.station}
              {latestQ.cardId ? ` · ${latestQ.cardId}` : ""} · asked {formatTime(latestQ.askedAt)}
            </CardDescription>
            {latestQ.open && onAnswer && (
              <CardAction>
                <Button size="xs" onClick={onAnswer}>
                  Answer
                </Button>
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-1">
            <p>{latestQ.text}</p>
            {latestQ.answer && <p className="text-muted-foreground">Answer: {latestQ.answer}</p>}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Problem</CardTitle>
          <CardDescription data-testid="headline">{detail.headline}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap">
            {detail.problem || detail.title || "No problem statement recorded."}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Steps</CardTitle>
          <CardDescription>{Math.round(detail.progress ?? 0)}% through the line</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Progress value={detail.progress ?? 0} />
          <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {stages.map((s) => {
              const st = stepState(s, detail);
              return (
                <li key={s.id} className="flex items-start gap-2 rounded-lg border bg-background px-3 py-2">
                  <span className="mt-0.5">
                    <StepIcon state={st} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">
                        {s.n}. {s.label}
                      </span>
                      <StateBadge state={st} />
                    </div>
                    <p className="truncate text-xs text-muted-foreground" title={s.last ?? s.plain}>
                      {s.last ?? s.plain}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Acceptance criteria</CardTitle>
            <CardDescription>
              {k.criteria.done} of {k.criteria.total} met
            </CardDescription>
          </CardHeader>
          <CardContent>
            {criteria.length === 0 ? (
              <p className="text-muted-foreground">The spec is not written yet.</p>
            ) : (
              <ul aria-label="Acceptance criteria" className="flex flex-col gap-2">
                {criteria.map((c) => (
                  <li key={c.id} className="flex items-start gap-2">
                    {c.done ? (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                    ) : (
                      <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    )}
                    <div className="min-w-0">
                      <p>
                        <span className="mr-1 font-mono text-xs text-muted-foreground">{c.id}</span>
                        {c.text}
                      </p>
                      {c.reason && <p className="text-xs text-muted-foreground">{c.reason}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Cards</CardTitle>
              <CardDescription>
                {k.cards.committed} of {k.cards.total} committed
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Progress value={k.cards.total ? (k.cards.committed / k.cards.total) * 100 : 0} />
              <dl className="grid grid-cols-3 gap-2">
                {CARD_ORDER.map((s) => (
                  <div key={s} className="rounded-lg border px-2 py-1.5" title={CARD_STATUS_TEXT[s]?.help}>
                    <dt className="text-xs text-muted-foreground">{CARD_STATUS_TEXT[s]?.label ?? s}</dt>
                    <dd className="text-base font-semibold tabular-nums">{k.cards[s] ?? 0}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Cost, time and calls</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                <Stat label="Cost" value={formatUsd(k.costUsd)} />
                <Stat label="Elapsed" value={formatMinutes(detail.clock?.elapsedMinutes ?? minutes)} />
                <Stat label="Model calls" value={formatNumber(k.calls)} />
                <Stat label="Tokens" value={formatNumber(k.tokens)} />
                <Stat label="Rate limited (429)" value={formatNumber(k.r429)} />
                <Stat label="Commits" value={formatNumber(k.commits)} />
                <Stat label="Tests" value={`${k.tests.passing}/${k.tests.total}`} />
                <Stat label="Fix loops" value={formatNumber(k.fixLoops)} />
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
