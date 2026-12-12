/**
 * The acceptance reviewer (M11.09, spec §2 station 7, §0 "Built the right thing").
 *
 * Once the run is integrated, one Think-L model from a family other than the coder's reads the
 * SPEC.md criteria verbatim, a summary of the final diff and the integration test report, and answers
 * pass or a list of gaps keyed by criterion id. Gaps go to `fixer.fromFailures` and become fix cards;
 * the pipeline then goes back to `build`. `<run>/review/acceptance.json` is written every time.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { mask } from "../../context/truncate.js";
import { EnvelopeSchema, type Card, type Envelope } from "../../core/schemas.js";
import type { RunContext, Station, StationResult } from "../../core/station.js";
import { BaselineSchema } from "../../gates/baseline-schema.js";
import { git, headOf, runBranch } from "../../orchestrator/git.js";
import type { ChatMessage } from "../../router/capabilities.js";
import { NoModelAvailable, SchemaError, type Router } from "../../router/router.js";
import type { Failure, Fixer } from "../fixer.js";
import { section } from "../prompts.js";
import { parseSpecMd, type SpecDoc } from "../spec-doc.js";
import { reviewerSystem, splitPatch } from "./runner.js";
import { NoReviewerModel, pickReviewerModel, REVIEWER_POOLS, type PickReviewerOptions } from "./select.js";
import { withModelRetry } from "../../router/retry.js";

export const ACCEPTANCE_FILE = "review/acceptance.json";
export const ACCEPTANCE_AGENT = "acceptance-reviewer";

/** What the acceptance model returns. */
export const AcceptanceOutputSchema = z.object({
  pass: z.boolean(),
  why: z.string().min(1),
  gaps: z
    .array(
      z.object({
        criterion: z.string().min(1),
        message: z.string().min(1),
        file: z.string().min(1).optional(),
        line: z.number().int().positive().optional(),
      }),
    )
    .default([]),
});
export type AcceptanceOutput = z.infer<typeof AcceptanceOutputSchema>;
export type Gap = AcceptanceOutput["gaps"][number];

export interface DiffSummaryOptions {
  /** Files listed at most. Default 200. */
  maxFiles?: number;
  /** Added lines shown per file. Default 40. */
  maxLinesPerFile?: number;
  /** Characters of the whole summary at most. Default 16 000. */
  maxChars?: number;
}

/**
 * The final diff as the acceptance reviewer sees it: one line per changed file with its added and
 * removed line counts, then the added lines of each file, cut per file and in total.
 */
export function summarizeDiff(patch: string, options: DiffSummaryOptions = {}): string {
  const maxFiles = options.maxFiles ?? 200;
  const maxLines = options.maxLinesPerFile ?? 40;
  const maxChars = options.maxChars ?? 16_000;
  const files = [...splitPatch(patch)].map(([file, block]) => {
    const lines = block.split(/\r?\n/);
    const added = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
    const removed = lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
    return { file, added, removed };
  });
  if (files.length === 0) return "";
  const shown = files.slice(0, maxFiles);
  const list = shown.map((f) => `- ${f.file} (+${String(f.added.length)} -${String(f.removed)})`);
  if (files.length > shown.length) list.push(`- ... ${String(files.length - shown.length)} more file(s)`);
  const excerpts = shown
    .filter((f) => f.added.length > 0)
    .map((f) => {
      const kept = f.added.slice(0, maxLines);
      const cut = f.added.length - kept.length;
      return [
        `### ${f.file}`,
        ...kept,
        ...(cut > 0 ? [`[... ${String(cut)} more added line(s) cut]`] : []),
      ].join("\n");
    });
  const text = mask(["Files changed:", ...list, "", "Added lines:", ...excerpts].join("\n"));
  return text.length > maxChars
    ? `${text.slice(0, maxChars)}\n[... summary cut at ${String(maxChars)} chars]`
    : text;
}

export interface AcceptanceInput {
  spec: Pick<SpecDoc, "criteria">;
  /** `summarizeDiff` of the final diff. */
  diffSummary: string;
  /** The integration test report, as text. */
  report: string;
}

