/**
 * Unattended runs never sit forever on a question.
 *
 * A run process exits when it asks a human (or a step is blocked on an answer). On event day nobody may be
 * watching, so the dashboard server runs this small watcher: every few seconds it looks at each run in the
 * index, and an open question older than `humans.autoAnswerSeconds` gets its default answer (the asking
 * agent's recommendation, else the fallback text) through the normal answer + resume path. The question is
 * marked `autoAnswered` and a `question.auto_answered` event is written. A human answer that arrives later
 * is recorded as `lateAnswer` and not applied (actions.ts `answer`).
 *
 * On when `humans.unattended: true` or `FACTORY_UNATTENDED=1`, and `autoAnswerSeconds` is above 0.
 */
import { RunIndex } from "../core/run-index.js";
import { RunStore } from "../core/run-store.js";
import type { StationName } from "../core/schemas.js";
import { defaultAnswerFor } from "../orchestrator/questions.js";
import { answerAndResume, type ActionDeps, type AnswerResult } from "./actions.js";
import { EventLog } from "./events.js";

export interface AutoAnswerSettings {
  unattended: boolean;
  autoAnswerSeconds: number;
}

/** Settings from `factory.config.yaml` `humans`, with `FACTORY_UNATTENDED=1` turning unattended on. */
export function autoAnswerSettings(
  humans: Partial<AutoAnswerSettings> | undefined,
  env: NodeJS.ProcessEnv = process.env,
): AutoAnswerSettings {
  const flag = env.FACTORY_UNATTENDED?.trim().toLowerCase();
  return {
    unattended: humans?.unattended === true || flag === "1" || flag === "true",
    autoAnswerSeconds: humans?.autoAnswerSeconds ?? 300,
  };
}

export function autoAnswerOn(settings: AutoAnswerSettings): boolean {
  return settings.unattended && settings.autoAnswerSeconds > 0;
}

export interface AutoAnswerDeps {
  /** The runs to watch. Default: every run in the run index. */
  stores?: () => RunStore[];
  indexFile?: string;
  actions: ActionDeps;
  /** A reason not to restart a run (another run is live on its project). */
  busy?: (store: RunStore) => string | undefined;
  now?: () => Date;
}

export interface AutoAnswered {
  runId: string;
  questionId: string;
  answer: string;
  result: AnswerResult;
}

function indexStores(indexFile: string | undefined): RunStore[] {
  const stores: RunStore[] = [];
  for (const entry of new RunIndex(indexFile).list()) {
    try {
      stores.push(RunStore.open(entry.target, entry.runId));
    } catch {
      // The target moved or the run was deleted.
    }
  }
  return stores;
}

/** One pass: apply the default answer to every open question that has waited long enough. */
export function autoAnswerTick(settings: AutoAnswerSettings, deps: AutoAnswerDeps): AutoAnswered[] {
  if (!autoAnswerOn(settings)) return [];
  const now = (deps.now?.() ?? new Date()).getTime();
  const waitMs = settings.autoAnswerSeconds * 1000;
  const done: AutoAnswered[] = [];
  for (const store of deps.stores?.() ?? indexStores(deps.indexFile)) {
    let state;
    try {
      state = store.loadState();
    } catch {
      continue;
    }
    if (state.station === "done") continue;
    const due = state.questions.filter(
      (q) => q.answer === undefined && now - Date.parse(q.askedAt) >= waitMs,
    );
    for (const question of due) {
      const answer = defaultAnswerFor(question);
      try {
        const busy = deps.busy;
        const result = answerAndResume(
          store,
          { questionId: question.id, text: answer },
          deps.actions,
          busy ? () => busy(store) : undefined,
        );
        markAutoAnswered(store, question.id, question.station, answer);
        done.push({ runId: store.runId, questionId: question.id, answer, result });
      } catch {
        // A human answered in the same moment (409) or the run is unreadable: try again next tick.
      }
    }
  }
  return done;
}

function markAutoAnswered(store: RunStore, questionId: string, station: StationName, answer: string): void {
  store.updateState((state) => ({
    ...state,
    questions: state.questions.map((q) => (q.id === questionId ? { ...q, autoAnswered: true } : q)),
  }));
  const events = EventLog.open(store.eventsFile);
  try {
    events.append({
      runId: store.runId,
      station,
      type: "question.auto_answered",
      data: { questionId, answer },
    });
  } finally {
    events.close();
  }
}

export interface AutoAnswerWatcher {
  stop(): void;
}

/** Poll every `intervalMs` (default 10 s). Does nothing when auto-answer is off. */
export function startAutoAnswer(
  settings: AutoAnswerSettings,
  deps: AutoAnswerDeps,
  intervalMs = 10_000,
): AutoAnswerWatcher {
  if (!autoAnswerOn(settings)) return { stop: () => undefined };
  const timer = setInterval(() => {
    try {
      autoAnswerTick(settings, deps);
    } catch {
      // Never let the watcher take the dashboard down.
    }
  }, intervalMs);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}
