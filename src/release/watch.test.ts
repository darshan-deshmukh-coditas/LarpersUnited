// M12.T12–T14: the watch window (spec §2 station 10, cut-6).
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeLlm } from "../../test/support/fake-llm.js";
import { makeCard } from "../../test/support/gate-fixture.js";
import { startHealthServer, type HealthServer } from "../../test/support/health-server.js";
import { makeRouter } from "../../test/support/router-fixture.js";
import { loadConfig, type Config } from "../core/config.js";
import { RunStore } from "../core/run-store.js";
import { systemClock, type RunContext } from "../core/station.js";
import { EventLog } from "../status/events.js";
import { writePreview } from "./preview.js";
import type { RollbackResult } from "./rollback.js";
import { createWatchStation, type WatchDeps } from "./watch.js";

let dir: string;
let server: HealthServer;
let llm: FakeLlm;
let ctx: RunContext;
let logFile: string;

const context = (enabled: boolean): RunContext => {
  const base = loadConfig({ envFile: "missing.env", configFile: "missing.yaml", env: {} });
  const config: Config = {
    ...base,
    factory: {
      ...base.factory,
      release: {
        ...base.factory.release,
        healthPath: "/health",
        watch: { ...base.factory.release.watch, enabled },
      },
    },
  };
  return { ...ctx, config };
};

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "factory-watch-"));
  server = await startHealthServer();
  llm = await new FakeLlm().start();
  const store = RunStore.create(dir);
  const events = EventLog.open(store.eventsFile);
  ctx = {
    store,
    events,
    config: loadConfig({ envFile: "missing.env", configFile: "missing.yaml", env: {} }),
    clock: systemClock,
  };
  logFile = path.join(store.dir, "release", "preview.log");
  writePreview(store, {
    url: server.url,
    port: server.port,
    dir,
    commit: "abc",
    tag: "factory/good/r/1",
    pidFile: path.join(store.dir, "release", "preview.pid"),
    logFile,
  });
  writeFileSync(logFile, "listening\n");
});

afterEach(async () => {
  ctx.events.close();
  await server.stop();
  await llm.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** A rollback that records the reason and queues one card made from it. */
function fakeRollback(): { reasons: string[]; fn: NonNullable<WatchDeps["rollback"]> } {
  const reasons: string[] = [];
  return {
    reasons,
    fn: (_ctx, reason): Promise<RollbackResult> => {
      reasons.push(reason);
      return Promise.resolve({
        restoredTag: "factory/good/r/0",
        cards: [makeCard({ id: "FIX-WATCH", kind: "fix", title: reason.split("\n")[0] ?? "fix" })],
      });
    },
  };
}

const NOTE = "health /health answered 500\nfirst error: boom in server/app.ts";

describe("M12.T12 a 5xx in the window rolls back with a fast-pool failure note", () => {
  it("rolls back when health starts answering 500", async () => {
    llm.script("f1", { content: NOTE });
    const rb = fakeRollback();
    const { router } = makeRouter(llm);
    setTimeout(() => {
      server.status = 500;
    }, 300);
    const station = createWatchStation({
      fixer: { fromFailures: () => Promise.resolve([]) },
      router,
      rollback: rb.fn,
      windowMs: 10_000,
      pollMs: 100,
    });
    const result = await station.run(context(true));
    expect(result.ok).toBe(false);
    expect(result.next).toBe("build");
    expect(result.failureNote).toBe(NOTE);
    expect(rb.reasons).toEqual([NOTE]);
    expect(result.rolledBack?.cards.map((c) => c.id)).toEqual(["FIX-WATCH"]);
    expect(llm.requestsFor("f1")).toHaveLength(1);
    expect(ctx.events.tail(10).map((e) => e.type)).toEqual(["watch.start", "watch.problem"]);
  });

  it("rolls back when the app logs a 5xx even though health still answers", async () => {
    llm.script("f1", { content: "POST /api/items gave 500" });
    const rb = fakeRollback();
    const { router } = makeRouter(llm);
    setTimeout(() => {
      appendFileSync(logFile, "POST /api/items 500 Internal Server Error\n");
    }, 250);
    const station = createWatchStation({
      fixer: { fromFailures: () => Promise.resolve([]) },
      router,
      rollback: rb.fn,
      windowMs: 10_000,
      pollMs: 100,
    });
    const result = await station.run(context(true));
    expect(result.ok).toBe(false);
    const sent = JSON.stringify(llm.requestsFor("f1")[0]?.body);
    expect(sent).toContain("POST /api/items 500");
  });
});

describe("M12.T13 a quiet window", () => {
  it("ends with ok: true and a watch.quiet event", async () => {
    const rb = fakeRollback();
    const station = createWatchStation({
      fixer: { fromFailures: () => Promise.resolve([]) },
      rollback: rb.fn,
      windowMs: 600,
      pollMs: 150,
    });
    const result = await station.run(context(true));
    expect(result.ok).toBe(true);
    expect(rb.reasons).toEqual([]);
    expect(ctx.events.tail(10).map((e) => e.type)).toEqual(["watch.start", "watch.quiet"]);
  });
});

describe("M12.T14 cut-6", () => {
  it("with release.watch.enabled = false, does nothing and emits no watch events", async () => {
    server.status = 500;
    const rb = fakeRollback();
    const station = createWatchStation({
      fixer: { fromFailures: () => Promise.resolve([]) },
      rollback: rb.fn,
    });
    const result = await station.run(context(false));
    expect(result).toEqual({ ok: true, note: "Watch window is off (cut-6)." });
    expect(rb.reasons).toEqual([]);
    expect(ctx.events.tail(10)).toEqual([]);
  });
});