export function acceptancePrompt(input: AcceptanceInput): { messages: ChatMessage[] } {
  const user = [
    section("CRITERIA", input.spec.criteria.map((c) => `${c.id}: ${c.text}`).join("\n")),
    section("FINAL DIFF", input.diffSummary),
    section("INTEGRATION REPORT", input.report),
  ].join("\n\n");
  return {
    messages: [
      { role: "system", content: reviewerSystem("acceptance") },
      { role: "user", content: user },
    ],
  };
}

/** A gap as the fixer sees it: a failure tied to its criterion. */
export function gapToFailure(gap: Gap, spec: Pick<SpecDoc, "criteria">): Failure {
  const text = spec.criteria.find((c) => c.id === gap.criterion)?.text;
  return {
    testName: `acceptance: ${gap.criterion} not met`,
    message: [text === undefined ? gap.criterion : `${gap.criterion}: ${text}`, gap.message].join("\n"),
    ...(gap.file === undefined ? {} : { file: gap.file }),
    ...(gap.line === undefined ? {} : { line: gap.line }),
    criteria: [gap.criterion],
  };
}

/** The final diff: base commit (from `baseline.json`) to the run branch tip, or HEAD. */
export async function defaultReadDiff(ctx: RunContext): Promise<string> {
  const target = ctx.store.target;
  let base: string;
  try {
    base = BaselineSchema.parse(
      JSON.parse(readFileSync(path.join(ctx.store.dir, "baseline.json"), "utf8")),
    ).commit;
  } catch {
    return "";
  }
  let tip: string;
  try {
    tip = await headOf(target, `refs/heads/${runBranch(ctx.store.runId)}`);
  } catch {
    tip = (await git(target, ["rev-parse", "HEAD"])).trim();
  }
  if (base === "" || base === tip) return "";
  return git(target, ["diff", "--no-color", "-M", base, tip]);
}

/** The integration report: the newest `integration.*` events of the run, as JSON lines. */
export function defaultReadReport(ctx: RunContext): string {
  const events = ctx.events.tail(2000).filter((e) => e.type.startsWith("integration."));
  const lastResult = events.map((e) => e.type).lastIndexOf("integration.result");
  const recent =
    lastResult === -1 ? events.slice(-10) : events.slice(Math.max(0, lastResult - 9), lastResult + 1);
  return recent.map((e) => `${e.type} ${JSON.stringify(e.data)}`).join("\n");
}

export interface AcceptanceDeps {
  router: Router;
  fixer: Pick<Fixer, "fromFailures">;
  /**
   * The coder's model ref, or every coder model ref (e.g. the `code-S` pool). The reviewer runs on a
   * family none of them has.
   */
  coderModel: string | readonly string[];
  /** The final diff as a unified patch. Default: `baseline.json` commit to the run branch tip. */
  readDiff?: (ctx: RunContext) => string | Promise<string>;
  /** The integration test report as text. Default: the newest `integration.*` events. */
  readReport?: (ctx: RunContext) => string | Promise<string>;
  diffSummary?: DiffSummaryOptions;
  /** Waiting for a model outside the coder's family (single coder model only). */
  pick?: Omit<PickReviewerOptions, "events" | "runId" | "cardId">;
}

export interface AcceptanceResult extends StationResult {
  pass: boolean;
  gaps: Gap[];
  /** Fix cards written for the gaps. */
  cards: Card[];
}

