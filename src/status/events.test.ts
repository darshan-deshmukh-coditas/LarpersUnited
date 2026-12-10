// M01.T07, M01.T10: the SQLite (WAL) event log, read-only readers, and masking before writes.
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, setConfig } from "../core/config.js";
import { EventLog, openReadOnly } from "./events.js";

let dir: string;
let n = 0;
const dbPath = () => path.join(dir, `events-${String(++n)}.db`);

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "factory-events-"));
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

afterEach(() => {
  setConfig(undefined);
});

describe("lastFor (M03 stall detector)", () => {
  it("returns the newest event of one card, or undefined", () => {
    const log = EventLog.open(dbPath());
    try {
      log.append({ runId: "r1", station: "build", cardId: "C01", type: "card.start", data: null });
      log.append({ runId: "r1", station: "build", cardId: "C02", type: "card.start", data: null });
      log.append({ runId: "r1", station: "build", cardId: "C01", type: "card.attempt", data: null });
      expect(log.lastFor("C01")?.type).toBe("card.attempt");
      expect(log.lastFor("C02")?.type).toBe("card.start");
      expect(log.lastFor("C03")).toBeUndefined();
    } finally {
      log.close();
    }
  });
});

describe("M01.T07 append, tail and a read-only reader (WAL)", () => {
  it("returns the last events in order, and a second connection sees them while the writer is open", () => {
    const file = dbPath();
    const log = EventLog.open(file);
    try {
      for (let i = 1; i <= 7; i++) {
        log.append({ runId: "r1", station: "build", cardId: "C01", type: "step", data: { i } });
      }

      expect(log.tail(5).map((e) => (e.data as { i: number }).i)).toEqual([3, 4, 5, 6, 7]);

      const reader = openReadOnly(file);
      try {
        expect(reader.journalMode()).toBe("wal");
        const seen = reader.tail(5);
        expect(seen.map((e) => (e.data as { i: number }).i)).toEqual([3, 4, 5, 6, 7]);
        expect(seen[0]).toMatchObject({ runId: "r1", station: "build", cardId: "C01", type: "step" });

        log.append({ runId: "r1", station: "test", type: "late", data: null });
        expect(reader.tail(1)[0]?.type).toBe("late");
        expect(() => {
          reader.raw.prepare("DELETE FROM events").run();
        }).toThrow(/readonly/i);
      } finally {
        reader.close();
      }
    } finally {
      log.close();
    }
  });

  it("filters with since(ts) and counts with countBy", () => {
    const log = EventLog.open(dbPath());
    try {
      log.append({ runId: "r", station: "plan", type: "a", data: 1, ts: "2026-12-10T10:00:00.000Z" });
      log.append({ runId: "r", station: "plan", type: "b", data: 2, ts: "2026-12-10T10:01:00.000Z" });
      log.append({ runId: "r", station: "build", type: "b", data: 3, ts: "2026-12-10T10:02:00.000Z" });

      expect(log.since("2026-12-10T10:00:00.000Z").map((e) => e.data)).toEqual([2, 3]);
      expect(log.countBy("type")).toEqual({ a: 1, b: 2 });
      expect(log.countBy("station")).toEqual({ plan: 2, build: 1 });
    } finally {
      log.close();
    }
  });

  it("rejects an event that doesn't match the schema", () => {
    const log = EventLog.open(dbPath());
    try {
      expect(() => log.append({ runId: "r", station: "nowhere" as never, type: "x", data: null })).toThrow();
    } finally {
      log.close();
    }
  });
});

describe("M01.T10 secrets never reach events.db", () => {
  it("masks .env values and token shapes in data before writing", () => {
    setConfig(loadConfig({ envFile: "missing.env", env: { OPENROUTER_API_KEY: "sk-or-super-secret" } }));
    const file = dbPath();
    const log = EventLog.open(file);
    try {
      const event = log.append({
        runId: "r",
        station: "understand",
        type: "model.call",
        data: {
          header: "Bearer tok-abc.123",
          note: "key sk-or-super-secret",
          nested: ["sk-or-super-secret"],
          "sk-or-super-secret": true,
        },
      });
      expect(JSON.stringify(event.data)).not.toContain("sk-or-super-secret");
      expect(JSON.stringify(log.tail(1)[0]?.data)).not.toContain("tok-abc");
    } finally {
      log.close();
    }

    for (const suffix of ["", "-wal"]) {
      if (!existsSync(file + suffix)) continue;
      const bytes = readFileSync(file + suffix).toString("latin1");
      expect(bytes).not.toContain("sk-or-super-secret");
      expect(bytes).not.toContain("tok-abc.123");
    }
  });
});
