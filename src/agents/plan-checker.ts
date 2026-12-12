/**
 * The plan checker (M07.07, spec §2 station 3): code checks first, then one `think-M` call for what code
 * can't judge. Failures go back to the planner (see `planStation`).
 */
import { z } from "zod";
import type { Card } from "../core/schemas.js";
import type { Services } from "../core/services.js";
import { NoModelAvailable, SchemaError } from "../router/router.js";
import { isFrontendFile, FRONTEND_LAYERS } from "./repo-view.js";
import { loadPrompt, section } from "./prompts.js";
import type { PlanProblem } from "./plan-types.js";
import type { SpecDoc } from "./spec-doc.js";
import type { AgentContext } from "./spec.js";

export type { PlanProblem } from "./plan-types.js";

export const CHECKER_POOL = "think-M";
/** Prompt, role text and output the coder needs besides the files. */
export const CARD_OVERHEAD_TOKENS = 2000;
/** A file the card creates (it has no size yet). */
export const NEW_FILE_TOKENS = 1500;
const LOCKFILE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/;

export interface CheckOptions {
  /** The largest card the coder can take, in estimated tokens (a share of the `code-S` context). */
  budgetTokens: number;
  /** Tokens in an existing file, or undefined if the file doesn't exist yet. Default: every file is new. */
  fileTokens?: (file: string) => number | undefined;
  services?: Pick<Services, "potato" | "sunset">;
  /** Sunset is wanted but the app doesn't have it: a setup card must come first. */
  setupNeeded?: boolean;
}

export const isFrontendCard = (card: Card): boolean =>
  card.kind !== "setup" &&
  (card.layers.some((l) => FRONTEND_LAYERS.includes(l)) || card.allowedFiles.some(isFrontendFile));

/** Estimated size of the coder's prompt for a card. */
export function estimateCardTokens(card: Card, fileTokens: CheckOptions["fileTokens"]): number {
  const files = new Set([...card.allowedFiles, ...(card.nearestPattern ? [card.nearestPattern] : [])]);
  let total = CARD_OVERHEAD_TOKENS + card.targetSymbols.length * 100;
  for (const file of files) {
    if (LOCKFILE.test(file)) continue; // a lockfile is written by the package manager, never read by the coder
    total += fileTokens?.(file) ?? NEW_FILE_TOKENS;
  }
  return total;
}

function dependsPath(cards: readonly Card[], from: string, to: string): boolean {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(byId.get(id)?.dependsOn ?? []));
  }
  return false;
}

function findCycle(cards: readonly Card[]): string[] | undefined {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const state = new Map<string, 1 | 2>();
  const trail: string[] = [];
  const visit = (id: string): string[] | undefined => {
    if (state.get(id) === 2) return undefined;
    if (state.get(id) === 1) return [...trail.slice(trail.indexOf(id)), id];
    state.set(id, 1);
    trail.push(id);
    for (const dep of byId.get(id)?.dependsOn ?? []) {
      if (!byId.has(dep)) continue;
      const found = visit(dep);
      if (found) return found;
    }
    trail.pop();
    state.set(id, 2);
    return undefined;
  };
  for (const card of cards) {
    const found = visit(card.id);
    if (found) return found;
  }
  return undefined;
}

const sharedFile = (a: Card, b: Card): string | undefined =>
  a.allowedFiles.find((f) => b.allowedFiles.includes(f));