export interface AcceptanceStation extends Station {
  run(ctx: RunContext): Promise<AcceptanceResult>;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function createAcceptanceStation(deps: AcceptanceDeps): AcceptanceStation {
  return {
    name: "review",
    async run(ctx: RunContext): Promise<AcceptanceResult> {
      const { store } = ctx;
      const runId = store.runId;
      const { router } = deps;
      const pool = REVIEWER_POOLS.acceptance;
      const emit = (type: string, data: unknown): void => {
        ctx.events.append({ runId, station: "review", type, data });
      };
      const write = (envelope: Envelope): void => {
        const valid = EnvelopeSchema.parse({ ...envelope, why: envelope.why.slice(0, 300) });
        store.writeText(ACCEPTANCE_FILE, `${JSON.stringify(valid, null, 2)}\n`);
      };
      const blocked = (why: string): AcceptanceResult => {
        write({
          agent: ACCEPTANCE_AGENT,
          model: "none",
          station: "review",
          status: "blocked",
          why,
          evidence: { files: [] },
          payload: { reason: why },
        });
        emit("acceptance.blocked", { why });
        return { ok: false, note: why, pass: false, gaps: [], cards: [] };
      };

      let spec: SpecDoc;
      try {
        spec = parseSpecMd(readFileSync(path.join(store.dir, "SPEC.md"), "utf8"));
      } catch (error) {
        return blocked(`Acceptance needs SPEC.md: ${errorText(error)}`);
      }

      const coders = typeof deps.coderModel === "string" ? [deps.coderModel] : [...deps.coderModel];
      const families = [...new Set(coders.map((ref) => router.family(ref)))];
      const [onlyCoder] = coders;
      try {
        if (coders.length === 1 && onlyCoder !== undefined) {
          await pickReviewerModel(router, "acceptance", onlyCoder, {
            ...deps.pick,
            events: ctx.events,
            runId,
          });
        } else if (router.pick(pool, { notFamily: families }) === null) {
          return blocked(`No ${pool} model outside the coder families (${families.join(", ")})`);
        }
      } catch (error) {
        if (error instanceof NoReviewerModel) return blocked(error.message);
        throw error;
      }

      const patch = await (deps.readDiff ?? defaultReadDiff)(ctx);
      const diffSummary = summarizeDiff(patch, deps.diffSummary);
      const report = await (deps.readReport ?? defaultReadReport)(ctx);
      const changed = [...splitPatch(patch).keys()];

      let model: string;
      let output: AcceptanceOutput;
      try {
        const result = await withModelRetry(
          () =>
            router.call({
              pool,
              station: "review",
              notFamily: families,
              schema: AcceptanceOutputSchema,
              messages: acceptancePrompt({ spec, diffSummary, report }).messages,
            }),
          { label: "acceptance", station: "review" },
        );
        model = result.model;
        output = result.output;
      } catch (error) {
        if (error instanceof NoModelAvailable || error instanceof SchemaError) return blocked(error.message);
        throw error;
      }

      // Only gaps on real criteria count; a gap list decides the verdict, not the model's `pass` flag.
      const known = new Set(spec.criteria.map((c) => c.id));
      const gaps = output.gaps.filter((g) => known.has(g.criterion));
      const dropped = output.gaps.length - gaps.length;
      if (dropped > 0) emit("acceptance.gaps_dropped", { count: dropped, why: "unknown criterion id" });
      const pass = gaps.length === 0;

      if (pass) {
        write({
          agent: ACCEPTANCE_AGENT,
          model,
          station: "review",
          status: "done",
          why: output.why,
          evidence: { files: changed },
          payload: { pass: true, gaps: [], modelSaidPass: output.pass },
        });
        emit("acceptance.pass", { model, criteria: spec.criteria.length });
        return {
          ok: true,
          note: `Acceptance passed: all ${String(spec.criteria.length)} criteria covered.`,
          pass: true,
          gaps: [],
          cards: [],
        };
      }

      const cards = await deps.fixer.fromFailures(
        gaps.map((gap) => gapToFailure(gap, spec)),
        spec,
      );
      const written = uniqueIds(cards, new Set(Object.keys(store.loadState().cards)));
      for (const card of written) {
        store.writeCard(card);
        store.updateState((s) => ({
          ...s,
          cards: { ...s.cards, [card.id]: { status: "queued", attempts: 0 } },
        }));
        emit("fix.created", { cardId: card.id, criteria: card.criteria, title: card.title });
      }
      write({
        agent: ACCEPTANCE_AGENT,
        model,
        station: "review",
        status: "failed",
        why: output.why,
        evidence: { files: changed },
        payload: { pass: false, gaps, fixCards: written.map((c) => c.id) },
      });
      emit("acceptance.gaps", { model, criteria: gaps.map((g) => g.criterion), cards: written.length });
      return {
        ok: false,
        next: "build",
        note: `Acceptance found ${String(gaps.length)} gap(s) (${[...new Set(gaps.map((g) => g.criterion))].join(", ")}); ${String(written.length)} fix card(s) queued.`,
        pass: false,
        gaps,
        cards: written,
      };
    },
  };
}

/** Give each card an id the run has not used (a later round can propose the same fix ids). */
function uniqueIds(cards: readonly Card[], used: Set<string>): Card[] {
  return cards.map((card) => {
    let id = card.id;
    for (let n = 2; used.has(id); n++) id = `${card.id}-r${String(n)}`;
    used.add(id);
    return id === card.id ? card : { ...card, id };
  });
}
