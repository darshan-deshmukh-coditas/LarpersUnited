/**
 * `reviewCard` and the build-loop hook (M11.06, spec §2 station 5, S11).
 *
 * The reviewers that apply to the card run in parallel, each on a family other than the coder's.
 * Their findings go through the evidence filter, are merged, and `approved` is recomputed: false
 * only when a blocker or major is left. One envelope per reviewer is written to
 * `<run>/review/<cardId>.<reviewer>.json`. As M03's `hooks.review`, a rejection hands the findings
 * to the ladder as the failure note, so the card goes back, never forward.
 *
 * A reviewer that cannot run (no model outside the coder's family after waiting, or output that
 * stays invalid) throws: the card is not the coder's to fix, so it must not cost an attempt.
 */
import type { PotatoMode, SunsetMode } from "../../core/services.js";
import { EnvelopeSchema, type Card, type Envelope } from "../../core/schemas.js";
import type { RunStore } from "../../core/run-store.js";
import type { Diff } from "../../orchestrator/git.js";
import { setHook, type ReviewContext, type ReviewResult } from "../../orchestrator/hooks.js";
import type { Router } from "../../router/router.js";
import type { Pack, RuleCard } from "../../rules/types.js";
import { filterFindings, type Dropped, type EventSink } from "./evidence.js";
import { runReviewer, type ReviewerPrompt, type ReviewerRun } from "./runner.js";
import {
  selectReviewers,
  type GateOutput,
  type PickReviewerOptions,
  type ReviewersConfig,
} from "./select.js";
import { securityPrompt, type ScannerLogs } from "./security.js";
import { standardsPrompt } from "./standards.js";
import { testsPrompt } from "./tests.js";
import type { UiScreenshot } from "./ui.js";
import { isBlocking, verdictOf, type CardReviewerName, type Finding, type Verdict } from "./types.js";

/** What the gates and the harness left for this card. */
export interface ReviewGateInput extends GateOutput {
  scanners?: ScannerLogs;
  /** What the UI reviewer looks at: the screenshots (also named in `screenshots`), the axe and screen-check JSON. */
  uiEvidence?: { screenshots: readonly UiScreenshot[]; axe?: unknown; screens?: unknown };
}

/**
 * Runs the UI reviewer (M11.08), usually `reviewUi` with its verdict cache, so a retry that did not
 * touch UI files costs no vision call. Without one the UI reviewer is skipped.
 */
export type UiRunner = (
  card: Card,
  diff: Diff,
  gate: ReviewGateInput,
  coderModel: string,
  context?: ReviewContext,
) => Promise<ReviewerRun>;

export interface ReviewDeps {
  router: Router;
  /** Where envelopes go (`review/<cardId>.<reviewer>.json`). Without one nothing is written. */
  store?: RunStore;
  events?: EventSink;
  /** Criterion text by id, from SPEC.md. */
  criteria?: Readonly<Record<string, string>>;
  packs?: readonly Pack[];
  /** Rule cards to choose from (tests pass fixtures). Default: every card under `rules/`. */
  rules?: readonly RuleCard[];
  services?: { potato: PotatoMode; sunset: SunsetMode };
  config?: ReviewersConfig;
  /**
   * Gate and harness output for a card. Default: nothing reported. It may be slow (the harness takes
   * screenshots of the card's worktree, which `context` names) and must not throw: no output means
   * the reviewers that need it are skipped.
   */
  gates?: (card: Card, context?: ReviewContext) => ReviewGateInput | Promise<ReviewGateInput>;
  ui?: UiRunner;
  /** Backoff settings for the family wait (tests shorten them). */
  wait?: Omit<PickReviewerOptions, "events" | "runId" | "cardId">;
}

export interface ReviewerReport {
  reviewer: CardReviewerName;
  model: string;
  kept: Finding[];
  dropped: Dropped[];
}

export interface CardReview extends Verdict {
  reviewers: ReviewerReport[];
}

function promptFor(
  reviewer: CardReviewerName,
  card: Card,
  diff: Diff,
  gate: ReviewGateInput,
  deps: ReviewDeps,
): ReviewerPrompt | undefined {
  const common = {
    card,
    diff,
    ...(deps.criteria === undefined ? {} : { criteria: deps.criteria }),
  };
  const rules = deps.rules === undefined ? {} : { rules: deps.rules };
  const packs = deps.packs === undefined ? {} : { packs: deps.packs };
  switch (reviewer) {
    case "standards":
      return standardsPrompt({ ...common, ...rules, ...packs });
    case "tests":
      return testsPrompt(common);
    case "security":
      return securityPrompt({
        ...common,
        ...rules,
        ...packs,
        ...(gate.scanners === undefined ? {} : { scanners: gate.scanners }),
        ...(deps.services === undefined ? {} : { potato: deps.services.potato }),
      });
    case "ui":
      return undefined;
  }
}

