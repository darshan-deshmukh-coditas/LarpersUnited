/**
 * The state machine skeleton (M01): runs stations in order and persists progress in `state.json`.
 *
 * Before a station runs, `state.station` is set to it; after it succeeds, it is added to
 * `state.completed`. On restart the pipeline skips completed stations, so a run killed mid-way
 * continues from the station it was in. M14 supplies the real station list.
 */
import type { StationName } from "../core/schemas.js";
import type { RunContext, Station } from "../core/station.js";
import { logError } from "../telemetry/index.js";

export type PipelineResult = { status: "done" } | { status: "failed"; station: StationName; note?: string };

/** Guard against a `next` loop that never ends. */
const MAX_STEPS = 100;

export async function runPipeline(ctx: RunContext, stations: readonly Station[]): Promise<PipelineResult> {
  const { store, events } = ctx;
  const runId = store.runId;
  const first = stations[0];
  if (!first) throw new Error("runPipeline needs at least one station");

  const initial = store.loadState();
  if (initial.station === "done") return { status: "done" };

  const resumed = events.tail(1).length > 0;
  events.append({
    runId,
    station: initial.station,
    type: resumed ? "run.resume" : "run.start",
    data: { completed: initial.completed },
  });

  let index = 0;
  for (let steps = 0; index < stations.length; steps++) {
    const station = stations[index];
    if (!station) break;
    if (steps >= MAX_STEPS) {
      const note = `more than ${String(MAX_STEPS)} station steps; stopping`;
      events.append({ runId, station: station.name, type: "run.failed", data: { note } });
      return { status: "failed", station: station.name, note };
    }
    if (store.loadState().completed.includes(station.name)) {
      index++;
      continue;
    }

    store.updateState((state) => ({ ...state, station: station.name }));
    events.append({ runId, station: station.name, type: "station.start", data: null });
    const startedAt = ctx.clock.now().getTime();

    let result;
    try {
      result = await station.run(ctx);
    } catch (error) {
      logError("station.error", error, { station: station.name }); // telemetry hook: the error with its stack
      const message = error instanceof Error ? error.message : String(error);
      events.append({
        runId,
        station: station.name,
        type: "station.error",
        data: { message }, // append() masks it
      });
      throw error;
    }

    const ms = ctx.clock.now().getTime() - startedAt;
    events.append({
      runId,
      station: station.name,
      type: "station.end",
      data: { ok: result.ok, ms, ...(result.note === undefined ? {} : { note: result.note }) },
    });
    if (!result.ok) {
      return {
        status: "failed",
        station: station.name,
        ...(result.note === undefined ? {} : { note: result.note }),
      };
    }

    if (result.next === undefined) {
      store.updateState((state) => ({ ...state, completed: [...state.completed, station.name] }));
      index++;
      continue;
    }

    // Jump: the target station and everything after it run again.
    const target = stations.findIndex((s) => s.name === result.next);
    if (target < 0) throw new Error(`Station ${station.name} asked for unknown next station ${result.next}`);
    const rerun = new Set(stations.slice(target).map((s) => s.name));
    store.updateState((state) => ({
      ...state,
      completed: [...state.completed, station.name].filter((name) => !rerun.has(name)),
    }));
    index = target;
  }

  const last = stations[stations.length - 1] ?? first;
  store.updateState((state) => ({ ...state, station: "done" }));
  events.append({ runId, station: last.name, type: "run.done", data: null });
  return { status: "done" };
}
