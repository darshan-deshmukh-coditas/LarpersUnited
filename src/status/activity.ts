/**
 * The live status line of a run (dashboard A2): what is happening right now, in one value.
 *
 * Read from the run's events and state, never from a model:
 *   working  the run's process is alive; the newest `model.start` without a `model.call` after it names
 *            the agent and the model that are working, and since when;
 *   waiting  a question is open;
 *   stopped  the process is gone; the reason is the last `station.end` with `ok:false`, `run.failed` or
 *            `station.error` since the run was last started or resumed;
 *   done     the run finished;
 *   idle     nothing has happened yet.
 */
import type { FactoryEvent, RunState, StationName } from "../core/schemas.js";
import type { Lifecycle } from "./run-view.js";

export interface ActivityView {
  state: "working" | "waiting" | "stopped" | "done" | "idle";
  /** Who is working: "Planner", "Coder" ... (from the station of the call in flight). */
  agent?: string;
  /** The model of the call in flight, as `<id>@<provider>`. */
  model?: string;
  cardId?: string;
  /** Plain-language current step, for when no model call is in flight ("Building the features"). */
  step?: string;
  /** Model calls in flight at once (cards and spec writers run in parallel). */
  inFlight: number;
  /** When the call in flight (or, with none, the last event) started. */
  since?: string;
  /** Seconds from `since` to the server's clock when this was read. */
  sinceSeconds?: number;
  /** The open question, when waiting. */
  question?: string;
  /** Why the run stopped, in one sentence. */
  reason?: string;
  /** Time and type of the last event of any kind. */
  lastEventAt?: string;
  lastEventType?: string;
  lastActivitySeconds?: number;
}

/** A call with no answer after this long is treated as lost (the router times out sooner). */
const OPEN_CALL_MAX_MS = 10 * 60_000;

export const AGENT_OF_STATION: Record<StationName, string> = {
  understand: "Preflight",
  specify: "Spec writer",
  plan: "Planner",
  build: "Coder",
  test: "Test author",
  review: "Reviewer",
  deploy: "Deploy check",
  watch: "Watcher",
};

const obj = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** The first sentence of `text`, one line, at most `max` characters. */
export function oneSentence(text: string, max = 220): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const end = /[.!?](\s|$)/.exec(flat);
  const sentence = end ? flat.slice(0, end.index + 1) : flat;
  return sentence.length > max ? `${sentence.slice(0, max - 1)}…` : sentence;
}

interface OpenCall {
  at: number;
  ts: string;
  model: string;
  station: StationName;
  cardId?: string;
}

/** Calls started and not yet answered, oldest first. A `run.start`/`run.resume` clears them (new process). */
function openCalls(events: FactoryEvent[], now: number): OpenCall[] {
  let open: OpenCall[] = [];
  for (const e of events) {
    if (e.type === "run.start" || e.type === "run.resume") {
      open = [];
    } else if (e.type === "model.start") {
      const model = str(obj(e.data).model);
      if (model !== undefined) {
        open.push({
          at: Date.parse(e.ts),
          ts: e.ts,
          model,
          station: e.station,
          ...(e.cardId === undefined ? {} : { cardId: e.cardId }),
        });
      }
    } else if (e.type === "model.call") {
      const model = str(obj(e.data).model);
      const index = open.findIndex((c) => c.model === model && c.cardId === e.cardId);
      if (index >= 0) open.splice(index, 1);
    }
  }
  return open.filter((c) => now - c.at < OPEN_CALL_MAX_MS);
}

/** Why the run stopped: the latest failure recorded since the process was last started. */
export function stopReason(events: FactoryEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e) continue;
    if (e.type === "run.start" || e.type === "run.resume") return undefined;
    const d = obj(e.data);
    if (e.type === "run.failed") return oneSentence(str(d.note) ?? str(d.message) ?? "The run failed.");
    if (e.type === "station.error") {
      return oneSentence(str(d.message) ?? `The ${e.station} station crashed.`);
    }
    if (e.type === "station.end" && d.ok === false) {
      return oneSentence(str(d.note) ?? `The ${e.station} station stopped the run.`);
    }
  }
  return undefined;
}

export function activityOf(input: {
  state: RunState;
  events: FactoryEvent[];
  lifecycle: Lifecycle;
  now: Date;
  /** The current stage in plain words, e.g. "Building the features". */
  step?: string | undefined;
}): ActivityView {
  const { state, events, lifecycle, now } = input;
  const nowMs = now.getTime();
  const last = events.at(-1);
  const seconds = (ts: string | undefined): number | undefined =>
    ts === undefined || Number.isNaN(Date.parse(ts))
      ? undefined
      : Math.max(0, Math.round((nowMs - Date.parse(ts)) / 1000));
  const lastBits = last
    ? {
        lastEventAt: last.ts,
        lastEventType: last.type,
        ...(seconds(last.ts) === undefined ? {} : { lastActivitySeconds: seconds(last.ts) as number }),
      }
    : {};
  const base = { inFlight: 0, ...lastBits };

  if (lifecycle === "done") return { ...base, state: "done" };

  const open = state.questions.find((q) => q.answer === undefined);
  if (open) {
    const asked = seconds(open.askedAt);
    return {
      ...base,
      state: "waiting",
      question: oneSentence(open.text, 300),
      since: open.askedAt,
      ...(asked === undefined ? {} : { sinceSeconds: asked }),
    };
  }

  if (lifecycle === "running") {
    const calls = openCalls(events, nowMs);
    const call = calls.at(-1);
    if (call) {
      return {
        ...base,
        state: "working",
        agent: AGENT_OF_STATION[call.station],
        model: call.model,
        ...(call.cardId === undefined ? {} : { cardId: call.cardId }),
        ...(input.step === undefined ? {} : { step: input.step }),
        inFlight: calls.length,
        since: call.ts,
        sinceSeconds: seconds(call.ts) ?? 0,
      };
    }
    return {
      ...base,
      state: "working",
      ...(input.step === undefined ? {} : { step: input.step }),
      ...(last ? { since: last.ts, sinceSeconds: seconds(last.ts) ?? 0 } : {}),
    };
  }

  if (lifecycle === "not-started" || !last) return { ...base, state: "idle" };

  const idleMinutes = Math.round((nowMs - Date.parse(last.ts)) / 60_000);
  const reason =
    stopReason(events) ??
    (lifecycle === "stalled"
      ? `Nothing has happened for ${String(idleMinutes)} minutes.`
      : "The run process is not running and nothing was recorded about why (it was probably stopped).");
  return { ...base, state: "stopped", reason, since: last.ts };
}
