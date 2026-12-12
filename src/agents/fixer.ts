/**
 * The fixer (M07.09, spec §2 station 3 roster, §5 ladder rung 4): failures become fix cards, and an
 * oversized or stuck card is re-planned into smaller ones. `fromFailures` sees only truncated failure
 * output (test names, messages, file:line), never test source (idea 2).
 */
import { z } from "zod";
import { mask } from "../context/truncate.js";
import { CardSchema, type Card } from "../core/schemas.js";
import { setHook, type ReplanResult } from "../orchestrator/hooks.js";
import type { Router } from "../router/router.js";
import type { RunStore } from "../core/run-store.js";
import { CHECKER_POOL, estimateCardTokens, type CheckOptions } from "./plan-checker.js";
import { PlannedCardSchema } from "./plan.js";
import { loadPrompt, section } from "./prompts.js";
import { renderRepoView, type RepoView } from "./repo-view.js";
import type { SpecDoc } from "./spec-doc.js";
import { withModelRetry } from "../router/retry.js";

export const FIX_PRIORITY = 1000;
const MAX_MESSAGE_LINES = 6;
const MAX_LINE_CHARS = 240;

/** One failing test as the fixer is allowed to see it. */
export interface Failure {
  testName: string;
  message: string;
  file?: string;
  line?: number;
  /** Criteria the failing test belongs to, if known. */
  criteria?: string[];
}

export interface FixerDeps {
  router: Router;
  store?: RunStore;
  /** Largest card the coder takes, in estimated tokens. */
  budgetTokens: number;
  fileTokens?: CheckOptions["fileTokens"];
  /** For `nearestPattern` and file names in fix cards. */
  view?: RepoView;
}

export interface Fixer {
  fromFailures(failures: readonly Failure[], spec: SpecDoc): Promise<Card[]>;
  replan(card: Card, notes: readonly string[]): Promise<Card[]>;
}

const CODE_FRAME = /^\s*(?:[>❯]\s*)?\d+\s*[|│]/;

/** A failure message cut to a few lines with code frames (test source) removed. */
export function truncateFailure(message: string): string {
  const kept = message
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "" && !CODE_FRAME.test(line))
    .slice(0, MAX_MESSAGE_LINES)
    .map((line) => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS - 1)}…` : line.trim()));
  return mask(kept.join("\n"));
}

const where = (f: Failure): string =>
  f.file ? `${f.file}${f.line === undefined ? "" : `:${String(f.line)}`}` : "";

function failureBlock(failures: readonly Failure[]): string {
  return failures
    .map((f, i) =>
      [`#${String(i + 1)} ${f.testName}${where(f) ? ` (${where(f)})` : ""}`, truncateFailure(f.message)]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
}

const FixOutputSchema = z.object({
  cards: z.array(PlannedCardSchema.extend({ failures: z.array(z.number().int()).default([]) })).min(1),
});
const ReplanOutputSchema = z.object({ cards: z.array(PlannedCardSchema).min(1) });

const TIERS = ["S", "M", "L"] as const;

/**
 * The `allowedFiles` entries a coder cannot use: wildcards, placeholders, and paths whose folder the repo
 * does not have. A new file in an existing folder is fine. Without a repo view nothing can be checked.
 */
