/**
 * The evidence filter (M11.02, spec §2 station 5): a finding must cite where it is, or it is dropped.
 *
 * - code reviewers cite `file` + `line`; the file must be in the diff and the line within
 *   `LINE_SLACK` lines of a changed line (free models hallucinate line numbers, PLAN "Risks");
 * - the UI reviewer cites `screenshot` + `page`; the screenshot must be one the harness took.
 *
 * Every dropped finding is logged as `review.finding_dropped`, so the run report can show it.
 */
import type { NewEvent } from "../../status/events.js";
import type { Diff } from "../../orchestrator/git.js";
import type { Finding } from "./types.js";

export const LINE_SLACK = 3;

export type DropReason =
  "no-file-line" | "no-screenshot-page" | "file-not-in-diff" | "line-off-hunk" | "unknown-screenshot";

export interface EvidenceContext {
  diff: Pick<Diff, "files">;
  /** Screenshot names the harness produced (`<run>/harness/shots/...`); empty when there are none. */
  screenshots?: readonly string[];
}

export interface EventSink {
  append(event: NewEvent): void;
}

export interface FilterOptions {
  events?: EventSink;
  runId?: string;
  cardId?: string;
}

export interface Dropped {
  finding: Finding;
  reason: DropReason;
}

export interface FilterResult {
  kept: Finding[];
  dropped: Dropped[];
}

const norm = (file: string): string => file.replace(/\\/g, "/").replace(/^\.\//, "");

/** Why a finding has no valid evidence, or null when it does. */
export function dropReason(finding: Finding, context: EvidenceContext): DropReason | null {
  if (finding.reviewer === "ui") {
    if (finding.screenshot === undefined || finding.page === undefined) return "no-screenshot-page";
    const shots = new Set((context.screenshots ?? []).map(norm));
    return shots.has(norm(finding.screenshot)) ? null : "unknown-screenshot";
  }
  if (finding.file === undefined || finding.line === undefined) return "no-file-line";
  const changed = context.diff.files.find(
    (file) => file.status !== "D" && norm(file.path) === norm(finding.file ?? ""),
  );
  if (!changed) return "file-not-in-diff";
  const line = finding.line;
  return changed.added.some((added) => Math.abs(added.line - line) <= LINE_SLACK) ? null : "line-off-hunk";
}

export function filterFindings(
  findings: readonly Finding[],
  context: EvidenceContext,
  options: FilterOptions = {},
): FilterResult {
  const kept: Finding[] = [];
  const dropped: Dropped[] = [];
  for (const finding of findings) {
    const reason = dropReason(finding, context);
    if (reason === null) {
      kept.push(finding);
      continue;
    }
    dropped.push({ finding, reason });
    options.events?.append({
      runId: options.runId ?? "unknown",
      station: "review",
      ...(options.cardId === undefined ? {} : { cardId: options.cardId }),
      type: "review.finding_dropped",
      data: { reason, reviewer: finding.reviewer, severity: finding.severity, finding },
    });
  }
  return { kept, dropped };
}
