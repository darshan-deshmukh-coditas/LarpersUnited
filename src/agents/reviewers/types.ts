/**
 * Reviewer verdicts and findings (M11.01, spec §2 stations 5 and 7).
 *
 * `VerdictSchema` is what every reviewer model must return through `router.call({ schema })`.
 * `approved` is recomputed by `reviewCard` after the evidence filter, so a model cannot approve
 * its way past a blocker or block with an unbacked finding.
 */
import { z } from "zod";

export const REVIEWER_NAMES = ["standards", "security", "tests", "ui", "acceptance"] as const;
export const ReviewerNameSchema = z.enum(REVIEWER_NAMES);
export type ReviewerName = z.infer<typeof ReviewerNameSchema>;

/** The reviewers that run on one card at station 5 (acceptance runs once, at station 7). */
export const CARD_REVIEWERS = [
  "standards",
  "security",
  "tests",
  "ui",
] as const satisfies readonly ReviewerName[];
export type CardReviewerName = (typeof CARD_REVIEWERS)[number];

export const SeveritySchema = z.enum(["blocker", "major", "minor"]);
export type Severity = z.infer<typeof SeveritySchema>;

export const FindingSchema = z.object({
  reviewer: ReviewerNameSchema,
  ruleId: z.string().min(1).optional(),
  severity: SeveritySchema,
  file: z.string().min(1).optional(),
  line: z.number().int().positive().optional(),
  screenshot: z.string().min(1).optional(),
  page: z.string().min(1).optional(),
  message: z.string().min(1),
});
export type Finding = z.infer<typeof FindingSchema>;

export const VerdictSchema = z.object({
  approved: z.boolean(),
  findings: z.array(FindingSchema),
});
export type Verdict = z.infer<typeof VerdictSchema>;

/** Severities that block a card and become fix cards. Minors go to the run report notes. */
export const BLOCKING: ReadonlySet<Severity> = new Set(["blocker", "major"]);

/**
 * In the TEST-ONLY Claude mode (`FACTORY_TEST_CLAUDE=1`, a happy-path rehearsal) only blockers
 * block: the rule packs assume Codisoc conventions the sample app does not follow.
 */
export const isBlocking = (finding: Finding): boolean =>
  process.env["FACTORY_TEST_CLAUDE"] === "1"
    ? finding.severity === "blocker"
    : BLOCKING.has(finding.severity);

/** `approved` is false only when a blocker or major is left. */
export function verdictOf(findings: readonly Finding[]): Verdict {
  return { approved: !findings.some(isBlocking), findings: [...findings] };
}
