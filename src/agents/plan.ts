/**
 * The planner and plan station (M07.05, M07.06, M07.08, spec §2 station 3).
 *
 * The planner turns SPEC.md into a DAG of cards. Code then checks what code can check (nearest pattern
 * exists, Sunset components are in the index, the UI-09 overlay is written into the title, thin slices
 * come first) and fills in what is mechanical (the setup card, the sign-in rule ids). The plan checker
 * runs after that, and one failure goes back to the planner once.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { truncate } from "../context/truncate.js";
import { CardSchema, type Card } from "../core/schemas.js";
import { resolveServices, type Services } from "../core/services.js";
import type { RunContext, Station, StationResult } from "../core/station.js";
import { NoModelAvailable, SchemaError } from "../router/router.js";
import { checkPlan, planChecker, isFrontendCard, repairPlan, type CheckOptions } from "./plan-checker.js";
import { hardProblems, problemLines, softProblems, type PlanProblem } from "./plan-types.js";
import { loadPrompt, section } from "./prompts.js";
import { fileLayer, repoView, renderRepoView, type RepoView } from "./repo-view.js";
import { problemSentences, parseSpecMd, renderSpecMd, sentenceMap, type SpecDoc } from "./spec-doc.js";
import { PROBLEM_FILE, type AgentContext } from "./spec.js";
import { loadSunsetInfo, type SunsetPlanInfo } from "./sunset-info.js";
import { withModelRetry } from "../router/retry.js";

export const PLANNER_POOL = "think-L";
/** Share of the `code-S` context a card may fill (the rest is the coder's own output and tool use). */
export const CARD_BUDGET_SHARE = 0.6;
export const SETUP_CARD_ID = "C-SETUP";
/** One plan plus up to 3 re-plans, while each re-plan reduces the checker's problems. */
export const MAX_PLAN_ATTEMPTS = 4;
export const AUTH_RULE_IDS = Array.from({ length: 9 }, (_, i) => `AUTH-0${String(i + 1)}`);
export const AUTH_SPLIT_COMPONENT = "AuthSplit";

export const PlannedCardSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: z.enum(["build", "fix", "setup"]).default("build"),
  criteria: z.array(z.string().min(1)).min(1),
  layers: z.array(z.string().min(1)).default([]),
  allowedFiles: z.array(z.string().min(1)).min(1),
  targetSymbols: z.array(z.string()).default([]),
  nearestPattern: z.string().optional(),
  sunsetComponents: z.array(z.string().min(1)).optional(),
  ruleIds: z.array(z.string()).default([]),
  testCommand: z.string().optional(),
  dependsOn: z.array(z.string()).default([]),
  priority: z.number().int().default(0),
  contextTier: z.enum(["S", "M", "L"]).default("S"),
});
export const PlanOutputSchema = z.object({ cards: z.array(PlannedCardSchema).min(1) });

export interface PlanOptions {
  services: Pick<Services, "potato" | "sunset">;
  repoMap?: string;
  sunset?: SunsetPlanInfo | undefined;
  /** Problems from the last attempt, for the re-plan. */
  problems?: readonly PlanProblem[];
}

/** The planner's system prompt. With a service off, its text is left out entirely. */
export function plannerSystemPrompt(
  services: Pick<Services, "potato" | "sunset">,
  needsLogin: boolean,
): string {
  return [
    loadPrompt("planner.md"),
    ...(services.sunset === "on" ? [loadPrompt("planner-sunset.md")] : []),
    ...(services.potato !== "off" && needsLogin ? [loadPrompt("planner-potato.md")] : []),
  ].join("\n\n");
}

const wantsSetup = (options: PlanOptions): boolean =>
  options.services.sunset === "on" && options.sunset?.notInstalled === true;

const SIGN_IN = /sign[\s-]?in|log[\s-]?in/i;
const isSignInCard = (card: Card): boolean => card.layers.includes("page") && SIGN_IN.test(card.title);
const needsSignInCard = (spec: SpecDoc, services: PlanOptions["services"]): boolean =>
  spec.api.needsLogin && services.potato !== "off";