const runIdOf = (store: RunStore | undefined): string => store?.runId ?? "unknown";

function envelopeFor(card: Card, report: ReviewerReport): Envelope {
  const blocking = report.kept.filter(isBlocking).length;
  const why =
    blocking === 0
      ? `${report.reviewer} review passed with ${String(report.kept.length)} note(s).`
      : `${report.reviewer} review found ${String(blocking)} blocker/major finding(s).`;
  const citations = report.kept.flatMap((f) =>
    f.file !== undefined && f.line !== undefined ? [{ file: f.file, line: f.line }] : [],
  );
  return EnvelopeSchema.parse({
    agent: `reviewer-${report.reviewer}`,
    model: report.model,
    station: "review",
    cardId: card.id,
    status: blocking === 0 ? "done" : "failed",
    why,
    evidence: { files: [...new Set(citations.map((c) => c.file))], citations },
    payload: { findings: report.kept, dropped: report.dropped },
  });
}

/** Run the card's reviewers in parallel and merge what survives the evidence filter. */
export async function reviewCard(
  card: Card,
  diff: Diff,
  coderModel: string,
  deps: ReviewDeps,
  context?: ReviewContext,
): Promise<CardReview> {
  const gate = (await deps.gates?.(card, context)) ?? {};
  const runId = runIdOf(deps.store);
  const chosen = selectReviewers(card, gate, deps.config ?? {});
  const jobs = chosen.flatMap(
    (reviewer): { reviewer: CardReviewerName; run: () => Promise<ReviewerRun> }[] => {
      if (reviewer === "ui") {
        const ui = deps.ui;
        return ui === undefined ? [] : [{ reviewer, run: () => ui(card, diff, gate, coderModel, context) }];
      }
      const prompt = promptFor(reviewer, card, diff, gate, deps);
      if (prompt === undefined) return [];
      const run = (): Promise<ReviewerRun> =>
        runReviewer({
          ...deps.wait,
          router: deps.router,
          reviewer,
          card,
          coderModel,
          prompt,
          runId,
          ...(deps.events === undefined ? {} : { events: deps.events }),
        });
      return [{ reviewer, run }];
    },
  );

  const reports = await Promise.all(
    jobs.map(async (job): Promise<ReviewerReport> => {
      const reviewer = job.reviewer;
      const run = await job.run();
      const filtered = filterFindings(
        run.findings,
        { diff, ...(gate.screenshots === undefined ? {} : { screenshots: gate.screenshots }) },
        { runId, cardId: card.id, ...(deps.events === undefined ? {} : { events: deps.events }) },
      );
      return { reviewer, model: run.model, kept: filtered.kept, dropped: filtered.dropped };
    }),
  );

  for (const report of reports) {
    deps.store?.writeText(
      `review/${card.id}.${report.reviewer}.json`,
      `${JSON.stringify(envelopeFor(card, report), null, 2)}\n`,
    );
  }
  return { ...verdictOf(reports.flatMap((report) => report.kept)), reviewers: reports };
}

/** One line per blocking finding, for the ladder's failure note. */
export function findingLine(finding: Finding): string {
  const where =
    finding.file !== undefined
      ? `${finding.file}:${String(finding.line ?? "?")}`
      : `${finding.screenshot ?? "?"} (${finding.page ?? "?"})`;
  const rule = finding.ruleId === undefined ? "" : ` [${finding.ruleId}]`;
  return `${finding.severity} ${where}${rule} ${finding.message} (${finding.reviewer} reviewer)`;
}

/** The hook's answer: blockers and majors become the failure note; minors ride along as a note. */
export function toReviewResult(review: Verdict): ReviewResult {
  if (!review.approved)
    return { approved: false, findings: review.findings.filter(isBlocking).map(findingLine) };
  const minors = review.findings.map(findingLine);
  return minors.length === 0 ? { approved: true } : { approved: true, note: minors.join("\n") };
}

/** Register `reviewCard` as M03's `hooks.review`. */
export function installReviewer(deps: ReviewDeps): void {
  setHook("review", async (card, diff, context) =>
    toReviewResult(await reviewCard(card, diff, context.model.ref, deps, context)),
  );
}
