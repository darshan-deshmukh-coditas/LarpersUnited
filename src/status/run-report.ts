/**
 * `RUN_REPORT.md` (M13, spec §6, §5, [S18 #7], [S19] "Leave a trail").
 *
 * Every line comes from the run folder, the event log or git: criteria from `SPEC.md`, cards from
 * `state.json` and `cards/`, usage from `cost.jsonl`, questions from `state.json`, rollbacks from
 * events, reviewer minor notes from `review/notes.jsonl`. M14 calls it at freeze and at the end;
 * M12's merge gate checks that the file exists.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RunStore } from "../core/run-store.js";
import type { Card, RunState } from "../core/schemas.js";
import { formatUsd } from "./render.js";
import { minutesPerStation, readSnapshot, testRun, type SnapshotOptions } from "./snapshot.js";
import { isRollback, readReviewNotes, readServices, type UsageRow } from "./trail.js";

export const RUN_REPORT_FILE = "RUN_REPORT.md";

export interface Criterion {
  id: string;
  text: string;
}

/** The `AC-n: text` criteria of a `SPEC.md` (as `renderSpecMd` writes them). */
export function readCriteria(runDir: string): Criterion[] {
  const file = path.join(runDir, "SPEC.md");
  if (!existsSync(file)) return [];
  const seen = new Set<string>();
  const criteria: Criterion[] = [];
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*(?:[-*]\s*)?(AC-\d+):\s*(.+)$/.exec(line);
    if (!match?.[1] || !match[2] || seen.has(match[1])) continue;
    seen.add(match[1]);
    criteria.push({ id: match[1], text: match[2].trim() });
  }
  return criteria;
}

export interface CriterionStatus extends Criterion {
  done: boolean;
  /** Why not done ("" when done). */
  reason: string;
  /** Cards that cover it. */
  cards: string[];
}

/** A criterion is done only when every card that covers it is committed. */
export function criteriaStatus(
  criteria: Criterion[],
  state: RunState,
  cards: Map<string, Card>,
): CriterionStatus[] {
  return criteria.map((criterion) => {
    const covering = Object.entries(state.cards).filter(([id]) =>
      cards.get(id)?.criteria.includes(criterion.id),
    );
    let reason = "";
    const parked = covering.filter(([, card]) => card.status === "parked");
    const open = covering.filter(([, card]) => card.status !== "committed" && card.status !== "parked");
    if (covering.length === 0) reason = "no card covers it";
    else if (parked.length > 0) {
      reason = parked
        .map(([id, card]) => `${id} parked: ${card.parkedReason ?? "no reason recorded"}`)
        .join("; ");
    } else if (open.length > 0) reason = open.map(([id, card]) => `${id} is ${card.status}`).join("; ");
    return { ...criterion, done: reason === "", reason, cards: covering.map(([id]) => id) };
  });
}

const cell = (text: string): string => text.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
const minutes = (ms: number): string => (ms / 60_000).toFixed(1);

function usageTable(title: string, rows: UsageRow[], wall?: Partial<Record<string, number>>): string[] {
  const header = wall
    ? "| name | calls | tokens in | tokens out | model minutes | wall minutes | 429s |"
    : "| name | calls | tokens in | tokens out | model minutes | 429s |";
  const lines = [
    `### ${title}`,
    "",
    header,
    `|${header
      .split("|")
      .slice(1, -1)
      .map(() => "---")
      .join("|")}|`,
  ];
  for (const row of rows) {
    const wallCell = wall ? ` ${(wall[row.name] ?? 0).toFixed(1)} |` : "";
    lines.push(
      `| ${cell(row.name)} | ${String(row.calls)} | ${String(row.tokensIn)} | ${String(row.tokensOut)} | ${minutes(row.ms)} |${wallCell} ${String(row.r429)} |`,
    );
  }
  if (rows.length === 0) lines.push("_no model calls_");
  return [...lines, ""];
}

