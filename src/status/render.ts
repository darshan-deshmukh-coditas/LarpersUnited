/**
 * The status block (M13, spec §6, [S20]): six labelled lines in the same shape for every team.
 *
 * The labels and their alignment live in `templates/status.md`, the one file to change if the
 * format changes on the day. `renderStatus` only fills `{{placeholders}}`; extra detail goes below
 * the template's `---` line, never inside the six lines.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import type { StatusSnapshot } from "./snapshot.js";

export const DEFAULT_TEMPLATE_FILE = path.join(FACTORY_ROOT, "templates", "status.md");

export interface RenderOptions {
  /** Default: `<factory>/templates/status.md`. */
  templateFile?: string;
  /** Leave out the section below `---`. Default false. */
  noDetail?: boolean;
}

const pair = (p: { passing: number; total: number }): string =>
  `${String(p.passing)} of ${String(p.total)} passing`;

export const formatUsd = (usd: number): string => `$${usd.toFixed(2)}`;

/** The value for each placeholder of the six lines. Every number comes from the snapshot. */
export function statusValues(s: StatusSnapshot): Record<string, string> {
  return {
    team: s.team,
    time: s.time,
    task:
      s.task.total === 0
        ? "0 of 0 · no cards yet"
        : `${String(s.task.index)} of ${String(s.task.total)} · ${s.task.title}`,
    station: s.station,
    tests: s.tests.source === "none" ? "no test run yet" : pair(s.tests),
    commits: `${String(s.commits)} so far`,
    cost: `${formatUsd(s.costUsd)} so far`,
    stuckOn: s.stuckOn,
  };
}

/** The lines below `---`: sealed vs regression, calls and tokens per model, minutes per station. */
export function detailLines(s: StatusSnapshot): string[] {
  const lines: string[] = [];
  if (s.detail.sealed) lines.push(`sealed:      ${pair(s.detail.sealed)}`);
  if (s.detail.regression) lines.push(`regression:  ${pair(s.detail.regression)}`);
  for (const m of s.detail.perModel) {
    const budget = m.budgetLeft === undefined ? "" : ` · ${String(m.budgetLeft)} left today`;
    lines.push(
      `model ${m.model}: ${String(m.calls)} calls · ${String(m.tokens)} tokens · ${String(m.r429)} × 429${budget}`,
    );
  }
  const minutes = Object.entries(s.detail.minutesPerStation).filter(([, value]) => value > 0);
  if (minutes.length > 0) {
    lines.push(`minutes: ${minutes.map(([station, value]) => `${station} ${value.toFixed(1)}`).join(" · ")}`);
  }
  return lines;
}

/** Fill the template. Unknown placeholders are left as they are, so a typo shows. */
export function renderStatus(snapshot: StatusSnapshot, options: RenderOptions = {}): string {
  const template = readFileSync(options.templateFile ?? DEFAULT_TEMPLATE_FILE, "utf8").replace(/\r\n/g, "\n");
  const [head = "", ...rest] = template.split(/^---\s*$/m);
  const values = statusValues(snapshot);
  const fill = (text: string, extra: Record<string, string> = {}): string =>
    text.replace(/\{\{(\w+)\}\}/g, (match, key: string) => extra[key] ?? values[key] ?? match);

  const block = fill(head).trimEnd();
  const detail = detailLines(snapshot);
  if (options.noDetail || rest.length === 0 || detail.length === 0) return `${block}\n`;
  const below = fill(rest.join("---"), { detail: detail.join("\n") }).trim();
  return `${block}\n---\n${below}\n`;
}