function setupCard(cards: readonly Card[], view: RepoView, spec: SpecDoc): Card {
  const entry = view.files.find((f) => /^(src\/)?(main|index)\.(tsx|jsx|ts|js)$/.test(f)) ?? "src/main.tsx";
  const lock =
    ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"].find((f) => view.has(f)) ?? "package-lock.json";
  const testConfigs = view.files.filter((f) => /^(vitest|jest|vite)\.config\.[a-z]+$/.test(f));
  const frontend = cards.filter(isFrontendCard);
  const criteria = [...new Set(frontend.flatMap((c) => c.criteria))];
  const top = Math.max(0, ...cards.map((c) => c.priority));
  return {
    id: SETUP_CARD_ID,
    title: "Set up Sunset UI: install the pinned version, .npmrc, CSS imports and provider",
    kind: "setup",
    criteria: criteria.length > 0 ? criteria : [spec.criteria[0]?.id ?? "AC-1"],
    layers: [],
    allowedFiles: [
      "package.json",
      lock,
      ".npmrc",
      entry,
      ...(testConfigs.length > 0 ? testConfigs : ["vitest.config.ts"]),
    ],
    targetSymbols: [],
    ruleIds: [],
    testCommand: view.testCommand,
    dependsOn: [],
    priority: top + 100,
    contextTier: "S",
  };
}

function toCard(planned: z.infer<typeof PlannedCardSchema>, view: RepoView): Card {
  const { nearestPattern, testCommand, sunsetComponents, ...rest } = planned;
  return {
    ...rest,
    ...(nearestPattern === undefined || nearestPattern.trim() === ""
      ? {}
      : { nearestPattern: nearestPattern.trim().replace(/\\/g, "/") }),
    ...(sunsetComponents === undefined ? {} : { sunsetComponents }),
    testCommand: testCommand === undefined || testCommand.trim() === "" ? view.testCommand : testCommand,
  };
}

const CREATE_OR_EDIT = /\b(create|add|new|edit|update)\b/i;
const MULTI_STEP = /multi[\s-]?step|wizard/i;