/** The code half of the plan checker: pure and synchronous. */
export function checkPlan(cards: readonly Card[], spec: SpecDoc, options: CheckOptions): PlanProblem[] {
  const problems: PlanProblem[] = [];
  const ids = new Set<string>();
  for (const card of cards) {
    if (ids.has(card.id))
      problems.push({ kind: "card", cardId: card.id, message: `Card id ${card.id} is used twice.` });
    ids.add(card.id);
  }
  for (const card of cards) {
    for (const dep of card.dependsOn) {
      if (!ids.has(dep))
        problems.push({
          kind: "card",
          cardId: card.id,
          message: `${card.id} depends on unknown card ${dep}.`,
        });
    }
  }

  // coverage: every AC-n is served by a card (setup cards don't count)
  for (const ac of spec.criteria) {
    if (!cards.some((c) => c.kind !== "setup" && c.criteria.includes(ac.id))) {
      problems.push({ kind: "coverage", criterion: ac.id, message: `No card covers ${ac.id}: "${ac.text}"` });
    }
  }
  for (const card of cards) {
    for (const c of card.criteria) {
      if (!spec.criteria.some((ac) => ac.id === c)) {
        problems.push({
          kind: "coverage",
          cardId: card.id,
          criterion: c,
          message: `${card.id} names ${c}, which is not in the spec.`,
        });
      }
    }
  }

  // budget
  for (const card of cards) {
    const tokens = estimateCardTokens(card, options.fileTokens);
    if (tokens > options.budgetTokens) {
      problems.push({
        kind: "budget",
        cardId: card.id,
        message: `${card.id} is about ${String(tokens)} tokens, over the coder budget of ${String(options.budgetTokens)}. Split it into smaller cards.`,
      });
    }
  }

  // cycles
  const cycle = findCycle(cards);
  if (cycle)
    problems.push({
      kind: "cycle",
      cardId: cycle[0] as string,
      message: `dependsOn has a cycle: ${cycle.join(" -> ")}.`,
    });

  // parallel cards need disjoint files (only meaningful without a cycle; not in shared-files mode)
  if (!cycle && !sharedFiles()) {
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        const a = cards[i] as Card;
        const b = cards[j] as Card;
        const file = sharedFile(a, b);
        if (file === undefined) continue;
        if (dependsPath(cards, a.id, b.id) || dependsPath(cards, b.id, a.id)) continue;
        problems.push({
          kind: "overlap",
          cardId: a.id,
          message: `${a.id} and ${b.id} can run in parallel but both may change ${file}. Make one depend on the other or split the files.`,
        });
      }
    }
  }

  // setup card
  const setup = cards.filter((c) => c.kind === "setup");
  if (options.setupNeeded && setup.length === 0) {
    problems.push({
      kind: "setup-order",
      message: "Sunset is not installed but the plan has no setup card.",
    });
  }
  for (const card of cards.filter(isFrontendCard)) {
    if (setup.length > 0 && !setup.some((s) => dependsPath(cards, card.id, s.id))) {
      problems.push({
        kind: "setup-order",
        cardId: card.id,
        message: `${card.id} is a frontend card but does not depend on the setup card.`,
      });
    }
  }

  // services that are off
  const { potato, sunset } = options.services ?? { potato: "full", sunset: "on" };
  if (sunset === "off") {
    for (const card of cards) {
      if (
        card.kind === "setup" ||
        (card.sunsetComponents?.length ?? 0) > 0 ||
        card.ruleIds.some((r) => /^UI-/.test(r))
      ) {
        problems.push({
          kind: "services",
          cardId: card.id,
          message: `${card.id} uses Sunset but Sunset is off. Use the codebase's own component kit.`,
        });
      }
    }
  }
  if (potato === "off") {
    for (const card of cards) {
      if (card.ruleIds.some((r) => /^AUTH-/.test(r)) || /potato/i.test(card.title)) {
        problems.push({
          kind: "services",
          cardId: card.id,
          message: `${card.id} is a Potato login card but Potato is off. Use the codebase's own auth.`,
        });
      }
    }
  }
  return problems;
}

const SemanticSchema = z.object({
  problems: z
    .array(
      z.object({
        cardId: z.string().optional(),
        criterion: z.string().optional(),
        message: z.string().min(1),
      }),
    )
    .default([]),
});