export function badFiles(files: readonly string[], view: RepoView | undefined): string[] {
  if (!view) return [];
  const folders = new Set(view.files.map((f) => f.split("/").slice(0, -1).join("/")));
  return files.filter((file) => {
    const f = file.replace(/\\/g, "/").replace(/^\.\//, "");
    if (/[*?{}[\]]/.test(f) || !/\.[A-Za-z0-9]+$/.test(f)) return true;
    if (view.has(f)) return false;
    return !folders.has(f.split("/").slice(0, -1).join("/"));
  });
}

const filesProblem = (card: { id: string; allowedFiles: string[] }, bad: string[]): string =>
  `${card.id} allowedFiles has paths the coder cannot use: ${bad.join(", ")}. Use files from the REPO VIEW, or a new file in a folder it already has.`;

/** Drop unusable paths; when none is left, fall back to the nearest pattern (an existing file) if there is one. */
function usableFiles(card: Card, view: RepoView | undefined): Card {
  const bad = new Set(badFiles(card.allowedFiles, view));
  if (bad.size === 0) return card;
  const kept = card.allowedFiles.filter((f) => !bad.has(f));
  if (kept.length > 0) return { ...card, allowedFiles: kept };
  if (card.nearestPattern && view?.has(card.nearestPattern))
    return { ...card, allowedFiles: [card.nearestPattern] };
  return card;
}

function save(
  deps: FixerDeps,
  agent: string,
  model: string,
  why: string,
  payload: unknown,
  cardId?: string,
): void {
  deps.store?.writeEnvelope({
    agent,
    model,
    station: "plan",
    ...(cardId === undefined ? {} : { cardId }),
    status: "done",
    why: why.slice(0, 300),
    evidence: { files: [] },
    payload,
  });
}

export function createFixer(deps: FixerDeps): Fixer {
  const toCard = (c: z.infer<typeof PlannedCardSchema>, over: Partial<Card> = {}): Card => {
    const { nearestPattern, testCommand, sunsetComponents, ...rest } = c;
    return {
      ...rest,
      ...(nearestPattern ? { nearestPattern } : {}),
      ...(sunsetComponents ? { sunsetComponents } : {}),
      testCommand: testCommand || deps.view?.testCommand || "npm test",
      ...over,
    };
  };
  const fits = (card: Card): boolean => estimateCardTokens(card, deps.fileTokens) <= deps.budgetTokens;

  return {
    async fromFailures(failures, spec) {
      const call = (problems: string[]) =>
        withModelRetry(
          () =>
            deps.router.call({
              pool: CHECKER_POOL,
              station: "plan",
              schema: FixOutputSchema,
              messages: [
                { role: "system", content: loadPrompt("fixer.md") },
                {
                  role: "user",
                  content: [
                    section("MODE", "failures"),
                    section("CRITERIA", spec.criteria.map((c) => `${c.id}: ${c.text}`).join("\n")),
                    section("FAILURES", failureBlock(failures)),
                    ...(deps.view ? [section("REPO VIEW", renderRepoView(deps.view, 150))] : []),
                    ...(problems.length > 0
                      ? [
                          section(
                            "PROBLEMS",
                            `Your last answer had these problems:\n- ${problems.join("\n- ")}`,
                          ),
                        ]
                      : []),
                  ].join("\n\n"),
                },
              ],
            }),
          { label: "fixer", station: "plan" },
        );
      const pathProblems = (cards: { id: string; allowedFiles: string[] }[]): string[] =>
        cards.flatMap((c) => {
          const bad = badFiles(c.allowedFiles, deps.view);
          return bad.length > 0 ? [filesProblem(c, bad)] : [];
        });
      let result = await call([]);
      const first = pathProblems(result.output.cards);
      if (first.length > 0) result = await call(first);
      const listed = new Set(result.output.cards.flatMap((c) => c.failures));
      const missing = failures.map((_, i) => i + 1).filter((n) => !listed.has(n));
      const cards = result.output.cards.map((planned, index) => {
        const mine = [...new Set([...planned.failures, ...(index === 0 ? missing : [])])]
          .filter((n) => n >= 1 && n <= failures.length)
          .sort((a, b) => a - b);
        const cites = mine.map((n) => {
          const f = failures[n - 1] as Failure;
          return `${f.testName}${where(f) ? ` @ ${where(f)}` : ""}`;
        });
        const fromFailures = [...new Set(mine.flatMap((n) => failures[n - 1]?.criteria ?? []))];
        const known = new Set(spec.criteria.map((c) => c.id));
        const criteria =
          fromFailures.length > 0 ? fromFailures : planned.criteria.filter((c) => known.has(c));
        const card = toCard(planned, {
          kind: "fix",
          title: `${planned.title}${cites.length > 0 ? ` [fixes: ${cites.join("; ")}]` : ""}`,
          criteria: criteria.length > 0 ? criteria : [spec.criteria[0]?.id ?? "AC-1"],
          priority: FIX_PRIORITY,
          id: planned.id.startsWith("F-") ? planned.id : `F-${planned.id}`,
        });
        return usableFiles(card, deps.view);
      });
      for (const card of cards) CardSchema.parse(card);
      save(
        deps,
        "fixer",
        result.model,
        `Turned ${String(failures.length)} failure(s) into ${String(cards.length)} fix card(s).`,
        cards,
      );
      return cards;
    },

    async replan(card, notes) {
      const ask = async (problems: string[]): Promise<Card[]> => {
        const result = await withModelRetry(
          () =>
            deps.router.call({
              pool: CHECKER_POOL,
              station: "plan",
              cardId: card.id,
              schema: ReplanOutputSchema,
              messages: [
                { role: "system", content: loadPrompt("fixer.md") },
                {
                  role: "user",
                  content: [
                    section("MODE", "replan"),
                    section("CARD", JSON.stringify(card, null, 2)),
                    section(
                      "NOTES",
                      notes.map((n, i) => `### Attempt ${String(i + 1)}\n${mask(n)}`).join("\n\n"),
                    ),
                    ...(deps.view ? [section("REPO VIEW", renderRepoView(deps.view, 150))] : []),
                    ...(problems.length > 0
                      ? [
                          section(
                            "PROBLEMS",
                            `Your last answer had these problems:\n- ${problems.join("\n- ")}`,
                          ),
                        ]
                      : []),
                  ].join("\n\n"),
                },
              ],
            }),
          { label: "replan", station: "plan" },
        );
        const out = result.output.cards.map((c, i, all) =>
          toCard(c, {
            kind: card.kind,
            id: all.length === 1 ? card.id : `${card.id}.${String(i + 1)}`,
            ...(card.nearestPattern && !c.nearestPattern ? { nearestPattern: card.nearestPattern } : {}),
          }),
        );
        save(
          deps,
          "fixer",
          result.model,
          `Re-planned ${card.id} into ${String(out.length)} card(s).`,
          out,
          card.id,
        );
        return out;
      };

      const check = (cards: Card[]): string[] => {
        const problems: string[] = [];
        const kept = new Set(cards.flatMap((c) => c.criteria));
        for (const c of card.criteria)
          if (!kept.has(c)) problems.push(`Criterion ${c} is lost: keep every original criterion.`);
        if (cards.length === 1) {
          const next = cards[0] as Card;
          if (TIERS.indexOf(next.contextTier) <= TIERS.indexOf(card.contextTier)) {
            problems.push("A single card must raise contextTier; otherwise split the card into 2 or more.");
          }
        }
        problems.push(
          ...cards.flatMap((c) => {
            const bad = badFiles(c.allowedFiles, deps.view);
            return bad.length > 0 ? [filesProblem(c, bad)] : [];
          }),
        );
        for (const c of cards) {
          if (cards.length > 1 && !fits(c))
            problems.push(`${c.id} is still over the coder budget: split it further.`);
        }
        return problems;
      };

      let cards = await ask([]);
      let problems = check(cards);
      if (problems.length > 0) {
        cards = await ask(problems);
        problems = check(cards);
      }
      if (problems.length === 0) return chain(card, cards);
      const onlyPaths = problems.every((p) => p.includes("allowedFiles has paths"));
      if (onlyPaths)
        return chain(
          card,
          cards.map((c) => usableFiles(c, deps.view)),
        );
      return fallbackSplit(card, fits);
    },
  };
}

/** Sub-cards run one after the other: the first keeps the card's dependencies, each next depends on the one before. */
function chain(original: Card, cards: Card[]): Card[] {
  if (cards.length === 1) return cards;
  return cards.map((c, i) => ({
    ...c,
    dependsOn: i === 0 ? [...original.dependsOn] : [(cards[i - 1] as Card).id],
    priority: original.priority,
  }));
}

/** Code-only split by files when the model's answer can't be used; or a larger tier when one file is all there is. */
function fallbackSplit(card: Card, fits: (c: Card) => boolean): Card[] {
  const files = card.allowedFiles;
  if (files.length < 2) {
    const next = TIERS[Math.min(TIERS.indexOf(card.contextTier) + 1, TIERS.length - 1)] ?? "L";
    return [{ ...card, contextTier: next }];
  }
  const groups: string[][] = [];
  let current: string[] = [];
  for (const file of files) {
    const trial = { ...card, allowedFiles: [...current, file] };
    if (current.length > 0 && !fits(trial)) {
      groups.push(current);
      current = [file];
    } else current.push(file);
  }
  if (current.length > 0) groups.push(current);
  const split =
    groups.length >= 2
      ? groups
      : [files.slice(0, Math.ceil(files.length / 2)), files.slice(Math.ceil(files.length / 2))];
  return chain(
    card,
    split.map((allowedFiles, i) => ({ ...card, id: `${card.id}.${String(i + 1)}`, allowedFiles })),
  );
}

/** Wire `fixer.replan` into the build loop's rung 4 (`hooks.replan`). */
export function registerReplanHook(fixer: Fixer): void {
  setHook("replan", async (card, notes): Promise<ReplanResult> => {
    let cards: Card[];
    try {
      cards = await fixer.replan(card, notes);
    } catch (error) {
      return {
        action: "park",
        reason: `the fixer could not re-plan: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (cards.length >= 2)
      return { action: "split", cards, reason: `split into ${String(cards.length)} smaller cards` };
    const [only] = cards;
    if (only && only.contextTier !== card.contextTier) {
      return { action: "widen", card: only, reason: `context tier raised to ${only.contextTier}` };
    }
    return { action: "park", reason: "the fixer had no smaller or wider plan" };
  });
}
