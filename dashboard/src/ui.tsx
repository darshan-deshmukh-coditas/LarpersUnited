// Small shared UI pieces: pills, KPI tiles, progress bars, info tips, legends and glossaries.
import { useEffect, type ReactNode } from "react";
import type { CardStatus, Lifecycle, StageStatus } from "./api";

export const LIFECYCLE_TEXT: Record<Lifecycle, { label: string; tone: string; help: string }> = {
  "not-started": {
    label: "Not started",
    tone: "muted",
    help: "The run exists but no station has started yet.",
  },
  running: { label: "Running", tone: "info", help: "The factory is working on this run right now." },
  waiting: {
    label: "Needs your answer",
    tone: "warn",
    help: "The factory asked a question. Other work continues where it can.",
  },
  done: { label: "Finished", tone: "ok", help: "Every station ran. The report is final." },
  failed: {
    label: "Stopped (error)",
    tone: "bad",
    help: "A station failed. You can resume once the cause is fixed.",
  },
  stopped: {
    label: "Paused",
    tone: "muted",
    help: "The run process is not running. Resume to continue where it left off.",
  },
  stalled: {
    label: "Stalled",
    tone: "warn",
    help: "No events for a while. The process may have died; resume to continue.",
  },
};

export const STAGE_STATUS_TEXT: Record<StageStatus, { label: string; help: string }> = {
  pending: { label: "Not yet", help: "This station has not started." },
  active: { label: "Working", help: "This station is running now." },
  done: { label: "Done", help: "This station finished." },
  warn: { label: "Needs work", help: "Finished, but found problems that became fix cards (or rolled back)." },
  failed: { label: "Failed", help: "This station stopped with a problem." },
};

export const CARD_STATUS_TEXT: Record<CardStatus, { label: string; tone: string; help: string }> = {
  queued: { label: "Queued", tone: "muted", help: "Waiting for its dependencies or a free coder." },
  building: { label: "Building", tone: "info", help: "A coder is working on it in its own worktree." },
  review: { label: "In review", tone: "info", help: "Reviewers are reading the diff." },
  committed: {
    label: "Committed",
    tone: "ok",
    help: "Passed every gate and review; merged to the run branch.",
  },
  parked: {
    label: "Parked",
    tone: "bad",
    help: "Climbed the whole escalation ladder without passing. Never merged.",
  },
  paused: { label: "Paused", tone: "warn", help: "Waiting for a human answer." },
};

/** The escalation ladder for a card (docs/FACTORY_GUIDE.md §3). */
export const RUNGS: Record<number, string> = {
  1: "Primary coder, fresh session",
  2: "Same model, fresh session + failure note",
  3: "Different model family + failure notes",
  4: "Fixer re-plans: split the card or widen context",
  5: "Parked; a human is asked only if it blocks other work",
};

export const PHASE_TEXT = {
  normal: "Normal: every ready card may start.",
  focus: "Focus (70% of the window): only fix cards for failing sealed tests start.",
  freeze: "Freeze (90%): no new cards; final integration, merge gate, deploy and report.",
};

