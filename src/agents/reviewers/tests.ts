/**
 * The test reviewer (M11.04, spec §2 station 5): the test part of the diff plus the card's criteria.
 * It never sees the source diff, so it judges the tests by what they assert, not by the code.
 */
import type { Card } from "../../core/schemas.js";
import type { Diff } from "../../orchestrator/git.js";
import { section } from "../prompts.js";
import { cardBrief, isTestFile, patchFor, reviewerSystem, type ReviewerPrompt } from "./runner.js";

export interface TestsInput {
  card: Card;
  diff: Pick<Diff, "patch">;
  /** Criterion text by id, from SPEC.md. */
  criteria?: Readonly<Record<string, string>>;
}

export function testsPrompt(input: TestsInput): ReviewerPrompt {
  const user = [
    section("CARD", cardBrief(input.card, input.criteria)),
    section("TEST DIFF", patchFor(input.diff, isTestFile)),
  ].join("\n\n");
  return {
    messages: [
      { role: "system", content: reviewerSystem("tests") },
      { role: "user", content: user },
    ],
  };
}