/** The checks code can do on a planner's cards (nearest pattern, components, overlay, slices, sign-in). */
export function cardProblems(
  cards: readonly Card[],
  spec: SpecDoc,
  view: RepoView,
  options: PlanOptions,
): PlanProblem[] {
  const problems: PlanProblem[] = [];
  const sunsetOn = options.services.sunset === "on";
  const known = options.sunset?.components ?? [];

  for (const card of cards) {
    const parsed = CardSchema.safeParse(card);
    if (!parsed.success) {
      problems.push({
        kind: "card",
        cardId: card.id,
        message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      });
    }
    if (card.kind === "setup") continue;

    // nearest pattern: exists, and is the same kind as the card's target
    const kindExists = view.files.some((f) => {
      const layer = fileLayer(f);
      return layer !== undefined && card.layers.includes(layer);
    });
    if (card.nearestPattern === undefined) {
      if (kindExists)
        problems.push({
          kind: "pattern",
          cardId: card.id,
          message: `${card.id} has no nearestPattern, but the repo has files of its kind.`,
        });
    } else if (!view.has(card.nearestPattern)) {
      problems.push({
        kind: "pattern",
        cardId: card.id,
        message: `${card.id}: nearestPattern ${card.nearestPattern} does not exist in the repo. Pick a file from the repo view.`,
      });
    } else {
      const layer = fileLayer(card.nearestPattern);
      if (layer !== undefined && card.layers.length > 0 && !card.layers.includes(layer)) {
        problems.push({
          kind: "pattern",
          cardId: card.id,
          message: `${card.id}: nearestPattern ${card.nearestPattern} is a ${layer} file, but the card's layers are ${card.layers.join(", ")}. Pick a file of the same kind.`,
        });
      }
    }

    if (sunsetOn && isFrontendCard(card)) {
      const names = card.sunsetComponents ?? [];
      if (names.length === 0) {
        problems.push({
          kind: "components",
          cardId: card.id,
          message: `${card.id} is a frontend card but names no sunsetComponents.`,
        });
      } else if (known.length > 0) {
        const bad = names.filter((n) => !known.includes(n) && n !== AUTH_SPLIT_COMPONENT);
        if (bad.length > 0)
          problems.push({
            kind: "components",
            cardId: card.id,
            message: `${card.id}: ${bad.join(", ")} is not in agents/components/index.md. Use only names from the index.`,
          });
      }
      // UI-09: the overlay choice is part of the title
      const title = card.title;
      if (card.layers.includes("form") || MULTI_STEP.test(title)) {
        if (MULTI_STEP.test(title)) {
          if (
            !/own page/i.test(title) ||
            /\b(Sheet|Dialog)\b/i.test(title.replace(/not\s+(in\s+)?(a\s+)?(Sheet|Dialog)/gi, ""))
          ) {
            problems.push({
              kind: "overlay",
              cardId: card.id,
              message: `${card.id} is a multi-step form: it gets its own page (UI-09). Say "on its own page" in the title and use no Dialog or Sheet.`,
            });
          }
        } else if (CREATE_OR_EDIT.test(title)) {
          if (/\bSheet\b/i.test(title) || !/\b(Dialog|own page)\b/i.test(title)) {
            problems.push({
              kind: "overlay",
              cardId: card.id,
              message: `${card.id} is a create or edit form: UI-09 says a one-step form goes in a Dialog, never a Sheet. Write "in Dialog" in the title.`,
            });
          }
        }
      }
    }
  }

  // thin slice first (idea 8)
  const hasUi = spec.uiStates.length > 0;
  const isSlice = (c: Card): boolean =>
    c.layers.includes("route") && (!hasUi || c.layers.some((l) => ["page", "form", "table"].includes(l)));
  for (const ac of spec.criteria) {
    const serving = cards.filter((c) => c.kind === "build" && c.criteria.includes(ac.id));
    if (serving.length === 0) continue;
    const slices = serving.filter(isSlice);
    const depth = serving.filter((c) => !isSlice(c));
    if (slices.length === 0) {
      problems.push({
        kind: "slice",
        criterion: ac.id,
        message: `${ac.id} has no thin end-to-end slice (a card with a route${hasUi ? " and a page" : ""}).`,
      });
      continue;
    }
    const lowestSlice = Math.min(...slices.map((c) => c.priority));
    const topDepth = Math.max(...depth.map((c) => c.priority), Number.NEGATIVE_INFINITY);
    if (topDepth >= lowestSlice) {
      problems.push({
        kind: "slice",
        criterion: ac.id,
        message: `${ac.id}: the thin slice must have a higher priority than every depth card (a higher number runs first).`,
      });
    }
  }

  if (needsSignInCard(spec, options.services) && !cards.some(isSignInCard)) {
    problems.push({
      kind: "card",
      message:
        "The spec needs login but the plan has no sign-in page card (a page card with sign-in in its title).",
    });
  }
  return problems;
}

export interface PlannedResult {
  cards: Card[];
  problems: PlanProblem[];
  model: string;
}

/** One planner call plus the mechanical fix-ups and code checks. */
export async function planCards(
  ctx: AgentContext,
  spec: SpecDoc,
  view: RepoView,
  options: PlanOptions,
): Promise<PlannedResult> {
  const sunsetOn = options.services.sunset === "on";
  const result = await withModelRetry(
    () =>
      ctx.router.call({
        pool: PLANNER_POOL,
        station: "plan",
        schema: PlanOutputSchema,
        messages: [
          { role: "system", content: plannerSystemPrompt(options.services, spec.api.needsLogin) },
          {
            role: "user",
            content: [
              section("SPEC", renderSpecMd(spec)),
              section("REPO VIEW", renderRepoView(view)),
              ...(options.repoMap ? [section("REPO MAP", options.repoMap)] : []),
              ...(sunsetOn ? [section("COMPONENT INDEX", options.sunset?.indexText ?? "")] : []),
              ...(options.problems && options.problems.length > 0
                ? [
                    section(
                      "PROBLEMS",
                      `Your last plan had these problems. Fix them all:\n${problemLines(options.problems)
                        .map((l) => `- ${l}`)
                        .join("\n")}`,
                    ),
                  ]
                : []),
            ].join("\n\n"),
          },
        ],
      }),
    { label: "planner", station: "plan" },
  );

  let cards = result.output.cards.map((c) => toCard(c, view));
  const addSetup = wantsSetup(options) && cards.some(isFrontendCard);
  if (addSetup) cards = cards.filter((c) => c.kind !== "setup");

  // the sign-in card gets the AUTH rules and the AuthSplit reference (UI-21)
  if (needsSignInCard(spec, options.services)) {
    cards = cards.map((c) =>
      isSignInCard(c)
        ? {
            ...c,
            ruleIds: [...new Set([...c.ruleIds, ...AUTH_RULE_IDS, ...(sunsetOn ? ["UI-21"] : [])])],
            ...(sunsetOn
              ? { sunsetComponents: [...new Set([...(c.sunsetComponents ?? []), AUTH_SPLIT_COMPONENT])] }
              : {}),
          }
        : c,
    );
  }

  if (addSetup) {
    const setup = setupCard(cards, view, spec);
    cards = [
      setup,
      ...cards.map((c) =>
        isFrontendCard(c) && !c.dependsOn.includes(setup.id)
          ? { ...c, dependsOn: [...c.dependsOn, setup.id] }
          : c,
      ),
    ];
  }

  const problems = cardProblems(cards, spec, view, options);
  ctx.store?.writeEnvelope({
    agent: "planner",
    model: result.model,
    station: "plan",
    status: problems.length === 0 ? "done" : "failed",
    why: `Planned ${String(cards.length)} cards for ${String(spec.criteria.length)} criteria; ${String(problems.length)} code-check problem(s).`,
    evidence: { files: [] },
    payload: { cards, problems },
  });
  return { cards, problems, model: result.model };
}

