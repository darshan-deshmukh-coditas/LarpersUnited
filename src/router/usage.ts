/**
 * The usage log (M02, spec §4 rule 5, §0 criterion 7): tokens and minutes for every call.
 *
 * Each attempt appends one masked line to `<run>/cost.jsonl` and emits a `model.call` event.
 * `model.429` and `model.fallback` events come through `event`. M13 reads `totals`.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RunStore } from "../core/run-store.js";
import type { StationName } from "../core/schemas.js";
import type { EventLog } from "../status/events.js";

export type CallStatus = "ok" | "rate" | "server" | "timeout" | "bad-request" | "schema";

/** One line of `cost.jsonl`. `cost` is always 0: the factory uses free models only. */
export interface UsageRecord {
  ts: string;
  station: StationName;
  cardId?: string | undefined;
  model: string;
  provider: string;
  tokensIn: number;
  tokensOut: number;
  ms: number;
  status: CallStatus;
  cost: 0;
}

export interface RouterEvent {
  type: string;
  station: StationName;
  cardId?: string | undefined;
  data?: unknown;
}

/** What the router needs from its log. */
export interface RouterLog {
  call(record: UsageRecord): void;
  event(event: RouterEvent): void;
  /** Keep a model's raw reply that failed validation (for the trail). Optional. */
  raw?(name: string, text: string): void;
}

export interface UsageTotals {
  calls: number;
  tokensIn: number;
  tokensOut: number;
  ms: number;
}

export interface UsageSummary {
  total: UsageTotals;
  byModel: Record<string, UsageTotals>;
  byStation: Record<string, UsageTotals>;
}

export const COST_FILE = "cost.jsonl";

/** The log for one run: `cost.jsonl` in the run folder, events in `events.db`. */
export class UsageLog implements RouterLog {
  constructor(
    private readonly store: RunStore,
    private readonly events: Pick<EventLog, "append">,
  ) {}

  call(record: UsageRecord): void {
    this.store.writeText(COST_FILE, `${JSON.stringify(record)}\n`, { append: true });
    this.events.append({
      runId: this.store.runId,
      station: record.station,
      ...(record.cardId === undefined ? {} : { cardId: record.cardId }),
      type: "model.call",
      data: {
        model: record.model,
        provider: record.provider,
        tokensIn: record.tokensIn,
        tokensOut: record.tokensOut,
        ms: record.ms,
        status: record.status,
      },
    });
  }

  event(event: RouterEvent): void {
    this.events.append({
      runId: this.store.runId,
      station: event.station,
      ...(event.cardId === undefined ? {} : { cardId: event.cardId }),
      type: event.type,
      data: event.data ?? null,
    });
  }

  raw(name: string, text: string): void {
    this.store.writeLog(`bad-output/${name.replace(/[^A-Za-z0-9._-]+/g, "_")}.txt`, text);
  }

  /** Totals for this run, overall and by model and by station. */
  totals(): UsageSummary {
    return totalsOf(path.join(this.store.dir, COST_FILE));
  }
}

/** Sum a `cost.jsonl` file. A missing file is an empty summary; unreadable lines are skipped. */
export function totalsOf(file: string): UsageSummary {
  const summary: UsageSummary = { total: zero(), byModel: {}, byStation: {} };
  if (!existsSync(file)) return summary;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    let record: UsageRecord;
    try {
      record = JSON.parse(line) as UsageRecord;
    } catch {
      continue;
    }
    for (const bucket of [
      summary.total,
      (summary.byModel[record.model] ??= zero()),
      (summary.byStation[record.station] ??= zero()),
    ]) {
      bucket.calls += 1;
      bucket.tokensIn += record.tokensIn;
      bucket.tokensOut += record.tokensOut;
      bucket.ms += record.ms;
    }
  }
  return summary;
}

function zero(): UsageTotals {
  return { calls: 0, tokensIn: 0, tokensOut: 0, ms: 0 };
}
