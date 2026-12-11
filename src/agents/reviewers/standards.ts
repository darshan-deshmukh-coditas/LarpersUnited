/**
 * The standards reviewer (M11.04, spec §2 station 5): the diff plus only the rule cards for the
 * card's layers, from M09's `rulesFor` through M10's `rulesForLayers` (same rules the coder saw).
 */
import type { Card } from "../../core/schemas.js";
import type { Diff } from "../../orchestrator/git.js";
import { rulesForLayers } from "../../context/rules.js";
import type { Pack, RuleCard } from "../../rules/types.js";
import { section } from "../prompts.js";
import { cardBrief, reviewerSystem, type ReviewerPrompt } from "./runner.js";

export const DEFAULT_PACKS: readonly Pack[] = ["coditas", "backend", "frontend"];

export interface StandardsInput {
  card: Card;
  diff: Pick<Diff, "patch">;
  criteria?: Readonly<Record<string, string>>;
  packs?: readonly Pack[];
  /** The cards to choose from (tests pass fixtures). Default: every card under `rules/`. */
  rules?: readonly RuleCard[];
}

/** The rule cards the standards reviewer sees for this card. */
export function standardsRules(input: Pick<StandardsInput, "card" | "packs" | "rules">): RuleCard[] {
  const packs = input.packs ?? DEFAULT_PACKS;
  return rulesForLayers(input.card.layers, packs, input.rules === undefined ? {} : { rules: input.rules });
}

const renderRule = (card: RuleCard): string => `- ${card.id} [${card.layers.join(", ")}]: ${card.rule}`;

export function standardsPrompt(input: StandardsInput): ReviewerPrompt {
  const rules = standardsRules(input);
  const user = [
    section("CARD", cardBrief(input.card, input.criteria)),
    section("RULES", rules.map(renderRule).join("\n")),
    section("DIFF", input.diff.patch),
  ].join("\n\n");
  return {
    messages: [
      { role: "system", content: reviewerSystem("standards") },
      { role: "user", content: user },
    ],
  };
}
