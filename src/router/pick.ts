/**
 * `pick`: the first model in a pool that can take the call (M02, spec §4 rule 1 and 3).
 *
 * Pure given the budget state: pool order, then provider budget, then caps, family and prompt size.
 */
import type { Budgets } from "./budgets.js";
import type { Cap, ModelEntry, ModelRegistry } from "./models.js";

export interface PickOptions {
  /** Family or families the model must not belong to (the coder's, for reviewers). */
  notFamily?: string | readonly string[];
  /** Caps the model must have. */
  needs?: readonly Cap[];
  /** Estimated prompt tokens. Default 0. */
  estTokens?: number;
  /** Model refs already tried in this call. */
  exclude?: ReadonlySet<string>;
}

export function pick(
  registry: ModelRegistry,
  budgets: Budgets,
  pool: string,
  options: PickOptions = {},
): ModelEntry | null {
  // Single-model mode: there is one family only, so the reviewer may share the coder's.
  const relaxFamily = registry.single?.allowSameFamilyReview === true;
  const banned = new Set(
    options.notFamily === undefined || relaxFamily
      ? []
      : typeof options.notFamily === "string"
        ? [options.notFamily]
        : options.notFamily,
  );
  const est = options.estTokens ?? 0;
  for (const model of registry.pool(pool)) {
    if (options.exclude?.has(model.ref)) continue;
    if (banned.has(model.family)) continue;
    if (!(options.needs ?? []).every((cap) => model.caps[cap])) continue;
    const provider = registry.provider(model.provider);
    if (est > provider.maxPromptTokens || est > model.context) continue;
    if (!budgets.canSpend(model.provider, est)) continue;
    return model;
  }
  return null;
}
