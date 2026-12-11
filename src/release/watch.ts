/**
 * The watch station (M12.07, cut-6, spec §2 station 10): after promotion, poll the preview's health
 * route and tail its log for a short window. A failed health check or a 5xx rolls back to the last
 * good tag and queues a fix card. The fast pool turns the error text into a short failure note.
 *
 * `release.watch.enabled = false` is cut-6: the station does nothing and emits nothing, so the run
 * goes from promote straight to the report.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { mask } from "../context/truncate.js";
import type { RunContext, Station, StationResult } from "../core/station.js";
import type { Router } from "../router/router.js";
import { readPreview } from "./preview.js";
import { sleep } from "./process.js";
import { rollback as realRollback, type RollbackDeps, type RollbackResult } from "./rollback.js";

/** A log line that reports a server error. */
const LOG_5XX = /\b5\d\d\b/;
const LOG_HTTP = /\b(status|http|GET|POST|PUT|PATCH|DELETE|error)\b/i;

export interface WatchDeps extends RollbackDeps {
  /** For the fast-pool triage. Without it the note is the raw first lines. */
  router?: Pick<Router, "call">;
  /** Overrides `release.watch.windowSeconds` / `pollSeconds`, in ms (tests). */
  windowMs?: number;
  pollMs?: number;
  /** Swap the rollback (tests). */
  rollback?: (ctx: RunContext, reason: string, deps: RollbackDeps, what?: string) => Promise<RollbackResult>;
}

export interface WatchResult extends StationResult {
  /** The failure note, when the window saw a problem. */
  failureNote?: string;
  rolledBack?: RollbackResult;
}

const MAX_NOTE_LINES = 5;

/** Ask the fast pool for a short failure note; fall back to the evidence itself. */
export async function triage(router: Pick<Router, "call"> | undefined, evidence: string): Promise<string> {
  const fallback = evidence
    .split("\n")
    .filter((line) => line.trim() !== "")
    .slice(0, MAX_NOTE_LINES)
    .join("\n");
  if (router === undefined) return mask(fallback);
  try {
    const result = await router.call({
      pool: "fast",
      station: "watch",
      messages: [
        {
          role: "system",
          content:
            "You triage a production error from a watch window. Reply with at most 5 short lines: what failed, " +
            "the first error, and the likely place in the code. No preamble.",
        },
        { role: "user", content: mask(evidence).slice(0, 6_000) },
      ],
    });
    const note = result.output
      .split("\n")
      .filter((line) => line.trim() !== "")
      .slice(0, MAX_NOTE_LINES)
      .join("\n");
    return mask(note === "" ? fallback : note);
  } catch {
    return mask(fallback);
  }
}

/** New log text since `offset`, and the new offset. */
function readFrom(file: string, offset: number): { text: string; offset: number } {
  if (!existsSync(file)) return { text: "", offset };
  const size = statSync(file).size;
  if (size <= offset) return { text: "", offset: size };
  return { text: readFileSync(file).subarray(offset).toString("utf8"), offset: size };
}

export interface WatchStation extends Station {
  run(ctx: RunContext): Promise<WatchResult>;
}

export function createWatchStation(deps: WatchDeps): WatchStation {
  return {
    name: "watch",
    async run(ctx: RunContext): Promise<WatchResult> {
      const settings = ctx.config.factory.release.watch;
      if (!settings.enabled) return { ok: true, note: "Watch window is off (cut-6)." };

      const { store } = ctx;
      const emit = (type: string, data: unknown): void => {
        ctx.events.append({ runId: store.runId, station: "watch", type, data });
      };
      const preview = readPreview(store);
      if (preview === undefined) {
        emit("watch.skipped", { why: "no preview is running" });
        return { ok: false, note: "Nothing to watch: no preview was promoted." };
      }

      const windowMs = deps.windowMs ?? settings.windowSeconds * 1000;
      const pollMs = deps.pollMs ?? settings.pollSeconds * 1000;
      const healthUrl = new URL(ctx.config.factory.release.healthPath, `${preview.url}/`).toString();
      emit("watch.start", { url: preview.url, windowMs, pollMs });

      let offset = existsSync(preview.logFile) ? statSync(preview.logFile).size : 0;
      const deadline = Date.now() + windowMs;
      let polls = 0;
      let problem: string | undefined;
      while (problem === undefined) {
        polls++;
        try {
          const res = await fetch(healthUrl, { signal: AbortSignal.timeout(Math.max(1_000, pollMs)) });
          const body = await res.text();
          if (res.status !== 200)
            problem = `health ${healthUrl} answered ${String(res.status)}\n${body.slice(0, 500)}`;
        } catch (error) {
          problem = `health ${healthUrl} did not answer: ${error instanceof Error ? error.message : String(error)}`;
        }
        const read = readFrom(preview.logFile, offset);
        offset = read.offset;
        const bad = read.text.split("\n").filter((line) => LOG_5XX.test(line) && LOG_HTTP.test(line));
        if (problem === undefined && bad.length > 0)
          problem = `the app logged server errors:\n${bad.slice(0, 20).join("\n")}`;
        if (problem !== undefined || Date.now() >= deadline) break;
        await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
      }

      if (problem === undefined) {
        emit("watch.quiet", { polls, windowMs });
        return { ok: true, note: `Watch window quiet (${String(polls)} health polls).` };
      }

      const logTail = readFrom(preview.logFile, Math.max(0, offset - 4_000)).text;
      const failureNote = await triage(deps.router, `${problem}\n--- app log tail ---\n${logTail}`);
      emit("watch.problem", { problem: problem.split("\n")[0], failureNote });
      const rolledBack = await (deps.rollback ?? realRollback)(ctx, failureNote, deps, "watch");
      return {
        ok: false,
        next: "build",
        failureNote,
        rolledBack,
        note: `Watch saw a failure; rolled back to ${rolledBack.restoredTag}, ${String(rolledBack.cards.length)} fix card(s) queued.`,
      };
    },
  };
}
