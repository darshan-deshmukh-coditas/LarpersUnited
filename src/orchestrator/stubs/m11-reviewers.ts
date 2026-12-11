/**
 * STUB(M11): replace when M11 (reviewers) merges.
 *
 * Matches `src/agents/reviewers/acceptance.ts` (`createAcceptanceStation`, `AcceptanceResult`) and
 * `installReviewer` on branch `m11-reviewers`. The stub acceptance reviewer passes every criterion
 * unless a test injects gaps; gaps become fix cards through the fixer, like the real one.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseSpecMd, type SpecDoc } from "../../agents/spec-doc.js";
import type { Fixer } from "../../agents/fixer.js";
import type { Card } from "../../core/schemas.js";
import type { RunContext, Station, StationResult } from "../../core/station.js";
import { setHook } from "../hooks.js";

/** STUB(M11): the real `Gap` comes from `AcceptanceOutputSchema`. */
export interface Gap {
  criterion: string;
  reason: string;
}

export interface AcceptanceResult extends StationResult {
  pass: boolean;
  gaps: Gap[];
  cards: Card[];
}

export interface AcceptanceStation extends Station {
  run(ctx: RunContext): Promise<AcceptanceResult>;
}

export interface AcceptanceDeps {
  fixer: Pick<Fixer, "fromFailures">;
  /** STUB(M11): what the reviewer finds. Default: no gaps. */
  gaps?: (ctx: RunContext, round: number) => Gap[] | Promise<Gap[]>;
}

export const ACCEPTANCE_FILE = "review/acceptance.json";

/** STUB(M11): `createAcceptanceStation` from `src/agents/reviewers/acceptance.ts`. */
export function createAcceptanceStation(deps: AcceptanceDeps): AcceptanceStation {
  let round = 0;
  return {
    name: "review",
    async run(ctx: RunContext): Promise<AcceptanceResult> {
      round += 1;
      let spec: SpecDoc;
      try {
        spec = parseSpecMd(readFileSync(path.join(ctx.store.dir, "SPEC.md"), "utf8"));
      } catch (error) {
        const note = `Acceptance needs SPEC.md: ${error instanceof Error ? error.message : String(error)}`;
        return { ok: false, note, pass: false, gaps: [], cards: [] };
      }
      const gaps = (await deps.gaps?.(ctx, round)) ?? [];
      const cards =
        gaps.length === 0
          ? []
          : await deps.fixer.fromFailures(
              gaps.map((g) => ({
                testName: `acceptance ${g.criterion}`,
                message: g.reason,
                criteria: [g.criterion],
              })),
              spec,
            );
      ctx.store.writeText(
        ACCEPTANCE_FILE,
        `${JSON.stringify({ stub: "M11", pass: gaps.length === 0, gaps }, null, 2)}\n`,
      );
      ctx.events.append({
        runId: ctx.store.runId,
        station: "review",
        type: gaps.length === 0 ? "acceptance.pass" : "acceptance.gaps",
        data: { gaps: gaps.length, cards: cards.map((c) => c.id) },
      });
      return { ok: true, pass: gaps.length === 0, gaps, cards, note: "acceptance (M11 stub)" };
    },
  };
}

export interface ReviewerInstall {
  /** `reviewers.ui.enabled` (cut-2). */
  ui: boolean;
}

/** Which reviewers the stub installed, for the station list and tests. */
export const installed: { reviewers: string[] } = { reviewers: [] };

/** STUB(M11): `installReviewer(deps)` registers `reviewCard` as `hooks.review`. The stub approves. */
export function installReviewer(options: ReviewerInstall): string[] {
  installed.reviewers = ["standards", "security", "tests", ...(options.ui ? ["ui"] : [])];
  setHook("review", () => Promise.resolve({ approved: true, note: "stub reviewer (M11 not merged)" }));
  return installed.reviewers;
}
