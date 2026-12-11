/**
 * The spec station (M07.02-M07.04, spec §2 station 1, §7b).
 *
 * Two writers draft independently, the judge merges them into `SPEC.md`, and code checks that the criteria
 * are verbatim and cover every problem sentence. Nobody answers intake questions: change type, module and
 * part are decided and recorded as assumptions. A behaviour disagreement the repo can't settle becomes one
 * `Question` (case a) and the station carries on.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { RunStore } from "../core/run-store.js";
import type { Envelope, Question } from "../core/schemas.js";
import type { RunContext, Station, StationResult } from "../core/station.js";
import { NoModelAvailable, SchemaError, type Router } from "../router/router.js";
import { loadPrompt, section } from "./prompts.js";
import {
  checkVerbatim,
  normaliseText,
  renderSpecMd,
  SpecDocSchema,
  uncoveredSentences,
  type SpecDoc,
} from "./spec-doc.js";

export const SPEC_POOL = "think-L";
export const PROBLEM_FILE = "PROBLEM.md";

export const DisagreementSchema = z.object({
  topic: z.string().min(1),
  chosen: z.string().default(""),
  rejected: z.string().default(""),
  kind: z.enum(["behaviour", "detail"]).default("detail"),
  repoDefault: z.string().optional(),
});
export type Disagreement = z.infer<typeof DisagreementSchema>;

export const JudgeOutputSchema = z.object({
  spec: SpecDocSchema,
  disagreements: z.array(DisagreementSchema).default([]),
});

export interface AgentContext {
  router: Router;
  /** Where model outputs are saved as envelopes. */
  store?: RunStore;
}

export interface Drafted {
  draft: SpecDoc;
  model: string;
  family: string;
}

/** What is wrong with a spec, as a list a model can act on. */
export function specProblems(problem: string, spec: SpecDoc): string[] {
  return [
    ...checkVerbatim(problem, spec.criteria).map(
      (id) => `${id} is not a verbatim copy of the problem; copy the words exactly.`,
    ),
    ...uncoveredSentences(problem, spec.criteria).map(
      (sentence) => `No criterion covers this problem sentence: "${sentence}"`,
    ),
  ];
}

function save(
  ctx: AgentContext,
  agent: string,
  model: string,
  status: Envelope["status"],
  why: string,
  payload: unknown,
): void {
  ctx.store?.writeEnvelope({
    agent,
    model,
    station: "specify",
    status,
    why: why.slice(0, 300),
    evidence: { files: [] },
    payload,
  });
}

function writerMessages(problem: string, repoSummary: string, standardsIndex: string, problems: string[]) {
  return [
    { role: "system" as const, content: loadPrompt("spec-writer.md") },
    {
      role: "user" as const,
      content: [
        section("PROBLEM", problem),
        section("REPO SUMMARY", repoSummary),
        section("STANDARDS INDEX", standardsIndex),
        ...(problems.length > 0
          ? [section("MISSING", `Your last draft had these problems. Fix them:\n- ${problems.join("\n- ")}`)]
          : []),
      ].join("\n\n"),
    },
  ];
}

export interface DraftOptions {
  standardsIndex?: string;
  /** Another family than this one, so two writers don't share a model. Dropped if none has budget left. */
  notFamily?: string;
  /** Problems from the code checks, for the one re-ask. */
  problems?: string[];
  agent?: string;
}

/** One spec writer call. */
export async function draftSpec(
  ctx: AgentContext,
  problem: string,
  repoSummary: string,
  options: DraftOptions = {},
): Promise<Drafted> {
  const messages = writerMessages(problem, repoSummary, options.standardsIndex ?? "", options.problems ?? []);
  const base = { pool: SPEC_POOL, station: "specify" as const, messages, schema: SpecDocSchema };
  let result;
  try {
    result = await ctx.router.call({
      ...base,
      ...(options.notFamily === undefined ? {} : { notFamily: options.notFamily }),
    });
  } catch (error) {
    if (options.notFamily === undefined || !(error instanceof NoModelAvailable)) throw error;
    result = await ctx.router.call(base);
  }
  const draft = result.output;
  save(
    ctx,
    options.agent ?? "spec-writer",
    result.model,
    "done",
    `Drafted a spec with ${String(draft.criteria.length)} criteria (${draft.changeType}, module ${draft.module}, part ${draft.part}).`,
    draft,
  );
  return { draft, model: result.model, family: result.family };
}

/** The judge: merge the drafts, list disagreements. `problems` is set on the one re-ask. */
export async function judgeSpec(
  ctx: AgentContext,
  problem: string,
  drafts: readonly SpecDoc[],
  repoSummary = "",
  problems: string[] = [],
): Promise<{ spec: SpecDoc; disagreements: Disagreement[]; model: string }> {
  const result = await ctx.router.call({
    pool: SPEC_POOL,
    station: "specify",
    schema: JudgeOutputSchema,
    messages: [
      { role: "system", content: loadPrompt("spec-judge.md") },
      {
        role: "user",
        content: [
          section("PROBLEM", problem),
          section("REPO SUMMARY", repoSummary),
          ...drafts.map((d, i) =>
            section(`DRAFT ${String.fromCharCode(65 + i)}`, JSON.stringify(d, null, 2)),
          ),
          ...(problems.length > 0
            ? [
                section(
                  "MISSING",
                  `Your last answer had these problems. Fix them:\n- ${problems.join("\n- ")}`,
                ),
              ]
            : []),
        ].join("\n\n"),
      },
    ],
  });
  const { spec, disagreements } = result.output;
  save(
    ctx,
    "spec-judge",
    result.model,
    "done",
    `Merged ${String(drafts.length)} drafts into ${String(spec.criteria.length)} criteria; ${String(disagreements.length)} disagreement(s).`,
    result.output,
  );
  return { spec, disagreements, model: result.model };
}

