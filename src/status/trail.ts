/**
 * Readers for the run trail (M13): `cost.jsonl`, `cards/*.json`, `events.db`, reviewer notes,
 * `logs/services.json` and git. Read only; nothing here writes to the run folder, and nothing
 * imports router code, so no number can come from a model (spec §6 "honest numbers").
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { CardSchema, STATION_NAMES, type Card, type FactoryEvent, type StationName } from "../core/schemas.js";
import { openReadOnly } from "./events.js";

/** One line of `cost.jsonl` (M02's `UsageRecord`, read loosely). */
interface CostLine {
  station?: string;
  model?: string;
  provider?: string;
  tokensIn?: number;
  tokensOut?: number;
  ms?: number;
  status?: string;
  cost?: number;
}

export interface UsageRow {
  name: string;
  provider?: string;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  ms: number;
  /** Calls that ended in a 429 (`status: "rate"`). */
  r429: number;
  costUsd: number;
}

export interface CostSummary {
  total: UsageRow;
  byModel: UsageRow[];
  byStation: UsageRow[];
}

const row = (name: string): UsageRow => ({
  name,
  calls: 0,
  tokensIn: 0,
  tokensOut: 0,
  ms: 0,
  r429: 0,
  costUsd: 0,
});

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** Sum `<run>/cost.jsonl`. A missing file is an empty summary; unreadable lines are skipped. */
export function readCost(runDir: string): CostSummary {
  const total = row("total");
  const models = new Map<string, UsageRow>();
  const stations = new Map<string, UsageRow>();
  const file = path.join(runDir, "cost.jsonl");
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (line.trim() === "") continue;
      let record: CostLine;
      try {
        record = JSON.parse(line) as CostLine;
      } catch {
        continue;
      }
      const model = record.model ?? "unknown";
      const station = toStationWord(record.station ?? "build");
      if (!models.has(model)) {
        models.set(model, { ...row(model), ...(record.provider ? { provider: record.provider } : {}) });
      }
      if (!stations.has(station)) stations.set(station, row(station));
      for (const bucket of [total, models.get(model), stations.get(station)]) {
        if (!bucket) continue;
        bucket.calls += 1;
        bucket.tokensIn += num(record.tokensIn);
        bucket.tokensOut += num(record.tokensOut);
        bucket.ms += num(record.ms);
        bucket.costUsd += num(record.cost);
        if (record.status === "rate") bucket.r429 += 1;
      }
    }
  }
  return { total, byModel: [...models.values()], byStation: [...stations.values()] };
}

/** Every card in `<run>/cards/`, by id. Unreadable cards are skipped. */
export function readCards(runDir: string): Map<string, Card> {
  const cards = new Map<string, Card>();
  const dir = path.join(runDir, "cards");
  if (!existsSync(dir)) return cards;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    try {
      const card = CardSchema.parse(JSON.parse(readFileSync(path.join(dir, name), "utf8")));
      cards.set(card.id, card);
    } catch {
      continue;
    }
  }
  return cards;
}

/** Every event of the run, oldest first, through a read-only connection. Empty with no `events.db`. */
export function readEvents(runDir: string): FactoryEvent[] {
  const file = path.join(runDir, "events.db");
  if (!existsSync(file)) return [];
  const reader = openReadOnly(file);
  try {
    return reader.since("1970-01-01T00:00:00.000Z");
  } finally {
    reader.close();
  }
}

/**
 * Internal station names mapped to the eight [S4] words. Anything already a word passes through;
 * an unknown name falls back to `build`, where most of the run's work happens.
 */
const ALIASES: Record<string, StationName> = {
  preflight: "understand",
  intake: "understand",
  spec: "specify",
  council: "specify",
  planner: "plan",
  "plan-check": "plan",
  card: "build",
  queue: "build",
  coder: "build",
  fix: "build",
  sealed: "test",
  integration: "test",
  harness: "test",
  reviewer: "review",
  reviewers: "review",
  acceptance: "review",
  merge: "deploy",
  "merge-gate": "deploy",
  ship: "deploy",
  release: "deploy",
  smoke: "deploy",
  promote: "deploy",
  rollback: "deploy",
  report: "watch",
  done: "watch",
};

export function toStationWord(name: string): StationName {
  if ((STATION_NAMES as readonly string[]).includes(name)) return name as StationName;
  return ALIASES[name] ?? "build";
}

/** `git rev-list --count <base>..<branch>` in the target. 0 when git or the branch is missing. */
export function countCommits(target: string, runId: string, base?: string): number {
  const git = (args: string[]): string =>
    execFileSync("git", args, { cwd: target, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const branch = `factory/${runId}`;
    let head = "HEAD";
    try {
      git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
      head = branch;
    } catch {
      // No run branch yet: count from HEAD, which is 0 commits when there is no base.
    }
    // The run branch starts at the target's HEAD (M03 `ensureRunBranch`), so HEAD is the base.
    const from = base ?? "HEAD";
    return Number.parseInt(git(["rev-list", "--count", `${from}..${head}`]), 10) || 0;
  } catch {
    return 0;
  }
}

/**
 * Reviewer minor notes, one JSON object per line.
 * STUB(M11): the path mirrors `NOTES_FILE` in m11-reviewers `src/agents/reviewers/fix-cards.ts`;
 * import it from there when m11-reviewers merges.
 */
export const REVIEW_NOTES_FILE = "review/notes.jsonl";

export interface ReviewNote {
  cardId?: string;
  reviewer?: string;
  severity?: string;
  message: string;
  file?: string;
  line?: number;
}

export function readReviewNotes(runDir: string): ReviewNote[] {
  const file = path.join(runDir, ...REVIEW_NOTES_FILE.split("/"));
  if (!existsSync(file)) return [];
  const notes: ReviewNote[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const note = JSON.parse(line) as Partial<ReviewNote>;
      if (typeof note.message === "string") notes.push(note as ReviewNote);
    } catch {
      continue;
    }
  }
  return notes;
}

/**
 * `<run>/logs/services.json`, written by preflight.
 * STUB(M14): the shape is M01's `Services` (`resolveServices`); preflight writes it in M14.
 */
export interface ServicesFile {
  potato?: string;
  sunset?: string;
  notes?: string[];
}

export function readServices(runDir: string): ServicesFile | undefined {
  const file = path.join(runDir, "logs", "services.json");
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ServicesFile;
  } catch {
    return undefined;
  }
}

/**
 * Rollback events.
 * STUB(M12): m12 has no rollback event type yet; these are the names its PLAN implies
 * (`rollback(ctx, reason) -> { restoredTag }`). Replace with M12's constants when it merges.
 */
export const ROLLBACK_EVENT_TYPES = ["release.rollback", "rollback", "deploy.rollback"] as const;

export function isRollback(event: FactoryEvent): boolean {
  return (ROLLBACK_EVENT_TYPES as readonly string[]).includes(event.type);
}