export function Pill({ tone, children, title }: { tone: string; children: ReactNode; title?: string }) {
  return (
    <span className={`pill tone-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function Tip({ text }: { text: string }) {
  return (
    <span className="tip" tabIndex={0} aria-label={text} title={text}>
      ?
    </span>
  );
}

export function Kpi({
  label,
  value,
  sub,
  tone,
  help,
  testId,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: string;
  help?: string;
  testId?: string;
}) {
  return (
    <div className={`kpi ${tone ? `tone-${tone}` : ""}`} data-testid={testId}>
      <div className="kpi-label">
        {label}
        {help && <Tip text={help} />}
      </div>
      <div className="kpi-value">{value}</div>
      {sub !== undefined && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

export function Progress({
  value,
  label,
  markers,
}: {
  value: number;
  label?: string;
  markers?: { at: number; label: string }[];
}) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div
      className="progress"
      role="progressbar"
      aria-valuenow={Math.round(v)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? "progress"}
    >
      <div className="progress-fill" style={{ width: `${v}%` }} />
      {markers?.map((m) => (
        <div key={m.label} className="progress-marker" style={{ left: `${m.at}%` }} title={m.label}>
          <span>{m.label}</span>
        </div>
      ))}
    </div>
  );
}

export function Panel({
  title,
  help,
  children,
  actions,
  className,
  id,
}: {
  title: string;
  help?: string;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section aria-label={title} className={`panel ${className ?? ""}`} id={id}>
      <header className="panel-head">
        <h2>
          {title}
          {help && <Tip text={help} />}
        </h2>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function StatusDot({ status }: { status: StageStatus }) {
  return <span className={`dot dot-${status}`} aria-hidden="true" />;
}

export function Legend() {
  return (
    <div className="legend" aria-label="Legend">
      {(Object.keys(STAGE_STATUS_TEXT) as StageStatus[]).map((s) => (
        <span key={s} title={STAGE_STATUS_TEXT[s].help}>
          <StatusDot status={s} /> {STAGE_STATUS_TEXT[s].label}
        </span>
      ))}
    </div>
  );
}

/** Plain-language meaning of common event types, for the timeline's tooltips. */
export const EVENT_HELP: Record<string, string> = {
  "run.start": "The run started.",
  "run.resume": "The run was resumed after a stop.",
  "run.done": "The whole pipeline finished.",
  "run.failed": "The pipeline stopped with an error.",
  "station.start": "A station started.",
  "station.end": "A station finished.",
  "station.error": "A station threw an error.",
  "card.start": "A coder picked up a card in a fresh worktree.",
  "card.rung": "The card moved on the escalation ladder.",
  "card.attempt": "A new attempt at the card began.",
  "card.gate.pass": "A code gate passed for the card.",
  "card.gate.fail": "A code gate failed; the card goes back with a failure note.",
  "card.note": "A failure note was written for the next attempt.",
  "card.committed": "The card passed every gate and was committed.",
  "card.parked": "The card ran the whole ladder and was parked.",
  "card.stuck": "A stuck detector fired; the card skips up the ladder.",
  "fix.created": "A fix card was created from a failure.",
  "integration.result": "Full regression + sealed tests ran.",
  "acceptance.pass": "The acceptance reviewer found the spec met.",
  "acceptance.gaps": "The acceptance reviewer found gaps; fix cards were made.",
  "merge.passed": "Every check exists, ran and is green.",
  "merge.failed": "The merge gate refused the branch.",
  "deploy.preview_started": "A preview build started.",
  "deploy.smoke": "Smoke tests ran on the preview.",
  "deploy.promoted": "The preview was promoted.",
  "deploy.rolled_back": "Rolled back to the last good build.",
  "watch.problem": "The live app reported a problem.",
  "watch.quiet": "The live app stayed healthy.",
  "question.asked": "The factory asked a human a question.",
  "question.answered": "A human answered a question.",
  "line.loop": "Fix cards were sent back to build (a fix loop).",
  "line.freeze": "The run clock froze the line.",
  "model.call": "A model call was made.",
  "model.fallback": "A model failed; the router fell back to another.",
};

const ICON_PATHS = {
  factory: "M3 21V9l6 4V9l6 4V4h4v17H3z M8 17h2 M13 17h2",
  mail: "M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M3 7l9 6 9-6",
  external: "M14 4h6v6 M20 4l-9 9 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  close: "M6 6l12 12 M18 6L6 18",
} as const;

/** Small inline SVG icons (decorative; the surrounding text carries the meaning). */
export function Icon({ name }: { name: keyof typeof ICON_PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

export function Loading() {
  return (
    <p className="empty loading" role="status">
      Loading…
    </p>
  );
}

/** Close a dialog or drawer with the Escape key. */
export function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}
