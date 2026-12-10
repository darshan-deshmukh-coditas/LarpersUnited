// M01.T11, M01.T12: the state machine walks the stations in order and resumes from state.json.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../core/config.js";
import { RunStore } from "../core/run-store.js";
import { STATION_NAMES, type RunState, type StationName } from "../core/schemas.js";
import { systemClock, type RunContext, type Station, type StationResult } from "../core/station.js";
import { EventLog } from "../status/events.js";
import { runPipeline } from "./state-machine.js";
import { noopStations } from "./stations.js";

let target: string;

beforeAll(async () => {
  target = await fs.mkdtemp(path.join(os.tmpdir(), "factory-sm-"));
});

afterAll(async () => {
  await fs.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

function context(store: RunStore): RunContext {
  return {
    store,
    events: EventLog.open(store.eventsFile),
    config: loadConfig({ envFile: "missing.env", env: {} }),
    clock: systemClock,
  };
}

/** Stations that record their name and the persisted state they saw while running. */
function recording(
  log: { name: StationName; seen: RunState }[],
  override: Partial<Record<StationName, (ctx: RunContext) => Promise<StationResult>>> = {},
): Station[] {
  return STATION_NAMES.map((name) => ({
    name,
    run: async (ctx) => {
      log.push({ name, seen: ctx.store.loadState() });
      return (await override[name]?.(ctx)) ?? { ok: true };
    },
  }));
}

describe("M01.T11 runs the 8 stations in order", () => {
  it("walks every station and records the station before and after each one", async () => {
    const store = RunStore.create(target);
    const ctx = context(store);
    const log: { name: StationName; seen: RunState }[] = [];
    try {
      const result = await runPipeline(ctx, recording(log));
      expect(result.status).toBe("done");

      expect(log.map((entry) => entry.name)).toEqual([...STATION_NAMES]);
      log.forEach((entry, i) => {
        expect(entry.seen.station).toBe(entry.name);
        expect(entry.seen.completed).toEqual(STATION_NAMES.slice(0, i));
      });

      const final = store.loadState();
      expect(final.station).toBe("done");
      expect(final.completed).toEqual([...STATION_NAMES]);

      const types = ctx.events.tail(100).map((e) => `${e.type}:${e.station}`);
      expect(types).toEqual([
        "run.start:understand",
        ...STATION_NAMES.flatMap((name) => [`station.start:${name}`, `station.end:${name}`]),
        "run.done:watch",
      ]);
    } finally {
      ctx.events.close();
    }
  });

  it("stops on a failed station and keeps it as the current one", async () => {
    const store = RunStore.create(target);
    const ctx = context(store);
    const log: { name: StationName; seen: RunState }[] = [];
    try {
      const result = await runPipeline(
        ctx,
        recording(log, { test: () => Promise.resolve({ ok: false, note: "2 sealed tests red" }) }),
      );
      expect(result).toMatchObject({ status: "failed", station: "test", note: "2 sealed tests red" });
      expect(log.map((entry) => entry.name)).toEqual(["understand", "specify", "plan", "build", "test"]);
      expect(store.loadState()).toMatchObject({
        station: "test",
        completed: ["understand", "specify", "plan", "build"],
      });
      expect(ctx.events.tail(1)[0]).toMatchObject({
        type: "station.end",
        station: "test",
        data: { ok: false },
      });
    } finally {
      ctx.events.close();
    }
  });

  it("follows `next` back to an earlier station", async () => {
    const store = RunStore.create(target);
    const ctx = context(store);
    const log: { name: StationName; seen: RunState }[] = [];
    let reviews = 0;
    try {
      const result = await runPipeline(
        ctx,
        recording(log, {
          review: () => Promise.resolve(++reviews === 1 ? { ok: true, next: "build" } : { ok: true }),
        }),
      );
      expect(result.status).toBe("done");
      expect(log.map((entry) => entry.name)).toEqual([
        ...["understand", "specify", "plan", "build", "test", "review"],
        ...["build", "test", "review", "deploy", "watch"],
      ]);
    } finally {
      ctx.events.close();
    }
  });
});

describe("M01.T12 resume", () => {
  it("continues at build after a stop after plan, without re-running understand, specify or plan", async () => {
    const store = RunStore.create(target);
    const first = context(store);
    const firstLog: { name: StationName; seen: RunState }[] = [];
    try {
      await expect(
        runPipeline(
          first,
          recording(firstLog, {
            build: () => Promise.reject(new Error("killed")),
          }),
        ),
      ).rejects.toThrow("killed");
    } finally {
      first.events.close();
    }
    expect(firstLog.map((entry) => entry.name)).toEqual(["understand", "specify", "plan", "build"]);

    // A new process: reopen the run from disk.
    const reopened = RunStore.open(target, store.runId);
    expect(reopened.loadState()).toMatchObject({
      station: "build",
      completed: ["understand", "specify", "plan"],
    });

    const second = context(reopened);
    const secondLog: { name: StationName; seen: RunState }[] = [];
    try {
      const result = await runPipeline(second, recording(secondLog));
      expect(result.status).toBe("done");
      expect(secondLog.map((entry) => entry.name)).toEqual(["build", "test", "review", "deploy", "watch"]);
      expect(reopened.loadState().station).toBe("done");
      expect(second.events.countBy("type")).toMatchObject({ "run.resume": 1, "station.error": 1 });
    } finally {
      second.events.close();
    }
  });

  it("does nothing for a run that is already done", async () => {
    const store = RunStore.create(target);
    const ctx = context(store);
    try {
      await runPipeline(ctx, noopStations());
      const log: { name: StationName; seen: RunState }[] = [];
      expect((await runPipeline(ctx, recording(log))).status).toBe("done");
      expect(log).toEqual([]);
    } finally {
      ctx.events.close();
    }
  });
});
