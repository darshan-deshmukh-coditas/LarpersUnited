/**
 * Rule cards for the packer and the Sunset docs (M10 on top of M09, spec §3).
 *
 * A card's `layers` are plain strings from the planner; this keeps only M09's known layers and asks
 * M09's `rulesFor`. The cards come from the caller (tests pass fixtures) or from `loadRules`,
 * loaded once per services setting so a run doesn't re-read `rules/` for every card.
 */
import type { PotatoMode, SunsetMode } from "../core/services.js";
import { loadRules, rulesFor } from "../rules/load.js";
import { LAYERS, type Layer, type Pack, type RuleCard } from "../rules/types.js";

export interface RuleSource {
  /** The cards to choose from. Default: every card under `rules/`, minus those of services that are off. */
  rules?: readonly RuleCard[];
  services?: { sunset: SunsetMode; potato: PotatoMode };
}

export const isLayer = (value: string): value is Layer => (LAYERS as readonly string[]).includes(value);

const loaded = new Map<string, RuleCard[]>();

function allCards(source: RuleSource): readonly RuleCard[] {
  if (source.rules) return source.rules;
  const key = source.services ? `${source.services.potato}/${source.services.sunset}` : "all";
  let cards = loaded.get(key);
  if (!cards) {
    cards = loadRules(source.services ? { services: source.services } : {});
    loaded.set(key, cards);
  }
  return cards;
}

/** M09's `rulesFor` for a card's (string) layers. */
export function rulesForLayers(
  layers: readonly string[],
  packs: readonly Pack[],
  source: RuleSource = {},
): RuleCard[] {
  return rulesFor(layers.filter(isLayer), packs, allCards(source));
}
