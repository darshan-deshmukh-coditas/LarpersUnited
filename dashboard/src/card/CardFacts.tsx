// A8: more card detail from the card payload: attempts (model, outcome, time), tokens, duration,
// the last gate result and why a card is parked. Fields the payload lacks are simply not shown.
import type { CardDetail, GateResult } from "../api";
import { formatNumber, formatTime } from "../api";
import { shortModel } from "../Views";
import { cn } from "@/lib/utils";

const OUTCOME_TONE: Record<CardDetail["attempts"][number]["outcome"], string> = {
  running: "text-blue-700",
  failed: "text-red-700",
  committed: "text-emerald-700",
  parked: "text-amber-800",
};

/** "42 s", "3 min 5 s", "1 h 2 min". */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${s % 60 ? ` ${s % 60} s` : ""}`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** Wall time from the card's first to its last event (or to `now` while it is still running). */
export function cardDuration(
  data: Pick<CardDetail, "events" | "attempts">,
  running: boolean,
  now = Date.now(),
): number | undefined {
  const times = [
    ...data.events.map((e) => Date.parse(e.ts)),
    ...data.attempts.map((a) => (a.startedAt ? Date.parse(a.startedAt) : NaN)),
  ].filter((t) => Number.isFinite(t));
  if (times.length === 0) return undefined;
  const start = Math.min(...times);
  const end = running ? now : Math.max(...times);
  return end - start;
}

/** The newest gate result across the card, its attempts and its board row. */
export function lastGate(data: Pick<CardDetail, "gates" | "attempts" | "row">): GateResult | undefined {
  const all = [...data.gates, ...data.attempts.flatMap((a) => a.gates)];
  if (data.row.lastGate) all.push(data.row.lastGate);
  return all.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)).at(-1);
}

export function CardFacts({ data, running }: { data: CardDetail; running: boolean }) {
  const gate = lastGate(data);
  const duration = cardDuration(data, running);
  const tokensIn = data.calls.reduce((s, c) => s + c.tokensIn, 0);
  const tokensOut = data.calls.reduce((s, c) => s + c.tokensOut, 0);
  const modelMs = data.calls.reduce((s, c) => s + c.ms, 0);
  const parked = data.row.parkedReason ?? data.state?.parkedReason;
  return (
    <div className="mt-4 space-y-3 text-[12.5px]">
      {data.row.status === "parked" && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
          <span className="font-medium">Why it is parked:</span> {parked ?? "no reason was recorded."}
        </p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {duration !== undefined && (
          <>
            <dt className="text-muted-foreground">Duration</dt>
            <dd>
              {formatDuration(duration)}
              {modelMs > 0 && (
                <span className="text-muted-foreground"> · {formatDuration(modelMs)} in model calls</span>
              )}
            </dd>
          </>
        )}
        {data.calls.length > 0 && (
          <>
            <dt className="text-muted-foreground">Tokens</dt>
            <dd className="tabular-nums">
              {formatNumber(tokensIn + tokensOut)}{" "}
              <span className="text-muted-foreground">
                ({formatNumber(tokensIn)} in · {formatNumber(tokensOut)} out)
              </span>
            </dd>
          </>
        )}
        {gate && (
          <>
            <dt className="text-muted-foreground">Last gate</dt>
            <dd>
              <span className={cn("font-medium", gate.ok ? "text-emerald-700" : "text-red-700")}>
                {gate.gate} {gate.ok ? "passed" : "failed"}
              </span>
              {gate.total !== undefined && (
                <span className="text-muted-foreground">
                  {" "}
                  · {gate.passing ?? 0}/{gate.total}
                </span>
              )}
              {gate.headline && <span className="block text-muted-foreground">{gate.headline}</span>}
            </dd>
          </>
        )}
      </dl>
      {data.attempts.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-[13px] font-semibold">Attempts</h3>
          <ol className="space-y-1">
            {data.attempts.map((a) => {
              const g = a.gates.at(-1);
              return (
                <li key={a.attempt} className="grid grid-cols-[auto_1fr_auto] items-baseline gap-2">
                  <span className="text-muted-foreground tabular-nums">#{a.attempt}</span>
                  <span className="min-w-0 break-words">
                    {a.model ? shortModel(a.model) : "model unknown"}
                    {a.rung !== undefined && <span className="text-muted-foreground"> · rung {a.rung}</span>}
                    {a.withNotes && <span className="text-muted-foreground"> · with notes</span>}
                    {" · "}
                    <span className={OUTCOME_TONE[a.outcome]}>{a.outcome}</span>
                    {g && !g.ok && (
                      <span className="text-muted-foreground">
                        {" "}
                        ({g.gate}
                        {g.headline ? `: ${g.headline}` : ""})
                      </span>
                    )}
                  </span>
                  <time className="text-[11px] whitespace-nowrap text-muted-foreground" title={a.startedAt}>
                    {a.startedAt ? formatTime(a.startedAt) : ""}
                  </time>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