export interface SpecStationDeps {
  router: Router;
  /** A short description of the repo: modules and patterns. Default: empty. */
  repoSummary?: (target: string) => string | Promise<string>;
  standardsIndex?: string;
}

const hasDefault = (repoSummary: string, hint: string | undefined): hint is string =>
  hint !== undefined &&
  normaliseText(hint) !== "" &&
  normaliseText(repoSummary).toLowerCase().includes(normaliseText(hint).toLowerCase());

/** Fill in assumptions for decided intake answers and judge disagreements. Returns the questions to raise. */
function settle(
  spec: SpecDoc,
  disagreements: readonly Disagreement[],
  repoSummary: string,
): { spec: SpecDoc; questions: { text: string }[] } {
  const assumptions = [
    `Change type: ${spec.changeType} (decided by the spec station, not asked).`,
    `Module: ${spec.module} (decided by the spec station, not asked).`,
    `Part name: ${spec.part} (decided by the spec station, not asked).`,
    ...spec.assumptions.filter((a) => !/^(Change type|Module|Part name):/i.test(a)),
  ];
  const openQuestions = [...spec.openQuestions];
  const questions: { text: string }[] = [];
  for (const d of disagreements) {
    if (d.kind === "detail") {
      assumptions.push(`Drafts differed on ${d.topic}: chose "${d.chosen}" over "${d.rejected}".`);
    } else if (hasDefault(repoSummary, d.repoDefault)) {
      assumptions.push(
        `Drafts disagreed on ${d.topic}; followed the repo's existing pattern "${d.repoDefault}" instead of "${d.rejected}".`,
      );
    } else {
      const text = `The drafts disagree on ${d.topic}: "${d.chosen}" or "${d.rejected}"? The repo has no default for this.`;
      questions.push({ text });
      assumptions.push(`Until answered, ${d.topic} follows "${d.chosen}".`);
      openQuestions.push(text);
    }
  }
  return { spec: { ...spec, assumptions, openQuestions }, questions };
}

/** The spec station factory (`specStation` in the plan): `run` reads `<run>/PROBLEM.md`, writes `<run>/SPEC.md`. */
export function createSpecStation(deps: SpecStationDeps): Station {
  return {
    name: "specify",
    async run(ctx: RunContext): Promise<StationResult> {
      const agent: AgentContext = { router: deps.router, store: ctx.store };
      const blocked = (why: string): StationResult => {
        save(agent, "spec-station", "none", "blocked", why, { reason: why });
        return { ok: false, note: why };
      };
      let problem: string;
      try {
        problem = readFileSync(path.join(ctx.store.dir, PROBLEM_FILE), "utf8");
      } catch {
        return blocked(`No ${PROBLEM_FILE} in the run folder.`);
      }
      const repoSummary = (await deps.repoSummary?.(ctx.store.target)) ?? "";
      const standardsIndex = deps.standardsIndex ?? "";
      const council = ctx.config.factory.spec.council;

      try {
        let spec: SpecDoc;
        let disagreements: Disagreement[] = [];
        const first = await draftSpec(agent, problem, repoSummary, { standardsIndex });
        if (council) {
          const second = await draftSpec(agent, problem, repoSummary, {
            standardsIndex,
            notFamily: first.family,
            agent: "spec-writer-2",
          });
          let judged = await judgeSpec(agent, problem, [first.draft, second.draft], repoSummary);
          let problems = specProblems(problem, judged.spec);
          if (problems.length > 0) {
            judged = await judgeSpec(agent, problem, [first.draft, second.draft], repoSummary, problems);
            problems = specProblems(problem, judged.spec);
          }
          if (problems.length > 0)
            return blocked(`The merged spec still has problems: ${problems.join(" ")}`);
          ({ spec, disagreements } = judged);
        } else {
          spec = first.draft;
          const problems = specProblems(problem, spec);
          if (problems.length > 0) {
            spec = (await draftSpec(agent, problem, repoSummary, { standardsIndex, problems })).draft;
            const left = specProblems(problem, spec);
            if (left.length > 0) return blocked(`The spec still has problems: ${left.join(" ")}`);
          }
        }

        const settled = settle(spec, disagreements, repoSummary);
        ctx.store.writeText("SPEC.md", renderSpecMd(settled.spec));
        let n = ctx.store.loadState().questions.length;
        for (const q of settled.questions) {
          n += 1;
          const question: Question = {
            id: `Q-spec-${String(n)}`,
            station: "specify",
            reason: "spec-conflict",
            text: q.text,
            askedAt: ctx.clock.now().toISOString(),
          };
          ctx.store.updateState((s) => ({ ...s, questions: [...s.questions, question] }));
          ctx.events.append({
            runId: ctx.store.runId,
            station: "specify",
            type: "question.asked",
            data: question,
          });
        }
        ctx.events.append({
          runId: ctx.store.runId,
          station: "specify",
          type: "spec.written",
          data: { criteria: settled.spec.criteria.length, questions: settled.questions.length, council },
        });
        return { ok: true, note: `SPEC.md written with ${String(settled.spec.criteria.length)} criteria.` };
      } catch (error) {
        if (error instanceof NoModelAvailable || error instanceof SchemaError) {
          return blocked(error.message);
        }
        throw error;
      }
    },
  };
}