export interface PlanStationDeps {
  router: AgentContext["router"];
  /** Sunset docs for the planner. Default: read them from the target or the factory cache. */
  sunset?: (target: string) => SunsetPlanInfo;
}

/** `<run>/plan/coverage.json`: AC-n -> problem sentences and AC-n -> cards. */
export function coverageMap(
  spec: SpecDoc,
  cards: readonly Card[],
  problem: string | undefined,
): Record<string, { sentences: string[]; cards: string[] }> {
  const sentences = problem === undefined ? [] : sentenceMap(problem, spec.criteria);
  return Object.fromEntries(
    spec.criteria.map((ac) => [
      ac.id,
      {
        sentences: sentences.filter((s) => s.criteria.includes(ac.id)).map((s) => s.sentence),
        cards: cards.filter((c) => c.criteria.includes(ac.id)).map((c) => c.id),
      },
    ]),
  );
}

export function createPlanStation(deps: PlanStationDeps): Station {
  return {
    name: "plan",
    async run(ctx: RunContext): Promise<StationResult> {
      const agent: AgentContext = { router: deps.router, store: ctx.store };
      const blocked = (why: string, payload: unknown = { reason: why }): StationResult => {
        ctx.store.writeEnvelope({
          agent: "plan-station",
          model: "none",
          station: "plan",
          status: "blocked",
          why: why.slice(0, 300),
          evidence: { files: [] },
          payload,
        });
        return { ok: false, note: why };
      };
      let spec: SpecDoc;
      try {
        spec = parseSpecMd(readFileSync(path.join(ctx.store.dir, "SPEC.md"), "utf8"));
      } catch (error) {
        return blocked(`Cannot read SPEC.md: ${error instanceof Error ? error.message : String(error)}`);
      }
      let problemText: string | undefined;
      try {
        problemText = readFileSync(path.join(ctx.store.dir, PROBLEM_FILE), "utf8");
      } catch {
        problemText = undefined;
      }

      const services = resolveServices(ctx.config);
      const view = repoView(ctx.store.target);
      // Runs created before preflight saved map.md can still resume from their file listing.
      const mapFile = path.join(ctx.store.dir, "map.md");
      const repoMap = existsSync(mapFile)
        ? truncate(readFileSync(mapFile, "utf8"), { dir: path.join(ctx.store.dir, "logs"), head: 120 }).text
        : undefined;
      const sunset = services.sunset === "on" ? (deps.sunset ?? loadSunsetInfo)(ctx.store.target) : undefined;
      const checkOptions: CheckOptions = {
        budgetTokens: Math.floor(deps.router.poolContext("code-S") * CARD_BUDGET_SHARE),
        fileTokens: (file) => {
          const size = view.size(file);
          return size === undefined ? undefined : Math.ceil(size / 4);
        },
        services,
        setupNeeded: false,
      };

      try {
        let problems: PlanProblem[] = [];
        let cards: Card[] = [];
        // Re-plan with the checker's problems while it keeps getting better: free planners often
        // fix most problems per round but leave a different one (rehearsal 2026-12-12: 4 -> 1, 5 -> 1).
        let attempts = 0;
        let previous = Number.POSITIVE_INFINITY;
        for (let attempt = 1; attempt <= MAX_PLAN_ATTEMPTS; attempt++) {
          attempts = attempt;
          const planned = await planCards(agent, spec, view, {
            services,
            sunset,
            ...(repoMap === undefined ? {} : { repoMap }),
            ...(attempt > 1 ? { problems } : {}),
          });
          cards = planned.cards;
          const options: CheckOptions = {
            ...checkOptions,
            setupNeeded: wantsSetup({ services, sunset }) && cards.some(isFrontendCard),
          };
          // The model checker only runs once the code checks are clean.
          const checked =
            planned.problems.length > 0
              ? { problems: checkPlan(cards, spec, options) }
              : await planChecker(agent, cards, spec, options);
          problems = [...planned.problems, ...checked.problems];
          // Only style (soft) problems left: accept the plan now; a re-plan is another slow model call.
          if (hardProblems(problems).length === 0) break;
          // A few hard problems left: plan repair fixes them in code (drop made-up criteria and ids, attach
          // uncovered criteria, serialise overlaps); a re-plan is another slow model call. Speed first.
          if (hardProblems(problems).length <= Math.max(0, Number(process.env["FACTORY_PLAN_REPAIR_MAX"] ?? 3) || 0)) break;
          ctx.events.append({
            runId: ctx.store.runId,
            station: "plan",
            type: "plan.rejected",
            data: { attempt, problems: problemLines(problems) },
          });
          // A re-plan that did not reduce the problems will not converge: stop (after the first re-plan).
          if (attempt >= 2 && problems.length >= previous) break;
          previous = problems.length;
        }
        // Every problem goes back to the planner as a hint, but when the re-plans are used up only the hard
        // ones block the run; style problems become warnings (see SOFT_PROBLEM_KINDS).
        let hard = hardProblems(problems);
        if (hard.length > 0) {
          // Rules can fix overlaps (serialise the cards) and unknown ids (drop them): repair in code, no
          // extra model call, and keep only what the repair could not fix.
          const repaired = repairPlan(cards, spec);
          const recheck = checkPlan(repaired, spec, {
            ...checkOptions,
            setupNeeded: wantsSetup({ services, sunset }) && repaired.some(isFrontendCard),
          });
          if (hardProblems(recheck).length < hard.length) {
            cards = repaired;
            problems = recheck;
            hard = hardProblems(recheck);
            ctx.events.append({
              runId: ctx.store.runId,
              station: "plan",
              type: "plan.repaired",
              data: { left: problemLines(hard) },
            });
          }
        }
        if (hard.length > 0) {
          const replans = attempts - 1;
          return blocked(
            `The plan still has ${String(hard.length)} problem(s) after ${String(replans)} re-plan${replans === 1 ? "" : "s"}.`,
            {
              problems: problemLines(hard),
            },
          );
        }
        const warnings = softProblems(problems);
        if (warnings.length > 0) {
          ctx.store.writeText("plan/warnings.json", `${JSON.stringify(problemLines(warnings), null, 2)}\n`);
          ctx.events.append({
            runId: ctx.store.runId,
            station: "plan",
            type: "plan.warnings",
            data: { problems: problemLines(warnings) },
          });
        }
        for (const card of cards) ctx.store.writeCard(card);
        ctx.store.writeText(
          "plan/coverage.json",
          `${JSON.stringify(
            {
              sentences: problemText === undefined ? [] : problemSentences(problemText).map((s) => s.text),
              criteria: coverageMap(spec, cards, problemText),
            },
            null,
            2,
          )}\n`,
        );
        ctx.events.append({
          runId: ctx.store.runId,
          station: "plan",
          type: "plan.written",
          data: { cards: cards.length },
        });
        return {
          ok: true,
          note: `${String(cards.length)} cards written${warnings.length > 0 ? `, ${String(warnings.length)} warning(s)` : ""}.`,
        };
      } catch (error) {
        if (error instanceof NoModelAvailable || error instanceof SchemaError) return blocked(error.message);
        throw error;
      }
    },
  };
}
