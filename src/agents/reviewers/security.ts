/**
 * The security reviewer (M11.05, spec §2 station 5, §7c, §7e): the diff, the security rule cards
 * (AUTH-POTATO included when Potato is on) and what gitleaks and semgrep reported in the M03 gates.
 *
 * Unlike the standards reviewer it gets every security card, not just the card's layers: a leaked
 * secret or a missing ownership check matters wherever it lands.
 */
import type { PotatoMode } from "../../core/services.js";
import type { Card } from "../../core/schemas.js";
import type { GateResult } from "../../gates/gate.js";
import type { Diff } from "../../orchestrator/git.js";
import { loadRules } from "../../rules/load.js";
import type { Pack, RuleCard } from "../../rules/types.js";
import { section } from "../prompts.js";
import { cardBrief, reviewerSystem, type ReviewerPrompt } from "./runner.js";

/** Rule ids the security reviewer is given. */
export const SECURITY_RULE = /^(?:AUTH-|NO-SECRETS|CS-(?:BOLA|ZOD|LIMITS|HEADERS|SQL)-|BE-PERM-|FE-PERM-)/;

/** The M03 gates whose output the security reviewer reads. `codisoc` runs the semgrep rules. */
export const SCANNER_GATES = { gitleaks: "gitleaks", semgrep: "codisoc" } as const;

export interface ScannerLogs {
  gitleaks?: string;
  semgrep?: string;
}

/** Pick the gitleaks and semgrep logs out of a card's gate results. */
export function scannerLogs(results: readonly (Pick<GateResult, "log"> & { gate: string })[]): ScannerLogs {
  const logOf = (gate: string): string | undefined => results.find((result) => result.gate === gate)?.log;
  const gitleaks = logOf(SCANNER_GATES.gitleaks);
  const semgrep = logOf(SCANNER_GATES.semgrep);
  return { ...(gitleaks === undefined ? {} : { gitleaks }), ...(semgrep === undefined ? {} : { semgrep }) };
}

export interface SecurityInput {
  card: Card;
  diff: Pick<Diff, "patch">;
  scanners?: ScannerLogs;
  criteria?: Readonly<Record<string, string>>;
  packs?: readonly Pack[];
  /** With `off`, AUTH-POTATO cards are left out (spec §0 fallback). Default `full`. */
  potato?: PotatoMode;
  /** The cards to choose from (tests pass fixtures). Default: every card under `rules/`. */
  rules?: readonly RuleCard[];
}

const ALL_PACKS: readonly Pack[] = ["coditas", "backend", "frontend", "codisoc"];

export function securityRules(input: Pick<SecurityInput, "packs" | "potato" | "rules">): RuleCard[] {
  const packs = input.packs ?? ALL_PACKS;
  const potatoOff = input.potato === "off";
  return (input.rules ?? loadRules())
    .filter((card) => packs.includes(card.pack) && card.supersededBy === undefined)
    .filter((card) => SECURITY_RULE.test(card.id))
    .filter((card) => !(potatoOff && (card.service === "potato" || card.id.startsWith("AUTH-"))))
    .sort((a, b) => a.id.localeCompare(b.id));
}

const renderRule = (card: RuleCard): string => `- ${card.id} [${card.layers.join(", ")}]: ${card.rule}`;

export function securityPrompt(input: SecurityInput): ReviewerPrompt {
  const scanners = input.scanners ?? {};
  const user = [
    section("CARD", cardBrief(input.card, input.criteria)),
    section("RULES", securityRules(input).map(renderRule).join("\n")),
    section(
      "SCANNERS",
      [
        `### gitleaks\n${scanners.gitleaks ?? "(not run)"}`,
        `### semgrep\n${scanners.semgrep ?? "(not run)"}`,
      ].join("\n\n"),
    ),
    section("DIFF", input.diff.patch),
  ].join("\n\n");
  return {
    messages: [
      { role: "system", content: reviewerSystem("security") },
      { role: "user", content: user },
    ],
  };
}
