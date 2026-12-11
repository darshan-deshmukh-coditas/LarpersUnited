import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  defaultFetcher,
  defaultPoster,
  urls,
  type FactoryEvent,
  type Fetcher,
  type Poster,
  type QuestionView,
  type RunDetail,
  type RunSummary,
} from "./api";
import { Icon, LIFECYCLE_TEXT, Loading, Pill, useEscape } from "./ui";
import { DetailedView, PipelineExplainer, SimpleView } from "./Views";

export const TAIL_CAP = 500;
export type Mode = "simple" | "detailed";

export type AppProps = { fetcher?: Fetcher; poster?: Poster; pollMs?: number; initialMode?: Mode };

function storedMode(): Mode {
  try {
    return localStorage.getItem("factory.mode") === "detailed" ? "detailed" : "simple";
  } catch {
    return "simple";
  }
}

export function App({
  fetcher = defaultFetcher,
  poster = defaultPoster,
  pollMs = 4000,
  initialMode,
}: AppProps) {
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [events, setEvents] = useState<FactoryEvent[]>([]);
  const [mode, setModeState] = useState<Mode>(initialMode ?? storedMode());
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [showQuestions, setShowQuestions] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const lastTs = useRef<{ run?: string; ts?: string }>({});
  const [tick, setTick] = useState(0);

  const setMode = (m: Mode) => {
    setModeState(m);
    try {
      localStorage.setItem("factory.mode", m);
    } catch {
      // storage unavailable
    }
  };

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const list = (await fetcher(urls.runs())) as RunSummary[];
        if (!alive) return;
        setRuns(list);
        const runId = selected ?? list[0]?.runId;
        if (!runId) {
          setDetail(null);
          setError(null);
          return;
        }
        const [d, ev] = await Promise.all([
          fetcher(urls.run(runId)) as Promise<RunDetail>,
          fetcher(
            urls.events(runId, lastTs.current.run === runId ? lastTs.current.ts : undefined),
          ) as Promise<FactoryEvent[]>,
        ]);
        if (!alive) return;
        setDetail(d);
        if (lastTs.current.run !== runId) {
          lastTs.current = { run: runId };
          setEvents(ev.slice(-TAIL_CAP));
        } else if (ev.length > 0) {
          setEvents((prev) => [...prev, ...ev].slice(-TAIL_CAP));
        }
        const last = ev.at(-1);
        if (last) lastTs.current = { run: runId, ts: last.ts };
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

  const openQs = detail?.questions.filter((q) => q.open) ?? [];
  const runId = detail?.runId;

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

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true">
            <Icon name="factory" />
          </span>
          <div>
            <div className="brand-name">Software Factory</div>
            <div className="brand-sub">from a problem statement to a deployed app</div>
          </div>
        </div>
        <div className="topbar-mid">
          {runs && runs.length > 0 && (
            <label className="run-picker">
              <span>Run</span>
              <select
                aria-label="Choose a run"
                value={runId ?? ""}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setDetail(null);
                  setEvents([]);
                }}
              >
                {runs.map((r) => (
                  <option key={r.runId} value={r.runId}>
                    {r.title} · {LIFECYCLE_TEXT[r.lifecycle].label} · {r.runId}
                  </option>
                ))}
              </select>
            </label>
          )}
          {detail && (
            <Pill tone={LIFECYCLE_TEXT[detail.lifecycle].tone} title={LIFECYCLE_TEXT[detail.lifecycle].help}>
              {LIFECYCLE_TEXT[detail.lifecycle].label}
            </Pill>
          )}
        </div>
        <div className="topbar-right">
          <button
            type="button"
            className={`bell ${openQs.length > 0 ? "has" : ""}`}
            aria-label={`Questions for you: ${openQs.length}`}
            onClick={() => setShowQuestions(true)}
          >
            <Icon name="mail" /> Questions <span className="badge">{openQs.length}</span>
          </button>
          <div className="toggle" role="group" aria-label="View mode">
            <button type="button" aria-pressed={mode === "simple"} onClick={() => setMode("simple")}>
              Simple
            </button>
            <button type="button" aria-pressed={mode === "detailed"} onClick={() => setMode("detailed")}>
              Detailed
            </button>
          </div>
          <button type="button" className="primary" onClick={() => setShowNew(true)}>
            + New run
          </button>
        </div>
      </header>

      {error && (
        <div className="banner bad" role="alert">
          Cannot reach the factory: {error}
        </div>
      )}
      {notice && (
        <div className="banner info" role="status">
          {notice}
          <button type="button" className="link" onClick={() => setNotice(null)}>
            dismiss
          </button>
        </div>
      )}
      {openQs.length > 0 && !showQuestions && (
        <div className="banner warn" role="status">
          The factory has {openQs.length === 1 ? "a question" : `${openQs.length} questions`} for you.{" "}
          <button type="button" className="link" onClick={() => setShowQuestions(true)}>
            Answer now
          </button>
        </div>
      )}

      <main className="content" id="main">
        {runs === null && !error && <Loading />}
        {runs !== null && runs.length === 0 && <Welcome fetcher={fetcher} onStart={() => setShowNew(true)} />}
        {detail &&
          (mode === "simple" ? (
            <SimpleView
              detail={detail}
              fetcher={fetcher}
              onAnswer={() => setShowQuestions(true)}
              onResume={resume}
              onStop={stop}
            />
          ) : (
            <DetailedView detail={detail} events={events} fetcher={fetcher} onResume={resume} onStop={stop} />
          ))}
      </main>

      {showNew && (
        <NewRunDialog
          poster={poster}
          onClose={() => setShowNew(false)}
          onStarted={(id) => {
            setShowNew(false);
            setSelected(id);
            setDetail(null);
            setEvents([]);
            setNotice(`Run ${id} started. Follow it here; it takes a while.`);
            refresh();
          }}
        />
      )}
      {showQuestions && detail && (
        <QuestionsDialog
          questions={detail.questions}
          runId={detail.runId}
          poster={poster}
          onClose={() => setShowQuestions(false)}
          onAnswered={() => refresh()}
        />
      )}
    </div>
  );
}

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
  poster,
  onClose,
  onStarted,
}: {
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
  useEscape(onClose);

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
      onStarted(res.runId);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    setProblem(await file.text());
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Start a new run"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>Start a new run</h2>
        <form onSubmit={(e) => void submit(e)}>
          <label className="field">
            <span>Project folder</span>
            <small>The full path of the project on this computer. It must be a git repository.</small>
            <input
              aria-label="Project folder"
              placeholder="C:\\projects\\my-app"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          <label className="field">
            <span>What should the factory build?</span>
            <small>
              Write it like you would for a developer: the goal, who uses it, and how you will know it works.
              Markdown is fine.
            </small>
            <textarea
              aria-label="Problem statement"
              rows={12}
              placeholder={
                "# Risk filters on the items page\n\nUsers should be able to filter items by risk level...\n\nDone when:\n- ..."
              }
              value={problem}
              onChange={(e) => setProblem(e.target.value)}
            />
          </label>
          <label className="field file">
            <span>…or load a Markdown file</span>
            <input
              aria-label="Load problem file"
              type="file"
              accept=".md,.markdown,.txt"
              onChange={(e) => void loadFile(e.target.files?.[0])}
            />
          </label>
          {err && (
            <p className="form-error" role="alert">
              {err}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? "Starting…" : "Start the run"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const REASON_TITLE: Record<QuestionView["reason"], string> = {
  "spec-conflict": "The spec needs a decision",
  "ladder-exhausted": "A task is stuck",
  "missing-secret": "Something is missing",
};

function QuestionsDialog({
  questions,
  runId,
  poster,
  onClose,
  onAnswered,
}: {
  questions: QuestionView[];
  runId: string;
  poster: Poster;
  onClose: () => void;
  onAnswered: () => void;
}) {
  const open = questions.filter((q) => q.open);
  const answered = questions.filter((q) => !q.open);
  useEscape(onClose);
  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Questions from the factory"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>Questions from the factory</h2>
        {open.length === 0 && <p className="empty">No open questions.</p>}
        {open.map((q) => (
          <AnswerForm key={q.id} q={q} runId={runId} poster={poster} onAnswered={onAnswered} />
        ))}
        {answered.length > 0 && (
          <details className="answered">
            <summary>Answered ({answered.length})</summary>
            {answered.map((q) => (
              <div key={q.id} className="qa">
                <p>
                  <strong>{q.text}</strong>
                </p>
                <p>→ {q.answer}</p>
              </div>
            ))}
          </details>
        )}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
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
  if (state === "done") return <div className="question done">Your answer was saved.</div>;
  return (
    <form className="question" onSubmit={(e) => void submit(e)} aria-label={`Question ${q.id}`}>
      <div className="question-kind">{REASON_TITLE[q.reason]}</div>
      <p className="question-text">{q.text}</p>
      <p className="question-help">{q.help}</p>
      {q.blocks.length > 0 && <p className="question-meta">Waiting on this: {q.blocks.join(", ")}</p>}
      <textarea
        aria-label={`Answer to ${q.id}`}
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Your answer"
      />
      {err && (
        <p className="form-error" role="alert">
          {err}
        </p>
      )}
      <button type="submit" className="primary" disabled={state === "busy"}>
        {state === "busy" ? "Sending…" : "Send answer"}
      </button>
    </form>
  );
}