/** Code checks, then one `think-M` call for cards that don't really serve their criterion. */
export async function planChecker(
  ctx: AgentContext,
  cards: readonly Card[],
  spec: SpecDoc,
  options: CheckOptions,
): Promise<{ ok: boolean; problems: PlanProblem[] }> {
  const code = checkPlan(cards, spec, options);
  if (code.length > 0) return { ok: false, problems: code };

  let semantic: PlanProblem[] = [];
  try {
    const result = await ctx.router.call({
      pool: CHECKER_POOL,
      station: "plan",
      schema: SemanticSchema,
      messages: [
        { role: "system", content: loadPrompt("plan-checker.md") },
        {
          role: "user",
          content: [
            section("CRITERIA", spec.criteria.map((c) => `${c.id}: ${c.text}`).join("\n")),
            section("CARDS", JSON.stringify(cards, null, 2)),
          ].join("\n\n"),
        },
      ],
    });
    semantic = result.output.problems.map((p) => ({
      kind: "semantic" as const,
      message: p.message,
      ...(p.cardId === undefined ? {} : { cardId: p.cardId }),
      ...(p.criterion === undefined ? {} : { criterion: p.criterion }),
    }));
    ctx.store?.writeEnvelope({
      agent: "plan-checker",
      model: result.model,
      station: "plan",
      status: semantic.length === 0 ? "done" : "failed",
      why:
        semantic.length === 0
          ? "Every card serves its criteria."
          : `${String(semantic.length)} card(s) do not serve their criteria.`,
      evidence: { files: [] },
      payload: result.output,
    });
  } catch (error) {
    // The code checks passed; an unavailable or confused checker model doesn't block the plan.
    if (!(error instanceof NoModelAvailable || error instanceof SchemaError)) throw error;
  }
  return { ok: semantic.length === 0, problems: semantic };
}

/**
 * Plain-code repair, used when re-plans still leave problems a rule can fix:
 * - unknown criteria and unknown dependsOn ids are dropped (a card left with no criterion keeps the
 *   spec's first one, so the schema still holds);
 * - two cards that could run in parallel but share a file are serialised: the later card (in plan
 *   order) depends on the earlier one. An edge is only added when neither card already reaches the
 *   other, so no cycle can appear.
 */
export function repairPlan(cards: readonly Card[], spec: SpecDoc): Card[] {
  const known = new Set(spec.criteria.map((c) => c.id));
  const fallback = spec.criteria[0]?.id;
  const ids = new Set(cards.map((c) => c.id));
  const out: Card[] = cards.map((card) => {
    let criteria = card.criteria.filter((c) => known.has(c));
    if (criteria.length === 0 && fallback !== undefined) criteria = [fallback];
    return { ...card, criteria, dependsOn: card.dependsOn.filter((d) => ids.has(d) && d !== card.id) };
  });
  // A criterion no card covers goes to the card whose files best match it (server/API words -> a server
  // card, page/UI words -> a frontend card), else the first non-setup card.
  for (const ac of spec.criteria) {
    if (out.some((c) => c.kind !== "setup" && c.criteria.includes(ac.id))) continue;
    const ui = /\b(page|show|screen|ui|button|list|display|form)\b/i.test(ac.text);
    const pick = out.findIndex(
      (c) => c.kind !== "setup" && c.allowedFiles.some((f) => (ui ? isFrontendFile(f) : !isFrontendFile(f))),
    );
    const at = pick >= 0 ? pick : out.findIndex((c) => c.kind !== "setup");
    const card = at >= 0 ? out[at] : undefined;
    if (card) out[at] = { ...card, criteria: [...card.criteria, ac.id] };
  }
  if (findCycle(out) || sharedFiles()) return out;
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i] as Card;
      const b = out[j] as Card;
      if (sharedFile(a, b) === undefined) continue;
      if (dependsPath(out, a.id, b.id) || dependsPath(out, b.id, a.id)) continue;
      out[j] = { ...b, dependsOn: [...b.dependsOn, a.id] };
    }
  }
  return out;
}

/** Shared-files mode: see `sharedFilesOn` in orchestrator/queue.ts (kept local to avoid an import cycle). */
function sharedFiles(): boolean {
  return !/^(0|off|false|no)$/i.test(process.env["FACTORY_SHARED_FILES"] ?? "");
}
