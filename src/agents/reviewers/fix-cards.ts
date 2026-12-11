/**
 * Findings become fix cards (M11.07, spec §2 station 5, PLAN "Risks"): blockers and majors go to
 * `fixer.fromFailures` and come back as `kind: "fix"` cards; minors never reach the fix queue and
 * are appended to `<run>/review/notes.jsonl` for the run report (M13).
 *
 * The fixer only sees what a failing test would show it (name, message, file:line). A UI finding
 * cites a screenshot and a page instead of file:line, so those go into the message.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { mask } from "../../context/truncate.js";
import type { RunStore } from "../../core/run-store.js";
import type { Card } from "../../core/schemas.js";
import type { Failure, Fixer } from "../fixer.js";
import type { SpecDoc } from "../spec-doc.js";
import { isBlocking, type Finding } from "./types.js";

/** Where minors go, relative to the run folder. */
export const NOTES_FILE = "review/notes.jsonl";

export interface FixCardOptions {
  fixer: Pick<Fixer, "fromFailures">;
  spec: SpecDoc;
  /** The run the notes are written to. Without `store` or `runDir`, minors are dropped. */
  store?: Pick<RunStore, "writeText">;
  /** Run folder, for callers with no `RunStore`; ignored when `store` is given. */
  runDir?: string;
  /** The reviewed card, recorded on each note. */
  cardId?: string;
  /** Criteria of the reviewed card, attached to each failure so the fix card keeps them. */
  criteria?: readonly string[];
}

/** `review:<reviewer>:<ruleId or "finding">`, the name the fixer cites in the fix card title. */
export const failureName = (finding: Finding): string =>
  `review:${finding.reviewer}:${finding.ruleId ?? "finding"}`;

/** One blocking finding as the fixer sees it. */
export function findingToFailure(finding: Finding, criteria?: readonly string[]): Failure {
  const ui = [
    ...(finding.screenshot === undefined ? [] : [`screenshot: ${finding.screenshot}`]),
    ...(finding.page === undefined ? [] : [`page: ${finding.page}`]),
  ];
  const message = ui.length === 0 ? finding.message : `${finding.message}\n${ui.join(", ")}`;
  return {
    testName: failureName(finding),
    message: `[${finding.severity}] ${message}`,
    ...(finding.file === undefined ? {} : { file: finding.file }),
    ...(finding.line === undefined ? {} : { line: finding.line }),
    ...(criteria === undefined || criteria.length === 0 ? {} : { criteria: [...criteria] }),
  };
}

function writeNotes(notes: readonly Finding[], options: FixCardOptions): void {
  if (notes.length === 0) return;
  const text = notes
    .map((finding) =>
      JSON.stringify({ ...(options.cardId === undefined ? {} : { cardId: options.cardId }), ...finding }),
    )
    .map((line) => `${line}\n`)
    .join("");
  if (options.store) {
    options.store.writeText(NOTES_FILE, text, { append: true });
    return;
  }
  if (options.runDir === undefined) return;
  const file = path.join(options.runDir, ...NOTES_FILE.split("/"));
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, mask(text));
}

/**
 * Split findings by severity: blockers and majors become fix cards through the fixer (no call when
 * there are none), minors are appended to `<run>/review/notes.jsonl`.
 */
export async function findingsToFixCards(
  findings: readonly Finding[],
  options: FixCardOptions,
): Promise<Card[]> {
  const blocking = findings.filter(isBlocking);
  const notes = findings.filter((finding) => !isBlocking(finding));
  writeNotes(notes, options);
  if (blocking.length === 0) return [];
  return options.fixer.fromFailures(
    blocking.map((finding) => findingToFailure(finding, options.criteria)),
    options.spec,
  );
}