/** Build the report text. */
export function renderRunReport(run: RunStore, now = new Date(), options: SnapshotOptions = {}): string {
  const { snapshot, sources } = readSnapshot(run.target, run.runId, now, options);
  const { state, events, cost, cards } = sources;
  const lines: string[] = [`# Run report · ${run.runId}`, ""];
  lines.push(`- target: ${state.target}`, `- started: ${state.startedAt}`, `- written: ${now.toISOString()}`);
  lines.push(`- station: ${state.station === "done" ? "done" : snapshot.station}`, "");

  const services = readServices(run.dir);
  if (services) {
    lines.push("## Services", "");
    lines.push(`- potato: ${services.potato ?? "unknown"}`, `- sunset: ${services.sunset ?? "unknown"}`);
    for (const note of services.notes ?? []) lines.push(`- ${note}`);
    lines.push("");
  }

  // Criteria: done only when every card that covers it is committed.
  lines.push("## Criteria", "", "| criterion | status | reason |", "|---|---|---|");
  const criteria = criteriaStatus(readCriteria(run.dir), state, cards);
  for (const criterion of criteria) {
    lines.push(
      `| ${criterion.id}: ${cell(criterion.text)} | ${criterion.done ? "done" : "not done"} | ${cell(criterion.reason)} |`,
    );
  }
  if (criteria.length === 0) lines.push("| _no SPEC.md criteria_ | | |");
  lines.push("");

  lines.push(
    "## Cards",
    "",
    "| card | title | status | model | attempts | commit |",
    "|---|---|---|---|---|---|",
  );
  for (const [id, card] of Object.entries(state.cards)) {
    const commit = events.findLast((e) => e.cardId === id && e.type === "card.committed")?.data as
      { commit?: string; sha?: string } | undefined;
    lines.push(
      `| ${id} | ${cell(cards.get(id)?.title ?? "")} | ${card.status}${card.parkedReason ? ` (${cell(card.parkedReason)})` : ""} | ${card.model ?? "—"} | ${String(card.attempts)} | ${commit?.commit ?? commit?.sha ?? "—"} |`,
    );
  }
  lines.push("");

  const runs = events.map(testRun).filter((r) => r !== undefined);
  const before = runs[0];
  const after = runs.at(-1);
  lines.push("## Tests", "");
  lines.push(
    `- before: ${before ? `${String(before.passing)} of ${String(before.total)} passing (${before.source})` : "no test run"}`,
  );
  lines.push(
    `- after: ${after ? `${String(after.passing)} of ${String(after.total)} passing (${after.source})` : "no test run"}`,
  );
  if (snapshot.detail.sealed)
    lines.push(
      `- sealed: ${String(snapshot.detail.sealed.passing)} of ${String(snapshot.detail.sealed.total)}`,
    );
  if (snapshot.detail.regression) {
    lines.push(
      `- regression: ${String(snapshot.detail.regression.passing)} of ${String(snapshot.detail.regression.total)}`,
    );
  }
  lines.push("");

  lines.push("## Usage", "");
  lines.push(...usageTable("Per model", cost.byModel));
  lines.push(...usageTable("Per station", cost.byStation, minutesPerStation(events, now)));
  lines.push(
    `**Total:** ${String(cost.total.calls)} calls · ${String(cost.total.tokensIn)} tokens in · ${String(cost.total.tokensOut)} tokens out · ${minutes(cost.total.ms)} model minutes`,
    "",
    `**Total cost:** ${formatUsd(cost.total.costUsd)}`,
    "",
  );

  lines.push("## Human questions", "");
  for (const q of state.questions) {
    lines.push(`- **${q.id}** (${q.station}, ${q.reason}): ${q.text}`);
    lines.push(`  - answer: ${q.answer ?? "_open_"}`);
  }
  if (state.questions.length === 0) lines.push("_none_");
  lines.push("");

  lines.push("## Rollbacks", "");
  const rollbacks = events.filter(isRollback);
  for (const event of rollbacks) lines.push(`- ${event.ts}: ${cell(JSON.stringify(event.data ?? null))}`);
  if (rollbacks.length === 0) lines.push("_none_");
  lines.push("");

  lines.push("## Reviewer notes", "");
  const notes = readReviewNotes(run.dir);
  for (const note of notes) {
    const where = note.file ? ` (${note.file}${note.line === undefined ? "" : `:${String(note.line)}`})` : "";
    lines.push(
      `- ${note.cardId ? `${note.cardId} ` : ""}${note.reviewer ? `[${note.reviewer}] ` : ""}${cell(note.message)}${where}`,
    );
  }
  if (notes.length === 0) lines.push("_none_");
  lines.push("");
  return lines.join("\n");
}

/** Write `<run>/RUN_REPORT.md`. */
export function writeRunReport(
  run: RunStore,
  now = new Date(),
  options: SnapshotOptions = {},
): Promise<void> {
  run.writeText(RUN_REPORT_FILE, renderRunReport(run, now, options));
  return Promise.resolve();
}
