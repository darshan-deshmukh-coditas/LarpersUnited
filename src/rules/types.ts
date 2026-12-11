/**
 * Rule cards (M09, spec §3 and §7a). Every standard the factory enforces is a card that answers
 * three questions: what the rule is, where it is written, and who checks it [S12].
 */

export const LAYERS = [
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
export type Layer = (typeof LAYERS)[number];

export const PACKS = ["coditas", "backend", "frontend", "codisoc"] as const;
export type Pack = (typeof PACKS)[number];

export const CHECKER_KINDS = ["lint", "test", "semgrep", "gate", "harness", "reviewer"] as const;
export type CheckerKind = (typeof CHECKER_KINDS)[number];

/** The optional Coditas services a card can depend on (spec §0). */
export const CARD_SERVICES = ["potato", "sunset"] as const;
export type CardService = (typeof CARD_SERVICES)[number];

/** The checker name of a card nobody but a reviewer can check. */
export const REVIEWER = "reviewer";

export interface RuleCard {
  /** `BE-ROUTE-01`, `FE-API-03`, `AUTH-01`, `UI-07`. Stable across rewording (see `ids.lock.json`). */
  id: string;
  /** One to three lines: the rule itself. */
  rule: string;
  /** Where the rule is written: the skill step, the spec section or the package file. */
  where: string;
  /** What checks it: one or more known checker names, joined with ", ". `reviewer` if only a person can. */
  checker: string;
  /** The kind of the first checker. */
  checkerKind: CheckerKind;
  layers: Layer[];
  pack: Pack;
  /** Set when a Coditas-wide rule wins over this one, e.g. `UI-05`. Such a card is not sent to coders. */
  supersededBy?: string | undefined;
  /** Set when the card only applies with this optional service on. */
  service?: CardService | undefined;
  /** Where the text came from when it is not the usual source, e.g. `docs-site`. */
  source?: string | undefined;
  /** The file the card was read from, relative to the rules folder. */
  file: string;
}

/** The names of the checkers on a card. */
export const checkerNames = (card: Pick<RuleCard, "checker">): string[] =>
  card.checker
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");

export const isReviewerOnly = (card: Pick<RuleCard, "checkerKind">): boolean =>
  card.checkerKind === "reviewer";
