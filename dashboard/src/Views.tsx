import { useEffect, useMemo, useState } from "react";
import {
  formatMinutes,
  formatNumber,
  formatTime,
  formatUsd,
  urls,
  type CardDetail,
  type CardRow,
  type CardStatus,
  type FactoryEvent,
  type Fetcher,
  type LogView,
  type ReportView,
  type RunDetail,
  type SpecView,
  type Stage,
  type UsageRow,
} from "./api";
import { Markdown } from "./Markdown";
import {
  CARD_STATUS_TEXT,
  EVENT_HELP,
  Empty,
  Icon,
  Kpi,
  Legend,
  LIFECYCLE_TEXT,
  Loading,
  PHASE_TEXT,
  Panel,
  Pill,
  Progress,
  RUNGS,
  STAGE_STATUS_TEXT,
  StatusDot,
  Tip,
  useEscape,
} from "./ui";

function useJson<T>(
  fetcher: Fetcher,
  url: string | null,
  deps: unknown[] = [],
): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    fetcher(url)
      .then((d) => alive && (setData(d as T), setError(null)))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher, url, ...deps]);
  return { data, error };
}

/* ---------------- explain the factory ---------------- */

export function PipelineExplainer({ fetcher }: { fetcher: Fetcher }) {
  const { data } = useJson<Stage[]>(fetcher, "/api/stages");
  if (!data) return null;
  return (
    <div className="explainer" aria-label="How the factory works">
      <h2>How the factory works</h2>
      <ol className="explainer-list">
        {data.map((s) => (
          <li key={s.id}>
            <span className="step-n">{s.n}</span>
            <div>
              <strong>{s.label}</strong> <span className="muted">· {s.who}</span>
              <p>{s.description}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---------------- simple view ---------------- */

export function SimpleView({
  detail,
  fetcher,
  onAnswer,
  onResume,
  onStop,
}: {
  detail: RunDetail;
  fetcher: Fetcher;
  onAnswer: () => void;
  onResume: () => void;
  onStop?: () => void;
}) {
  const openQs = detail.questions.filter((q) => q.open);
  const [card, setCard] = useState<string | null>(null);
  const showReport = detail.lifecycle === "done" || detail.reportExists;
  const { data: report } = useJson<ReportView>(fetcher, showReport ? urls.report(detail.runId) : null, [
    detail.lifecycle,
  ]);
  const life = LIFECYCLE_TEXT[detail.lifecycle];
  return (
    <div className="simple" aria-label="Simple view">
      <section className="hero">
        <div className="hero-top">
          <div>
            <div className="eyebrow">{detail.title}</div>
            <h1 data-testid="headline">{detail.headline}</h1>
            <p className="muted">
              {life.help} Started {formatTime(detail.startedAt)} · running for{" "}
              {formatMinutes(detail.clock.elapsedMinutes)}
            </p>
          </div>
          <div className="hero-pct" aria-label="Percent complete">
            {detail.progress}%
          </div>
        </div>
        <Progress value={detail.progress} label="Run progress" />
        <div className="hero-actions">
          {detail.preview?.url && (
            <a className="button primary" href={detail.preview.url} target="_blank" rel="noreferrer">
              Open the {detail.preview.promoted ? "live" : "preview"} app <Icon name="external" />
            </a>
          )}
          {detail.canResume && (
            <button type="button" className="primary" onClick={onResume}>
              Resume the run
            </button>
          )}
          {detail.process?.alive && onStop && (
            <button type="button" onClick={onStop}>
              Stop the run
            </button>
          )}
        </div>
      </section>

      {openQs.length > 0 && (
        <section className="callout warn" aria-label="Questions for you">
          <h2>The factory needs your input</h2>
          {openQs.map((q) => (
            <p key={q.id}>
              <strong>{q.text}</strong>
              <br />
              <span className="muted">{q.help}</span>
            </p>
          ))}
          <button type="button" className="primary" onClick={onAnswer}>
            Answer
          </button>
        </section>
      )}

      <div className="simple-grid">
        <Panel title="Steps" help="The factory's stations, in order. Hover a step to see what it does.">
          <ol className="steps">
            {detail.stages.map((s) => (
              <li key={s.id} className={`step step-${s.status}`} title={s.description}>
                <StatusDot status={s.status} />
                <span className="step-label">{s.plain}</span>
                <span className="step-status">{STAGE_STATUS_TEXT[s.status].label}</span>
              </li>
            ))}
          </ol>
        </Panel>

        <Panel
          title="What you asked for"
          help="Each acceptance criterion from the spec. Done means every task covering it was built, tested, reviewed and committed."
        >
          {detail.criteria.length === 0 ? (
            <Empty>The spec is not written yet.</Empty>
          ) : (
            <>
              <p className="muted">
                {detail.kpis.criteria.done} of {detail.kpis.criteria.total} done
              </p>
              <ul className="checklist" aria-label="Acceptance criteria">
                {detail.criteria.map((c) => (
                  <li key={c.id} className={c.done ? "ok" : "todo"}>
                    <span className="check" aria-hidden="true">
                      {c.done ? "✓" : "○"}
                    </span>
                    <span>
                      {c.text}
                      {!c.done && c.reason && <small className="muted"> — {c.reason}</small>}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>
      </div>

      {detail.cards.length > 0 && (
        <Panel
          title="Work board"
          help="Each card is one small task. Cards move left to right as an agent builds, reviews and commits them. Click a card for details."
        >
          <CardsBoard cards={detail.cards} onCard={setCard} simple />
        </Panel>
      )}
      {card && (
        <CardDrawer runId={detail.runId} cardId={card} fetcher={fetcher} onClose={() => setCard(null)} />
      )}

      {report && (
        <Panel title={report.written ? "Final report" : "Report so far"}>
          <Markdown text={report.markdown} />
        </Panel>
      )}
    </div>
  );
}

/* ---------------- detailed view ---------------- */

const TABS = ["Overview", "Cards", "Timeline", "Models & cost", "Spec & report", "Logs"] as const;
type Tab = (typeof TABS)[number];

export function DetailedView({
  detail,
  events,
  fetcher,
  onResume,
  onStop,
}: {
  detail: RunDetail;
  events: FactoryEvent[];
  fetcher: Fetcher;
  onResume: () => void;
  onStop?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("Overview");
  const [card, setCard] = useState<string | null>(null);
  return (
    <div className="detailed" aria-label="Detailed view">
      <PipelineFlow stages={detail.stages} />
      <KpiRow detail={detail} />
      <nav className="tabs" role="tablist" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </nav>
      {tab === "Overview" && (
        <Overview detail={detail} onResume={onResume} onStop={onStop} onCard={setCard} />
      )}
      {tab === "Cards" && <CardsBoard cards={detail.cards} onCard={setCard} />}
      {tab === "Timeline" && <Timeline events={events} stages={detail.stages} onCard={setCard} />}
      {tab === "Models & cost" && <Models detail={detail} />}
      {tab === "Spec & report" && <SpecReport detail={detail} fetcher={fetcher} />}
      {tab === "Logs" && <Logs detail={detail} fetcher={fetcher} />}
      {card && (
        <CardDrawer runId={detail.runId} cardId={card} fetcher={fetcher} onClose={() => setCard(null)} />
      )}
    </div>
  );
}

function PipelineFlow({ stages }: { stages: Stage[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const sel = stages.find((s) => s.id === open);
  return (
    <section className="panel" aria-label="Pipeline">
      <header className="panel-head">
        <h2>
          Pipeline{" "}
          <Tip text="Each box is a station of the factory. Click one to see what it does and what gate it must pass." />
        </h2>
        <Legend />
      </header>
      <ol className="flow">
        {stages.map((s) => (
          <li key={s.id} className={`flow-node node-${s.status}`} data-stage={s.id}>
            <button
              type="button"
              title={s.description}
              onClick={() => setOpen(open === s.id ? null : s.id)}
              aria-expanded={open === s.id}
            >
              <span className="node-n">{s.n}</span>
              <span className="node-label">{s.label}</span>
              <span className="node-word">{s.word}</span>
              <span className="node-status">
                <StatusDot status={s.status} /> {STAGE_STATUS_TEXT[s.status].label}
              </span>
              {s.events > 0 && <span className="node-ev">{s.events} events</span>}
            </button>
          </li>
        ))}
      </ol>
      {sel && (
        <div className="flow-detail" role="note">
          <strong>
            {sel.n}. {sel.label}
          </strong>{" "}
          <span className="muted">({sel.who})</span>
          <p>{sel.description}</p>
          <p className="muted">
            Status: {STAGE_STATUS_TEXT[sel.status].label}
            {sel.firstTs && ` · first ${formatTime(sel.firstTs)}`}
            {sel.lastTs && ` · last ${formatTime(sel.lastTs)} (${sel.last ?? ""})`}
          </p>
        </div>
      )}
    </section>
  );
}

function KpiRow({ detail }: { detail: RunDetail }) {
  const k = detail.kpis;
  const c = detail.clock;
  return (
    <div className="kpis" aria-label="Key numbers">
      <Kpi
        label="Cards"
        testId="kpi-cards"
        value={`${k.cards.committed}/${k.cards.total}`}
        sub={`${k.cards.building + k.cards.review} active · ${k.cards.queued} queued · ${k.cards.parked} parked`}
        help="Task cards from the planner. Committed = merged to the run branch."
      />
      <Kpi
        label="Criteria done"
        testId="kpi-criteria"
        value={`${k.criteria.done}/${k.criteria.total}`}
        help="Acceptance criteria whose covering cards are all committed."
      />
      <Kpi
        label="Tests"
        value={k.tests.total > 0 ? `${k.tests.passing}/${k.tests.total}` : "—"}
        sub={k.sealed ? `sealed ${k.sealed.passing}/${k.sealed.total}` : k.tests.source}
        tone={k.tests.total > 0 && k.tests.passing === k.tests.total ? "ok" : undefined}
        help="From the last real test run (a gate or integration), never from a model."
      />
      <Kpi label="Commits" value={k.commits} help="git rev-list --count on the run branch." />
      <Kpi
        label="Clock"
        value={formatMinutes(c.elapsedMinutes)}
        sub={
          c.windowMinutes
            ? `${Math.round((c.share ?? 0) * 100)}% of ${c.windowMinutes}m · ${c.phase}`
            : `phase: ${c.phase}`
        }
        tone={c.phase === "freeze" ? "bad" : c.phase === "focus" ? "warn" : undefined}
        help={`${PHASE_TEXT.normal} ${PHASE_TEXT.focus} ${PHASE_TEXT.freeze}`}
      />
      <Kpi
        label="Model calls"
        value={formatNumber(k.calls)}
        sub={`${formatNumber(k.tokens)} tokens · ${k.r429} × 429`}
        help="From cost.jsonl, the router's own log."
      />
      <Kpi label="Cost" value={formatUsd(k.costUsd)} help="Free models only; the sum of cost.jsonl." />
      <Kpi
        label="Fix loops / rollbacks"
        value={`${k.fixLoops} / ${k.rollbacks}`}
        tone={k.rollbacks > 0 ? "warn" : undefined}
        help="Times fix cards went back to build; deploy rollbacks."
      />
    </div>
  );
}

function Overview({
  detail,
  onResume,
  onStop,
  onCard,
}: {
  detail: RunDetail;
  onResume: () => void;
  onStop?: (() => void) | undefined;
  onCard: (id: string) => void;
}) {
  const c = detail.clock;
  return (
    <div className="grid">
      <Panel title="Run" help="Where this run lives and what it is doing.">
        <dl className="kv">
          <dt>Headline</dt>
          <dd>{detail.headline}</dd>
          <dt>Status</dt>
          <dd>
            <Pill tone={LIFECYCLE_TEXT[detail.lifecycle].tone}>{LIFECYCLE_TEXT[detail.lifecycle].label}</Pill>
            {detail.canResume && (
              <button type="button" className="small" onClick={onResume}>
                Resume
              </button>
            )}
            {detail.process?.alive && onStop && (
              <button type="button" className="small" onClick={onStop}>
                Stop
              </button>
            )}
          </dd>
          <dt>Stuck on</dt>
          <dd>{detail.kpis.stuckOn}</dd>
          <dt>Target</dt>
          <dd className="mono">{detail.target}</dd>
          <dt>Run id</dt>
          <dd className="mono">{detail.runId}</dd>
          {detail.process && (
            <>
              <dt>Process</dt>
              <dd>
                pid {detail.process.pid} ({detail.process.alive ? "alive" : "not running"})
              </dd>
            </>
          )}
          {detail.preview?.url && (
            <>
              <dt>Preview</dt>
              <dd>
                <a href={detail.preview.url} target="_blank" rel="noreferrer">
                  {detail.preview.url}
                </a>{" "}
                {detail.preview.promoted && <Pill tone="ok">promoted</Pill>}
                {detail.preview.rolledBack && <Pill tone="warn">rolled back</Pill>}
              </dd>
            </>
          )}
        </dl>
      </Panel>

      <Panel
        title="Run clock"
        help="At 70% of the window the queue focuses on failing sealed tests; at 90% it freezes and ships."
      >
        {c.windowMinutes ? (
          <>
            <Progress
              value={(c.share ?? 0) * 100}
              label="Clock"
              markers={[
                { at: c.focusAt * 100, label: "focus" },
                { at: c.freezeAt * 100, label: "freeze" },
              ]}
            />
            <p className="muted">
              {formatMinutes(c.elapsedMinutes)} of {c.windowMinutes}m. {PHASE_TEXT[c.phase]}
            </p>
          </>
        ) : (
          <p className="muted">
            No run window configured: {formatMinutes(c.elapsedMinutes)} elapsed. {PHASE_TEXT[c.phase]}
          </p>
        )}
      </Panel>

      <Panel
        title="Questions"
        help="The factory asks a human only for a spec conflict, a card that ran the whole ladder, or a missing secret."
      >
        {detail.questions.length === 0 ? (
          <Empty>No questions asked.</Empty>
        ) : (
          <ul className="list">
            {detail.questions.map((q) => (
              <li key={q.id}>
                <Pill tone={q.open ? "warn" : "ok"}>{q.open ? "open" : "answered"}</Pill>{" "}
                <strong>{q.id}</strong> [{q.reason}] {q.text}
                {q.answer && <div className="muted">→ {q.answer}</div>}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title="Fix loop & rollbacks"
        help="Failures from integration, acceptance, deploy or watch become fix cards that go back to build."
      >
        {detail.fixes.length === 0 && detail.rollbacks.length === 0 && detail.loops.length === 0 ? (
          <Empty>No fix cards or rollbacks yet.</Empty>
        ) : (
          <ul className="list">
            {detail.loops.map((l, i) => (
              <li key={`l${i}`}>
                ↺ Loop {l.round ?? i + 1} at {formatTime(l.ts)}{" "}
                {l.why && <span className="muted">— {l.why}</span>}
              </li>
            ))}
            {detail.fixes.map((f) => (
              <li key={f.cardId}>
                <button type="button" className="link" onClick={() => onCard(f.cardId)}>
                  {f.cardId}
                </button>{" "}
                {f.title} <Pill tone="muted">from {f.origin.stage}</Pill>{" "}
                <Pill tone={CARD_STATUS_TEXT[f.status as CardStatus]?.tone ?? "muted"}>{f.status}</Pill>
              </li>
            ))}
            {detail.rollbacks.map((r, i) => (
              <li key={`r${i}`}>
                ⤺ Rollback at {formatTime(r.ts)} <code>{JSON.stringify(r.data)}</code>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title="Services"
        help="Optional Coditas services (Potato login, Sunset UI) and how this run uses them."
      >
        {detail.services ? (
          <dl className="kv">
            <dt>Potato</dt>
            <dd>{detail.services.potato ?? "unknown"}</dd>
            <dt>Sunset</dt>
            <dd>{detail.services.sunset ?? "unknown"}</dd>
            {(detail.services.notes ?? []).map((n, i) => (
              <dd key={i} className="muted">
                {n}
              </dd>
            ))}
          </dl>
        ) : (
          <Empty>Not recorded yet (preflight writes it).</Empty>
        )}
      </Panel>

      <Panel title="Reviewer notes" help="Minor findings; they don't block a card and go to the run report.">
        {detail.notes.length === 0 ? (
          <Empty>None.</Empty>
        ) : (
          <ul className="list">
            {detail.notes.map((n, i) => (
              <li key={i}>
                {n.cardId && <strong>{n.cardId} </strong>}
                {n.reviewer && <Pill tone="muted">{n.reviewer}</Pill>} {n.message}{" "}
                {n.file && (
                  <code>
                    {n.file}
                    {n.line !== undefined ? `:${n.line}` : ""}
                  </code>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

const COLUMNS: CardStatus[] = ["queued", "building", "review", "paused", "committed", "parked"];

/** Who holds a card right now, Multica-style: the agent role for its column, and the model. */
export function assigneeOf(c: CardRow): { role: string; model?: string; tone: string } {
  const model = c.model ? shortModel(c.model) : undefined;
  const withModel = (role: string, tone: string) => (model ? { role, model, tone } : { role, tone });
  switch (c.status) {
    case "building":
      return withModel(c.kind === "fix" ? "Fixer" : "Coder", "info");
    case "review":
      return { role: "Reviewer", tone: "info" };
    case "committed":
      return withModel("Done", "ok");
    case "paused":
      return { role: "You", tone: "warn" };
    case "parked":
      return { role: "Parked", tone: "bad" };
    default:
      return { role: "Unassigned", tone: "muted" };
  }
}

/** `z-ai/glm-5.3-flash@nvidia` → `glm-5.3-flash`. */
export function shortModel(ref: string): string {
  const id = ref.split("@")[0] ?? ref;
  return id.slice(id.lastIndexOf("/") + 1);
}

function AssigneeChip({ card }: { card: CardRow }) {
  const a = assigneeOf(card);
  return (
    <span className={`assignee tone-${a.tone}`} title={a.model ? `${a.role} · ${card.model ?? ""}` : a.role}>
      <span className="avatar" aria-hidden="true">
        {a.role.charAt(0)}
      </span>
      <span>{a.role}</span>
      {a.model && <span className="assignee-model">{a.model}</span>}
    </span>
  );
}

function CardsBoard({
  cards,
  onCard,
  simple = false,
}: {
  cards: CardRow[];
  onCard: (id: string) => void;
  simple?: boolean;
}) {
  if (cards.length === 0) return <Empty>No cards yet. The planner makes them at station 3.</Empty>;
  return (
    <section aria-label="Cards board" className="board">
      {COLUMNS.map((col) => {
        const list = cards.filter((c) => c.status === col);
        return (
          <div key={col} className="board-col" data-status={col}>
            <h3 title={CARD_STATUS_TEXT[col].help}>
              {CARD_STATUS_TEXT[col].label} <span className="count">{list.length}</span>
            </h3>
            <ul aria-label={`${CARD_STATUS_TEXT[col].label} cards`}>
              {list.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className={`card-tile tone-${CARD_STATUS_TEXT[c.status].tone}`}
                    onClick={() => onCard(c.id)}
                  >
                    <span className="card-id">
                      {c.id}
                      {c.kind === "fix" && (
                        <Pill tone="warn">fix{c.origin ? ` · ${c.origin.stage}` : ""}</Pill>
                      )}
                    </span>
                    <span className="card-title">{c.title}</span>
                    <AssigneeChip card={c} />
                    {!simple && (
                      <span className="card-meta">
                        {c.model && <span>{c.model}</span>}
                        {c.rung !== undefined && <span title={RUNGS[c.rung]}>rung {c.rung}</span>}
                        {c.attempts > 0 && <span>{c.attempts} att.</span>}
                        {c.lastGate && (
                          <span className={c.lastGate.ok ? "ok" : "bad"}>
                            {c.lastGate.gate} {c.lastGate.ok ? "✓" : "✗"}
                          </span>
                        )}
                        {c.findings.blocker + c.findings.major > 0 && (
                          <span className="bad">{c.findings.blocker + c.findings.major} findings</span>
                        )}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function CardDrawer({
  runId,
  cardId,
  fetcher,
  onClose,
}: {
  runId: string;
  cardId: string;
  fetcher: Fetcher;
  onClose: () => void;
}) {
  const { data, error } = useJson<CardDetail>(fetcher, urls.card(runId, cardId));
  useEscape(onClose);
  return (
    <aside className="drawer" role="dialog" aria-label={`Card ${cardId}`}>
      <header className="drawer-head">
        <h2>
          {cardId} {data?.row.title}
        </h2>
        <button type="button" onClick={onClose} aria-label="Close card">
          <Icon name="close" />
        </button>
      </header>
      {error && <p className="form-error">{error}</p>}
      {!data && !error && <Loading />}
      {data && (
        <div className="drawer-body">
          <p>
            <Pill
              tone={CARD_STATUS_TEXT[data.row.status].tone}
              title={CARD_STATUS_TEXT[data.row.status].help}
            >
              {CARD_STATUS_TEXT[data.row.status].label}
            </Pill>{" "}
            {data.row.kind} card · {data.row.attempts} attempts · {data.row.calls} model calls ·{" "}
            {formatNumber(data.row.tokens)} tokens
            {data.row.commit && (
              <>
                {" "}
                · commit <code>{data.row.commit}</code>
              </>
            )}
          </p>
          {data.row.parkedReason && <p className="form-error">Parked: {data.row.parkedReason}</p>}
          {data.row.origin && (
            <p>
              Fix card created by <strong>{data.row.origin.stage}</strong> at {formatTime(data.row.origin.ts)}{" "}
              for {data.row.origin.criteria.join(", ")}
            </p>
          )}
          {data.card && (
            <dl className="kv">
              <dt>Criteria</dt>
              <dd>{data.card.criteria.join(", ")}</dd>
              <dt>Allowed files</dt>
              <dd className="mono">{data.card.allowedFiles.join(", ")}</dd>
              <dt>Depends on</dt>
              <dd>{data.card.dependsOn.join(", ") || "—"}</dd>
              <dt>Test command</dt>
              <dd className="mono">{data.card.testCommand}</dd>
              <dt>Context tier</dt>
              <dd>{data.card.contextTier}</dd>
            </dl>
          )}
          <h3>Attempts (escalation ladder)</h3>
          {data.attempts.length === 0 ? (
            <Empty>No attempts yet.</Empty>
          ) : (
            <ol className="attempts">
              {data.attempts.map((a) => (
                <li key={a.attempt} className={`attempt out-${a.outcome}`}>
                  <div>
                    <strong>Attempt {a.attempt}</strong>{" "}
                    {a.rung !== undefined && (
                      <span title={RUNGS[a.rung]}>
                        · rung {a.rung}: {RUNGS[a.rung] ?? ""}
                      </span>
                    )}{" "}
                    {a.model && <code>{a.model}</code>}{" "}
                    <Pill tone={a.outcome === "committed" ? "ok" : a.outcome === "running" ? "info" : "bad"}>
                      {a.outcome}
                    </Pill>
                  </div>
                  <ul className="gates">
                    {a.gates.map((g, i) => (
                      <li key={i} className={g.ok ? "ok" : "bad"}>
                        {g.ok ? "✓" : "✗"} {g.gate}
                        {g.total !== undefined && ` ${g.passing ?? 0}/${g.total}`}
                        {g.headline && <span className="muted"> — {g.headline}</span>}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          )}
          <h3>Reviews</h3>
          {data.reviews.length === 0 ? (
            <Empty>No reviewer envelopes yet.</Empty>
          ) : (
            data.reviews.map((r) => (
              <div key={r.file} className="review">
                <div>
                  <strong>{r.reviewer}</strong> {r.model && <code>{r.model}</code>}{" "}
                  <Pill tone={r.status === "done" ? "ok" : "bad"}>{r.status ?? "?"}</Pill>
                </div>
                {r.why && <p className="muted">{r.why}</p>}
                <ul className="list">
                  {r.findings.map((f, i) => (
                    <li key={i}>
                      <Pill tone={f.severity === "minor" ? "muted" : "bad"}>{f.severity ?? "note"}</Pill>{" "}
                      {f.message}{" "}
                      {f.file && (
                        <code>
                          {f.file}
                          {f.line !== undefined ? `:${f.line}` : ""}
                        </code>
                      )}
                    </li>
                  ))}
                  {r.dropped.length > 0 && (
                    <li className="muted">{r.dropped.length} finding(s) dropped for lack of evidence</li>
                  )}
                </ul>
              </div>
            ))
          )}
          <h3>Model calls</h3>
          {data.calls.length === 0 ? (
            <Empty>None recorded.</Empty>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Model</th>
                  <th>Tokens</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.calls.map((c, i) => (
                  <tr key={i}>
                    <td>{formatTime(c.ts)}</td>
                    <td>{c.model}</td>
                    <td>{c.tokensIn + c.tokensOut}</td>
                    <td>{c.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h3>Events</h3>
          <ol className="log">
            {data.events.map((e, i) => (
              <li key={i}>
                <time>{formatTime(e.ts)}</time> {e.type} <span className="muted">{summarize(e.data)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </aside>
  );
}

function summarize(data: unknown): string {
  if (data === null || data === undefined) return "";
  const s = JSON.stringify(data);
  return s.length > 140 ? `${s.slice(0, 137)}…` : s;
}

function Timeline({
  events,
  stages,
  onCard,
}: {
  events: FactoryEvent[];
  stages: Stage[];
  onCard: (id: string) => void;
}) {
  const [station, setStation] = useState("");
  const [text, setText] = useState("");
  const stations = useMemo(
    () => [...new Set([...stages.map((s) => s.word), ...events.map((e) => e.station)])],
    [stages, events],
  );
  const shown = events
    .filter(
      (e) =>
        (station === "" || e.station === station) &&
        (text === "" || `${e.type} ${e.cardId ?? ""}`.includes(text)),
    )
    .slice()
    .reverse();
  return (
    <Panel title="Event timeline" help="Every event the stations append to events.db, newest first.">
      <div className="filters">
        <select aria-label="Filter by station" value={station} onChange={(e) => setStation(e.target.value)}>
          <option value="">All stations</option>
          {stations.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <input
          aria-label="Filter by type or card"
          placeholder="type or card, e.g. gate.fail"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <span className="muted">{shown.length} events</span>
      </div>
      {shown.length === 0 ? (
        <Empty>No events yet.</Empty>
      ) : (
        <ol className="log timeline" aria-label="Events">
          {shown.map((e, i) => (
            <li
              key={`${e.ts}-${i}`}
              className={
                /fail|error|rolled_back|parked|problem/.test(e.type)
                  ? "bad"
                  : /pass|committed|done|promoted/.test(e.type)
                    ? "ok"
                    : ""
              }
            >
              <time>{formatTime(e.ts)}</time> <Pill tone="muted">{e.station}</Pill>{" "}
              <span title={EVENT_HELP[e.type] ?? ""}>{e.type}</span>{" "}
              {e.cardId && (
                <button type="button" className="link" onClick={() => onCard(e.cardId as string)}>
                  {e.cardId}
                </button>
              )}{" "}
              <span className="muted">{summarize(e.data)}</span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function UsageTable({ caption, rows, budget }: { caption: string; rows: UsageRow[]; budget?: boolean }) {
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
          <th>429s</th>
          <th>Errors</th>
          {budget && <th>Budget left</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name} data-row={r.name}>
            <td>
              {r.name}
              {r.provider && r.provider !== r.name ? <span className="muted"> ({r.provider})</span> : null}
            </td>
            <td>{r.calls}</td>
            <td>{formatNumber(r.tokensIn)}</td>
            <td>{formatNumber(r.tokensOut)}</td>
            <td>{r.minutes.toFixed(1)}</td>
            <td data-col="r429">{r.r429}</td>
            <td>{r.failures}</td>
            {budget && <td>{r.budgetLeft === undefined ? "—" : r.budgetLeft}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Models({ detail }: { detail: RunDetail }) {
  const max = Math.max(1, ...detail.usage.byModel.map((m) => m.calls));
  return (
    <div className="grid">
      <Panel
        title="Models"
        className="wide"
        help="Free cloud models only. Calls, tokens and 429 rate-limits come from cost.jsonl; budget left from the router's budget file."
      >
        {detail.usage.byModel.length === 0 ? (
          <Empty>No model calls yet.</Empty>
        ) : (
          <>
            <div className="bars">
              {detail.usage.byModel.map((m) => (
                <div key={m.name} className="bar-row">
                  <span className="bar-label">{m.name}</span>
                  <span className="bar">
                    <span style={{ width: `${(m.calls / max) * 100}%` }} />
                  </span>
                  <span className="bar-val">{m.calls}</span>
                </div>
              ))}
            </div>
            <UsageTable caption="By model" rows={detail.usage.byModel} budget />
          </>
        )}
      </Panel>
      <Panel title="Providers">
        <UsageTable caption="By provider" rows={detail.usage.byProvider} budget />
      </Panel>
      <Panel title="Stations">
        <UsageTable caption="By station" rows={detail.usage.byStation} />
        <p className="muted">
          Wall minutes:{" "}
          {Object.entries(detail.minutesPerStation)
            .map(([k, v]) => `${k} ${(v ?? 0).toFixed(1)}`)
            .join(" · ") || "—"}
        </p>
      </Panel>
      <Panel title="Test trend" help="Each real test run: card gates and integration.">
        {detail.testTrend.length === 0 ? (
          <Empty>No test runs yet.</Empty>
        ) : (
          <ol className="log">
            {detail.testTrend.map((t, i) => (
              <li key={i}>
                <time>{formatTime(t.ts)}</time> {t.passing}/{t.total} ({t.source})
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}

function SpecReport({ detail, fetcher }: { detail: RunDetail; fetcher: Fetcher }) {
  const { data: spec } = useJson<SpecView>(fetcher, urls.spec(detail.runId), [detail.kpis.cards.committed]);
  const { data: report } = useJson<ReportView>(fetcher, urls.report(detail.runId), [
    detail.kpis.cards.committed,
    detail.lifecycle,
  ]);
  return (
    <div className="grid">
      <Panel title="Problem statement">
        <Markdown text={detail.problem || "_none_"} />
      </Panel>
      <Panel title="Acceptance criteria">
        <table>
          <thead>
            <tr>
              <th>Criterion</th>
              <th>Status</th>
              <th>Cards</th>
            </tr>
          </thead>
          <tbody>
            {detail.criteria.map((c) => (
              <tr key={c.id}>
                <td>
                  <strong>{c.id}</strong> {c.text}
                </td>
                <td>
                  {c.done ? <Pill tone="ok">done</Pill> : <Pill tone="muted">{c.reason || "not done"}</Pill>}
                </td>
                <td>{c.cards.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title="SPEC.md" className="wide">
        {spec?.exists ? <Markdown text={spec.markdown} /> : <Empty>Not written yet.</Empty>}
      </Panel>
      <Panel
        title={report?.written ? "RUN_REPORT.md" : "Run report (live preview, not yet written)"}
        className="wide"
      >
        {report ? <Markdown text={report.markdown} /> : <Loading />}
      </Panel>
    </div>
  );
}

function Logs({ detail, fetcher }: { detail: RunDetail; fetcher: Fetcher }) {
  const [selected, setSelected] = useState<string | null>(null);
  const log = detail.logs.find((entry) => entry.name === selected) ?? detail.logs[0];
  const { data } = useJson<LogView>(fetcher, log ? urls.log(detail.runId, log.name) : null, [log?.bytes]);
  return (
    <Panel title="Logs" help="Run logs and coder prompts for each attempt. Secrets are masked.">
      {detail.logs.length === 0 ? (
        <Empty>No logs yet.</Empty>
      ) : (
        <>
          <div className="filters">
            <select
              aria-label="Log file"
              value={log?.name ?? ""}
              onChange={(e) => setSelected(e.target.value)}
            >
              {detail.logs.map((l) => (
                <option key={l.name} value={l.name}>
                  {l.name} ({formatNumber(l.bytes)} B)
                </option>
              ))}
            </select>
          </div>
          {data?.truncated && <p>Showing the last 64 KiB.</p>}
          <pre className="logview">{data?.text ?? ""}</pre>
        </>
      )}
    </Panel>
  );
}
