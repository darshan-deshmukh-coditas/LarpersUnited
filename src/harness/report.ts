/**
 * The harness report: one JSON file per run, plus the baseline of problems already on the base
 * branch (M04.03, spec §0 "Broke nothing", §7b).
 *
 * A finding's key is `section|page|selector|rule`. It does not include the message, the width or
 * the run, so the same problem on the same page has the same key in every run.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { mask } from "../context/truncate.js";

const isoTime = z.iso.datetime({ offset: true });

export const FindingStatusSchema = z.enum(["new", "existing"]);
export type FindingStatus = z.infer<typeof FindingStatusSchema>;

export const FindingSchema = z.object({
  key: z.string().min(1),
  section: z.string().min(1),
  page: z.string(),
  width: z.number().int().positive().optional(),
  selector: z.string().optional(),
  rule: z.string().min(1),
  message: z.string(),
  evidence: z.object({ screenshot: z.string().optional(), log: z.string().optional() }).default({}),
  status: FindingStatusSchema,
});
export type Finding = z.infer<typeof FindingSchema>;

/** One report section: a built-in check, a registered check, `perf` or `journeys`. */
export const SectionSchema = z.object({
  ok: z.boolean(),
  findings: z.array(FindingSchema),
  /** What the check measured, such as the screenshot list or the p95 per route. */
  data: z.unknown().optional(),
});
export type Section = z.infer<typeof SectionSchema>;

export const HarnessReportSchema = z.object({
  ok: z.boolean(),
  mode: z.enum(["normal", "baseline"]),
  baseUrl: z.string(),
  apiUrl: z.string().optional(),
  widths: z.array(z.number().int().positive()),
  pages: z.array(z.string()),
  routes: z.array(z.string()),
  startedAt: isoTime,
  endedAt: isoTime,
  sections: z.record(z.string(), SectionSchema),
});
export type HarnessReport = z.infer<typeof HarnessReportSchema>;

/** `<run>/harness/baseline.json`: the findings recorded on the base commit. */
export const BaselineFileSchema = z.object({
  recordedAt: isoTime,
  baseUrl: z.string(),
  keys: z.array(z.string()),
  findings: z.array(FindingSchema),
});
export type BaselineFile = z.infer<typeof BaselineFileSchema>;

export interface FindingKeyParts {
  section: string;
  page: string;
  selector?: string | undefined;
  rule: string;
}

export function findingKey(parts: FindingKeyParts): string {
  return [parts.section, parts.page, (parts.selector ?? "").trim(), parts.rule].join("|");
}

/** Mark each finding `existing` when its key is in the baseline, `new` otherwise. */
export function markFindings(findings: readonly Finding[], baselineKeys: ReadonlySet<string>): Finding[] {
  return findings.map((finding) => ({
    ...finding,
    status: baselineKeys.has(finding.key) ? "existing" : "new",
  }));
}

/** A section passes when it has no `new` finding. */
export function buildSection(findings: readonly Finding[], data?: unknown): Section {
  const section: Section = { ok: findings.every((f) => f.status !== "new"), findings: [...findings] };
  if (data !== undefined) section.data = data;
  return section;
}

export function harnessDir(runDir: string): string {
  return path.join(runDir, "harness");
}

/** Mask, then write atomically. Returns the file path. */
function writeMasked(file: string, value: unknown): string {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${String(process.pid)}.tmp`;
  writeFileSync(temp, `${mask(JSON.stringify(value, null, 2))}\n`);
  renameSync(temp, file);
  return file;
}

/** Validate and write `<run>/harness/report.json`. */
export function writeReport(runDir: string, report: HarnessReport): string {
  return writeMasked(path.join(harnessDir(runDir), "report.json"), HarnessReportSchema.parse(report));
}

/** Write `<run>/harness/baseline.json` from the findings of a baseline run. */
export function writeBaseline(runDir: string, baseUrl: string, findings: readonly Finding[]): string {
  const baseline: BaselineFile = {
    recordedAt: new Date().toISOString(),
    baseUrl,
    keys: [...new Set(findings.map((f) => f.key))],
    findings: [...findings],
  };
  return writeMasked(path.join(harnessDir(runDir), "baseline.json"), BaselineFileSchema.parse(baseline));
}

export function readBaseline(file: string): BaselineFile {
  return BaselineFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
