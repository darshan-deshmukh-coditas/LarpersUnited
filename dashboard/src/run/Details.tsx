// Run view, Details tab: stations timeline, model calls, gate results per card, files changed.
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatNumber,
  formatSeconds,
  formatTime,
  formatUsd,
  urls,
  type Fetcher,
  type RunDetail,
  type RunOutput,
} from "../api";
import { DataTable, StateBadge, StepIcon, durationMs, stepState, useJson } from "./shared";

export function Details({ detail, fetcher }: { detail: RunDetail; fetcher: Fetcher }) {
  const { data: output, error: outputError } = useJson<RunOutput>(fetcher, urls.output(detail.runId), [
    detail.kpis.commits,
  ]);
  const stages = detail.stages ?? [];
  const byModel = detail.usage?.byModel ?? [];
  const cards = detail.cards ?? [];
  const files = output?.files ?? [];

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-5">
      <Card>
        <CardHeader>
          <CardTitle>Stations</CardTitle>
          <CardDescription>Each step of the line, when it ran and for how long.</CardDescription>
        </CardHeader>
        <CardContent>
          <ol aria-label="Stations" className="relative flex flex-col gap-3 border-l pl-5">
            {stages.map((s) => {
              const st = stepState(s, detail);
              const ms = durationMs(s.firstTs, st === "running" ? undefined : s.lastTs);
              const stationMin = detail.minutesPerStation?.[s.word];
              return (
                <li key={s.id} className="relative">
                  <span className="absolute top-0.5 -left-[27px] rounded-full bg-card">
                    <StepIcon state={st} />
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {s.n}. {s.label}
                    </span>
                    <StateBadge state={st} />
                    <span className="text-xs text-muted-foreground">
                      {s.firstTs
                        ? `${formatTime(s.firstTs)}${s.lastTs ? ` to ${formatTime(s.lastTs)}` : ""}`
                        : "not started"}
                      {ms !== undefined
                        ? ` · ${formatSeconds(ms / 1000)}`
                        : stationMin !== undefined
                          ? ` · ${formatSeconds(stationMin * 60)}`
                          : ""}
                      {s.events ? ` · ${s.events} events` : ""}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">{s.last ?? s.description}</p>
                </li>
              );
            })}
          </ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Model calls</CardTitle>
          <CardDescription>
            {formatNumber(detail.kpis.calls)} calls · {formatNumber(detail.kpis.tokens)} tokens ·{" "}
            {formatUsd(detail.kpis.costUsd)}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            head={["Model", "Provider", "Calls", "Tokens in", "Tokens out", "Avg latency", "Outcome", "Cost"]}
            align={["left", "left", "right", "right", "right", "right", "left", "right"]}
            empty="No model calls yet."
            rows={byModel.map((m) => [
              <span className="font-mono">{m.name}</span>,
              m.provider ?? "-",
              formatNumber(m.calls),
              formatNumber(m.tokensIn),
              formatNumber(m.tokensOut),
              m.calls ? formatSeconds((m.minutes * 60) / m.calls) : "-",
              m.failures || m.r429 ? (
                <StateBadge
                  state={m.failures ? "failed" : "warn"}
                  label={[m.failures ? `${m.failures} failed` : "", m.r429 ? `${m.r429} rate limited` : ""]
                    .filter(Boolean)
                    .join(", ")}
                />
              ) : (
                <StateBadge state="done" label="All ok" />
              ),
              formatUsd(m.costUsd),
            ])}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Gate results per card</CardTitle>
          <CardDescription>The latest gate each card went through.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            head={["Card", "Status", "Attempts", "Gate", "Result", "Tests", "Findings", "Time"]}
            align={["left", "left", "right", "left", "left", "right", "left", "right"]}
            empty="No cards yet."
            rows={cards.map((c) => {
              const g = c.lastGate;
              const f = c.findings;
              return [
                <span title={c.title}>
                  <span className="font-mono text-muted-foreground">{c.id}</span> {c.title}
                </span>,
                c.status,
                String(c.attempts),
                g?.gate ?? "-",
                g ? (
                  <StateBadge
                    state={g.ok ? "done" : "failed"}
                    label={g.ok ? "Passed" : g.headline || "Failed"}
                  />
                ) : (
                  "-"
                ),
                g?.total !== undefined ? `${g.passing ?? 0}/${g.total}` : "-",
                f.blocker + f.major + f.minor
                  ? `${f.blocker} blocker, ${f.major} major, ${f.minor} minor`
                  : "none",
                g?.ms !== undefined ? formatSeconds(g.ms / 1000) : "-",
              ];
            })}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Files changed</CardTitle>
          <CardDescription>
            {output?.branch ? `On ${output.branch}` : "On the run branch"}
            {files.length ? ` · ${files.length} files` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {outputError ? (
            <p className="text-sm text-muted-foreground">Could not load the changes: {outputError}</p>
          ) : !output ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <DataTable
              head={["File", "Added", "Removed"]}
              align={["left", "right", "right"]}
              empty="No files changed yet."
              rows={files.map((f) => [
                <span className="font-mono">{f.path}</span>,
                <span className="text-emerald-700">+{f.added}</span>,
                <span className="text-red-700">-{f.removed}</span>,
              ])}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
