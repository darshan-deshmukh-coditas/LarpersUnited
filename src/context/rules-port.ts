/**
 * The M10 side of M09's rules registry: the `RuleCard` shape and `rulesFor`, as M09's PLAN
 * (Design) defines them.
 *
 * M09 is being built in parallel, so M10 does not create `src/rules/` or `rules/` (that would
 * collide with M09's files). Instead the packer asks this port. Until M09 lands the source is
 * empty (no rule cards); M09's wiring calls `setRulesSource(rulesFor)` and nothing else changes.
 * Once M09 is merged, these types can become a re-export of `src/rules/types.ts`.
 */
export const RULE_LAYERS = [
  "route",
  "service",
  "repo",
  "schema",
  "migration",
  "page",
  "form",
  "table",
  "rtk-endpoint",
  "overlay",
  "auth",
  "test",
  "any",
] as const;
export type Layer = (typeof RULE_LAYERS)[number];

export type RulePack = "coditas" | "backend" | "frontend" | "codisoc";

export interface RuleCard {
  id: string;
  rule: string;
  where: string;
  checker: string;
  checkerKind: "lint" | "test" | "semgrep" | "gate" | "harness" | "reviewer";
  layers: Layer[];
  pack: RulePack;
}

/** M09's `rulesFor(layers, packs)`: rules on any of the layers, plus every `any` rule, from the packs. */
export type RulesSource = (layers: readonly string[], packs: readonly RulePack[]) => RuleCard[];

const EMPTY: RulesSource = () => [];
let source: RulesSource = EMPTY;

/** Plug M09's `rulesFor` in (or a fixture list in tests). */
export function setRulesSource(fn: RulesSource | undefined): void {
  source = fn ?? EMPTY;
}

export function rulesFor(layers: readonly string[], packs: readonly RulePack[]): RuleCard[] {
  return source(layers, packs);
}

/** `rulesFor` semantics over a fixed list: what M09 promises, for tests and the stand-in. */
export function rulesFromList(list: readonly RuleCard[]): RulesSource {
  return (layers, packs) =>
    list.filter(
      (rule) =>
        packs.includes(rule.pack) && rule.layers.some((layer) => layer === "any" || layers.includes(layer)),
    );
}
