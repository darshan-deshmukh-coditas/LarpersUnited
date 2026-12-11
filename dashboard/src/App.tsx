import { useEffect, useRef, useState } from "react";
import {
  STATIONS,
  defaultFetcher,
  formatUsd,
  getEvents,
  getModels,
  getSnapshot,
  type CostRow,
  type DashboardSnapshot,
  type FactoryEvent,
  type Fetcher,
  type ModelRow,
  type TrendPoint,
} from "./api";

export const TAIL_CAP = 200;
const DASH = "\u2014";

export type AppProps = { fetcher?: Fetcher; pollMs?: number };

export function App({ fetcher = defaultFetcher, pollMs = 5000 }: AppProps) {
  const [snap, setSnap] = useState<DashboardSnapshot | null>(null);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [events, setEvents] = useState<FactoryEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const lastTs = useRef<string | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const [s, m, ev] = await Promise.all([
          getSnapshot(fetcher),
          getModels(fetcher),
          getEvents(fetcher, lastTs.current),
        ]);
        if (!alive) return;
        setSnap(s);
        setModels(m);
        if (ev.length > 0) {
          const last = ev[ev.length - 1];
          if (last) lastTs.current = last.ts;
          setEvents((prev) => [...prev, ...ev].slice(-TAIL_CAP));
        }
        setError(null);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void tick();
    const id = setInterval(() => void tick(), pollMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [fetcher, pollMs]);

  return (
    <main className="dash">
      <header>
        <h1>Factory status</h1>
        {error && <p className="error">Cannot reach the orchestrator: {error}</p>}
        <pre className="status-text">{snap ? snap.text : "Waiting for the first snapshot..."}</pre>
      </header>
      <div className="grid">
        <PipelineLane snap={snap} />
        <LogTail events={events} />
        <Models models={models} />
        <TestTrend points={snap?.testTrend ?? []} />
        <OpenQuestions snap={snap} />
        <Cost snap={snap} />
      </div>
    </main>
  );
}

function PipelineLane({ snap }: { snap: DashboardSnapshot | null }) {
  const cards = snap?.cards ?? [];
  return (
    <section aria-label="Pipeline lane" className="panel wide">
      <h2>Pipeline lane</h2>
      <div className="lane">
        {STATIONS.map((st) => (
          <div
            key={st}
            className={`column${snap?.status.station === st ? " current" : ""}`}
            data-station={st}
          >
            <h3>{st}</h3>
            <ul aria-label={`${st} cards`}>
              {cards
                .filter((c) => c.station === st)
                .map((c) => (
                  <li key={c.id} className={`card status-${c.status}`}>
                    <strong>{c.id}</strong> {c.title}
                    <div className="meta">
                      {c.status}
                      {c.model ? ` · ${c.model}` : ""}
                      {c.attempts > 0 ? ` · attempt ${c.attempts}` : ""}
                    </div>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function LogTail({ events }: { events: FactoryEvent[] }) {
  return (
    <section aria-label="Log tail" className="panel">
      <h2>Log tail</h2>
      {events.length === 0 ? (
        <p className="empty">No events yet.</p>
      ) : (
        <ol className="log">
          {events.map((e, i) => (
            <li key={`${e.ts}-${i}`}>
              <time>{e.ts}</time> [{e.station}] {e.type}
              {e.cardId ? ` ${e.cardId}` : ""}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Models({ models }: { models: ModelRow[] }) {
  return (
    <section aria-label="Models" className="panel">
      <h2>Models</h2>
      <table>
        <thead>
          <tr>
            <th>Model</th>
            <th>Calls</th>
            <th>Tokens</th>
            <th>429s</th>
            <th>Budget left</th>
          </tr>
        </thead>
        <tbody>
          {models.map((m) => (
            <tr key={m.model} data-model={m.model}>
              <td>
                {m.model}
                {m.provider ? ` (${m.provider})` : ""}
              </td>
              <td>{m.calls}</td>
              <td>{m.tokens}</td>
              <td data-col="r429">{m.r429}</td>
              <td>{m.budgetLeft === undefined ? DASH : m.budgetLeft}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Sparkline({ points }: { points: TrendPoint[] }) {
  const w = 200;
  const h = 40;
  if (points.length < 2) return null;
  const step = w / (points.length - 1);
  const d = points
    .map((p, i) => {
      const ratio = p.total > 0 ? p.passing / p.total : 0;
      return `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(h - ratio * h).toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="passing ratio trend">
      <path d={d} fill="none" stroke="currentColor" strokeWidth={2} />
    </svg>
  );
}

function TestTrend({ points }: { points: TrendPoint[] }) {
  return (
    <section aria-label="Test trend" className="panel">
      <h2>Test trend</h2>
      <Sparkline points={points} />
      {points.length === 0 ? (
        <p className="empty">No test runs yet.</p>
      ) : (
        <ol className="trend">
          {points.map((p, i) => (
            <li key={`${p.ts}-${i}`}>
              <time>{p.ts}</time> {p.passing}/{p.total} ({p.source})
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function OpenQuestions({ snap }: { snap: DashboardSnapshot | null }) {
  const qs = snap?.questions ?? [];
  return (
    <section aria-label="Open questions" className="panel">
      <h2>Open questions</h2>
      {qs.length === 0 ? (
        <p className="empty">No open questions.</p>
      ) : (
        <ul>
          {qs.map((q) => (
            <li key={q.id}>
              <p>
                <strong>{q.id}</strong> [{q.station}] {q.text}
              </p>
              <p className="hint">Answer in the CLI:</p>
              <code>{`factory answer ${q.id} "<text>"`}</code>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CostTable({ caption, rows }: { caption: string; rows: CostRow[] }) {
  return (
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th>Name</th>
          <th>Calls</th>
          <th>Tokens in</th>
          <th>Tokens out</th>
          <th>Minutes</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <td>{r.name}</td>
            <td>{r.calls}</td>
            <td>{r.tokensIn}</td>
            <td>{r.tokensOut}</td>
            <td>{r.minutes.toFixed(1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Cost({ snap }: { snap: DashboardSnapshot | null }) {
  return (
    <section aria-label="Cost" className="panel">
      <h2>Cost</h2>
      <p className="total">
        Total: <strong data-testid="cost-total">{snap ? formatUsd(snap.cost.totalUsd) : DASH}</strong>
      </p>
      <CostTable caption="By model" rows={snap?.cost.byModel ?? []} />
      <CostTable caption="By station" rows={snap?.cost.byStation ?? []} />
    </section>
  );
}
