/**
 * The event log: `events.db` in each run folder, SQLite in WAL mode (M01, spec §6).
 *
 * Stations append through `EventLog`. The status reporter and the dashboard only read, through
 * `openReadOnly`, which WAL lets them do while the orchestrator writes.
 */
import Database from "better-sqlite3";
import { mask } from "../context/truncate.js";
import { FactoryEventSchema, type FactoryEvent } from "../core/schemas.js";
import { mirrorEvent } from "../telemetry/index.js";

interface Row {
  id: number;
  ts: string;
  run_id: string;
  station: string;
  card_id: string | null;
  type: string;
  data: string;
}

const COLUMNS = { type: "type", station: "station", cardId: "card_id" } as const;
export type CountColumn = keyof typeof COLUMNS;

/** An event to append; `ts` defaults to now. */
export type NewEvent = Omit<FactoryEvent, "ts"> & { ts?: string };

/** Read-only queries, shared by the writer and read-only connections. */
export class EventReader {
  constructor(readonly raw: Database.Database) {}

  /** The last `n` events, oldest first. */
  tail(n: number): FactoryEvent[] {
    const rows = this.raw.prepare<[number], Row>("SELECT * FROM events ORDER BY id DESC LIMIT ?").all(n);
    return rows.reverse().map(toEvent);
  }

  /** The newest event for a card, or undefined when it has none (the stall detector, M03). */
  lastFor(cardId: string): FactoryEvent | undefined {
    const row = this.raw
      .prepare<[string], Row>("SELECT * FROM events WHERE card_id = ? ORDER BY id DESC LIMIT 1")
      .get(cardId);
    return row === undefined ? undefined : toEvent(row);
  }

  /** Events strictly after `ts`, oldest first. */
  since(ts: string): FactoryEvent[] {
    const rows = this.raw
      .prepare<[string], Row>("SELECT * FROM events WHERE ts > ? ORDER BY ts, id")
      .all(new Date(ts).toISOString());
    return rows.map(toEvent);
  }

  /** How many events have each value of a column (`type` by default). Null card ids are skipped. */
  countBy(column: CountColumn = "type"): Record<string, number> {
    const name = COLUMNS[column];
    const rows = this.raw
      .prepare<[], { key: string; n: number }>(
        `SELECT ${name} AS key, COUNT(*) AS n FROM events WHERE ${name} IS NOT NULL GROUP BY ${name} ORDER BY MIN(id)`,
      )
      .all();
    return Object.fromEntries(rows.map((row) => [row.key, row.n]));
  }

  /** The SQLite journal mode, `wal` for any log this module made. */
  journalMode(): string {
    return String(this.raw.pragma("journal_mode", { simple: true }));
  }

  close(): void {
    this.raw.close();
  }
}

/** The writer. One per run, held by the orchestrator. */
export class EventLog extends EventReader {
  private readonly insert: Database.Statement<[string, string, string, string | null, string, string]>;

  private constructor(raw: Database.Database) {
    super(raw);
    this.insert = raw.prepare(
      "INSERT INTO events (ts, run_id, station, card_id, type, data) VALUES (?, ?, ?, ?, ?, ?)",
    );
  }

  /** Open (or create) `events.db` in WAL mode, with the table and index. */
  static open(file: string): EventLog {
    const raw = new Database(file);
    raw.pragma("journal_mode = WAL");
    raw.pragma("synchronous = NORMAL");
    raw.pragma("busy_timeout = 5000");
    raw.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY,
        ts TEXT NOT NULL,
        run_id TEXT NOT NULL,
        station TEXT NOT NULL,
        card_id TEXT,
        type TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_run_ts ON events (run_id, ts);
    `);
    return new EventLog(raw);
  }

  /** Validate, mask every string in `data`, and append. Returns the event as stored. */
  append(event: NewEvent): FactoryEvent {
    const valid = FactoryEventSchema.parse({ ...event, ts: new Date(event.ts ?? Date.now()).toISOString() });
    const data = maskDeep(valid.data ?? null);
    this.insert.run(
      valid.ts,
      valid.runId,
      valid.station,
      valid.cardId ?? null,
      mask(valid.type),
      JSON.stringify(data),
    );
    mirrorEvent(this.raw.name, { ...valid, data }); // telemetry hook: every event into logs/verbose.jsonl
    return { ...valid, data };
  }
}

/** Open an existing `events.db` for reading only. */
export function openReadOnly(file: string): EventReader {
  const raw = new Database(file, { readonly: true, fileMustExist: true });
  raw.pragma("busy_timeout = 5000");
  return new EventReader(raw);
}

function toEvent(row: Row): FactoryEvent {
  return FactoryEventSchema.parse({
    ts: row.ts,
    runId: row.run_id,
    station: row.station,
    ...(row.card_id === null ? {} : { cardId: row.card_id }),
    type: row.type,
    data: JSON.parse(row.data) as unknown,
  });
}

/** Mask every string (keys included) inside a JSON-like value, keeping the JSON valid. */
function maskDeep(value: unknown): unknown {
  if (typeof value === "string") return mask(value);
  if (Array.isArray(value)) return value.map(maskDeep);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [mask(key), maskDeep(inner)]));
  }
  return value;
}
