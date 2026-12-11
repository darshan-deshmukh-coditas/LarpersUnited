/**
 * The deploy station (M12.05, spec §2 station 9, §8 Deploy): tag the baseline as good build 0,
 * build the run branch the target's own way, start it as a second local instance on the preview
 * port, smoke it, then promote and tag it `factory/good/<runId>/<n>`.
 *
 * A failed build or smoke test is not promoted: the preview goes back to the last good tag and a
 * fix card is queued (rollback). Production Potato credentials stop the station with a
 * missing-secret question (AUTH-09).
 */
import { randomBytes } from "node:crypto";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import type { RunContext, Station, StationResult } from "../core/station.js";
import { readBaselineFile } from "./merge-gate.js";
import {
  ensureBaseTag,
  previewEnv,
  runTip,
  startPreview,
  stopPreview,
  tagNextGood,
  writePreview,
} from "./preview.js";
import { rollback, type RollbackDeps, type RollbackResult } from "./rollback.js";
import { keyJourneys, smoke, type SmokeOptions } from "./smoke.js";
import type { SmokeResult } from "./types.js";

/** STUB (M09): the rules registry writes this file; `keyJourneys` reads it if it is there. */
export const JOURNEYS_MD = path.join(FACTORY_ROOT, "rules", "coditas", "JOURNEYS.md");

export interface DeployDeps extends RollbackDeps {
  /** Swap the smoke test (unit tests). */
  smoke?: (url: string, options: SmokeOptions) => Promise<SmokeResult>;
  /** Default `rules/coditas/JOURNEYS.md`. */
  journeysMd?: string;
}

export interface DeployResult extends StationResult {
  promotedTag?: string;
  smoke?: SmokeResult;
  rolledBack?: RollbackResult;
}

export interface DeployStation extends Station {
  run(ctx: RunContext): Promise<DeployResult>;
}

export function createDeployStation(deps: DeployDeps): DeployStation {
  return {
    name: "deploy",
    async run(ctx: RunContext): Promise<DeployResult> {
      const { store } = ctx;
      const emit = (type: string, data: unknown): void => {
        ctx.events.append({ runId: store.runId, station: "deploy", type, data });
      };

      const env = previewEnv(ctx, deps);
      if (!env.ok) {
        store.updateState((s) => ({
          ...s,
          questions: [
            ...s.questions,
            {
              id: `q-deploy-${randomBytes(3).toString("hex")}`,
              station: "deploy",
              reason: "missing-secret",
              text: env.question,
              askedAt: ctx.clock.now().toISOString(),
            },
          ],
        }));
        emit("deploy.blocked", { question: env.question });
        return { ok: false, note: env.question };
      }

      const baseline = readBaselineFile(store);
      const baseTag = await ensureBaseTag(store, baseline.commit);
      const tip = await runTip(store);
      emit("deploy.start", {
        commit: tip,
        baseTag,
        target: ctx.config.factory.release.target.kind,
        potato: env.note,
      });

      await stopPreview(ctx);
      const release = ctx.config.factory.release;
      let reason: string | undefined;
      let checked: SmokeResult | undefined;
      try {
        const record = await startPreview(ctx, tip, env.env, deps);
        emit("deploy.preview_started", { url: record.url, commit: record.commit });
        const journeys = keyJourneys(record.dir, release.journeys, deps.journeysMd ?? JOURNEYS_MD);
        checked = await (deps.smoke ?? smoke)(record.url, {
          healthPath: release.healthPath,
          pages: release.pages,
          journeys,
          runDir: store.dir,
        });
        emit("deploy.smoke", checked);
        if (checked.ok) {
          const tag = await tagNextGood(store, tip);
          writePreview(store, { ...record, tag });
          emit("deploy.promoted", { tag, commit: tip, url: record.url });
          return {
            ok: true,
            promotedTag: tag,
            smoke: checked,
            note: `Promoted ${tip.slice(0, 8)} as ${tag}.`,
          };
        }
        reason = checked.checks
          .filter((check) => !check.ok)
          .map((check) => `${check.name}: ${check.detail ?? "failed"}`)
          .join("\n");
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }

      emit("deploy.failed", { commit: tip, reason });
      const rolledBack = await rollback(ctx, reason, deps, "deploy");
      return {
        ok: false,
        next: "build",
        ...(checked === undefined ? {} : { smoke: checked }),
        rolledBack,
        note: `Deploy of ${tip.slice(0, 8)} failed; rolled back to ${rolledBack.restoredTag}, ${String(rolledBack.cards.length)} fix card(s) queued.`,
      };
    },
  };
}
