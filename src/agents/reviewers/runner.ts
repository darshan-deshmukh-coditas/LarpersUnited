/**
 * What every card reviewer shares (M11.04): the model-facing output schema, splitting the unified
 * diff per file, and one call through the router on a family other than the coder's.
 *
 * The system message is the role prompt alone (stable across cards, so prefix caching works, §3);
 * everything that changes per card goes in the user message.
 */
import { z } from "zod";
import type { Card } from "../../core/schemas.js";
import type { Diff } from "../../orchestrator/git.js";
import type { ChatMessage } from "../../router/capabilities.js";
import type { Router } from "../../router/router.js";
import { loadPrompt } from "../prompts.js";
import { pickReviewerModel, REVIEWER_POOLS, type PickReviewerOptions } from "./select.js";
import { SeveritySchema, type Finding, type ReviewerName } from "./types.js";
import { withModelRetry } from "../../router/retry.js";

/** What a reviewer model returns: findings without `reviewer`, which the factory stamps. */
export const ReviewerOutputSchema = z.object({
  findings: z.array(
    z.object({
      ruleId: z.string().min(1).optional(),
      severity: SeveritySchema,
      file: z.string().min(1).optional(),
      line: z.number().int().positive().optional(),
      screenshot: z.string().min(1).optional(),
      page: z.string().min(1).optional(),
      message: z.string().min(1),
    }),
  ),
});
export type ReviewerOutput = z.infer<typeof ReviewerOutputSchema>;

/** Test files, as the test author and the tests-required gate see them. */
export const TEST_FILE = /(?:\.test\.|\.spec\.|(?:^|[\\/])tests?[\\/])/;
export const isTestFile = (file: string): boolean => TEST_FILE.test(file);

/** The unified diff cut into one block per file, keyed by the new path. */
export function splitPatch(patch: string): Map<string, string> {
  const blocks = new Map<string, string>();
  for (const block of patch.split(/^(?=diff --git )/m)) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/m.exec(block);
    if (head?.[2] !== undefined) blocks.set(head[2], block.trimEnd());
  }
  return blocks;
}

/** The part of the diff whose files pass `keep`. */
export function patchFor(diff: Pick<Diff, "patch">, keep: (file: string) => boolean): string {
  return [...splitPatch(diff.patch)]
    .filter(([file]) => keep(file))
    .map(([, block]) => block)
    .join("\n");
}

/** The card as a reviewer sees it: what it was for, not how to build it. */
export function cardBrief(card: Card, criteria: Readonly<Record<string, string>> = {}): string {
  const lines = [
    `${card.id}: ${card.title} (${card.kind})`,
    `Layers: ${card.layers.join(", ") || "(none)"}`,
    `Allowed files: ${card.allowedFiles.join(", ")}`,
    "Criteria:",
    ...card.criteria.map((id) => `- ${id}${criteria[id] === undefined ? "" : `: ${criteria[id]}`}`),
  ];
  return lines.join("\n");
}

export interface ReviewerPrompt {
  messages: ChatMessage[];
}

export const reviewerSystem = (reviewer: ReviewerName): string => loadPrompt(`reviewer-${reviewer}.md`);

export interface RunReviewerOptions extends PickReviewerOptions {
  router: Router;
  reviewer: ReviewerName;
  card: Pick<Card, "id">;
  /** The coder's model ref; the reviewer runs on another family. */
  coderModel: string;
  prompt: ReviewerPrompt;
}

export interface ReviewerRun {
  reviewer: ReviewerName;
  model: string;
  findings: Finding[];
}

/** One review: wait for a model outside the coder's family, call it, stamp the findings. */
export async function runReviewer(options: RunReviewerOptions): Promise<ReviewerRun> {
  const { router, reviewer, card, coderModel, prompt } = options;
  const coderFamily = router.family(coderModel);
  await pickReviewerModel(router, reviewer, coderModel, { ...options, cardId: card.id });
  const result = await withModelRetry(
    () =>
      router.call({
        pool: REVIEWER_POOLS[reviewer],
        station: "review",
        cardId: card.id,
        messages: prompt.messages,
        notFamily: coderFamily,
        ...(reviewer === "ui" ? { needs: ["vision"] as const } : {}),
        schema: ReviewerOutputSchema,
      }),
    { label: `reviewer-${reviewer}`, station: "review" },
  );
  return {
    reviewer,
    model: result.model,
    findings: result.output.findings.map((finding) => ({ reviewer, ...finding })),
  };
}
