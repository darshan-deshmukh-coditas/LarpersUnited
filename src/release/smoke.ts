/**
 * Smoke tests on the preview (M12.04, spec §2 station 9): the health route, then each key page
 * answers 200, then the key journeys through M04's `runHarness` with `journeysOnly`.
 *
 * Every check is reported by name, so a failure says which one.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { runHarness, type Journey, type RunHarnessOptions } from "../harness/run-harness.js";
import type { SmokeCheck, SmokeResult } from "./types.js";

export interface SmokeOptions {
  /** Default `/`. */
  healthPath?: string;
  /** Default `["/"]`. */
  pages?: readonly string[];
  /** Journey files or objects. None: the journey check is skipped. */
  journeys?: readonly (string | Journey)[];
  /** Where the harness report goes. Needed when there are journeys. */
  runDir?: string;
  /** Swap the harness (unit tests). */
  harness?: (
    options: RunHarnessOptions,
  ) => Promise<{ report: { ok: boolean; sections: Record<string, unknown> } }>;
  timeoutMs?: number;
}

async function status(url: string, timeoutMs: number): Promise<{ status?: number; error?: string }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    await res.arrayBuffer();
    return { status: res.status };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

const join = (base: string, pathname: string): string =>
  new URL(pathname, `${base.replace(/\/$/, "")}/`).toString();

export async function smoke(url: string, options: SmokeOptions = {}): Promise<SmokeResult> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const checks: SmokeCheck[] = [];

  const healthPath = options.healthPath ?? "/";
  const health = await status(join(url, healthPath), timeoutMs);
  checks.push({
    name: `health ${healthPath}`,
    ok: health.status === 200,
    ...(health.status === 200 ? {} : { detail: health.error ?? `answered ${String(health.status)}` }),
  });

  for (const page of options.pages ?? ["/"]) {
    if (page === healthPath) continue;
    const answer = await status(join(url, page), timeoutMs);
    checks.push({
      name: `page ${page}`,
      ok: answer.status === 200,
      ...(answer.status === 200 ? {} : { detail: answer.error ?? `answered ${String(answer.status)}` }),
    });
  }

  const journeys = options.journeys ?? [];
  if (journeys.length > 0) {
    if (options.runDir === undefined) throw new Error("smoke: journeys need a runDir for the harness report");
    try {
      const harness = options.harness ?? runHarness;
      const { report } = await harness({
        baseUrl: url,
        runDir: options.runDir,
        pages: [],
        journeys,
        journeysOnly: true,
      });
      const section = report.sections.journeys as
        { findings?: { message: string; status: string }[] } | undefined;
      const failed = (section?.findings ?? []).filter((f) => f.status === "new");
      checks.push({
        name: "journeys",
        ok: report.ok,
        ...(report.ok ? {} : { detail: failed.map((f) => f.message).join("; ") || "a journey failed" }),
      });
    } catch (error) {
      checks.push({
        name: "journeys",
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { ok: checks.every((check) => check.ok), checks };
}

/**
 * The key journeys for the smoke test: `release.journeys` from config, plus any journey file that
 * `rules/coditas/JOURNEYS.md` lists under a "Key journeys" heading.
 *
 * STUB (M09): `JOURNEYS.md` is written by the rules registry, which has not landed. Its format is
 * assumed here: backticked paths ending in `.spec.ts` or `.journey.ts`, relative to the target.
 * A missing file adds nothing. Revisit when M09 fixes the format.
 */
export function keyJourneys(target: string, configured: readonly string[], journeysMd?: string): string[] {
  const listed: string[] = [];
  if (journeysMd !== undefined && existsSync(journeysMd)) {
    const text = readFileSync(journeysMd, "utf8");
    const start = text.search(/^#+\s*key journeys/im);
    if (start >= 0) {
      const rest = text.slice(start).split("\n").slice(1);
      const end = rest.findIndex((line) => /^#+\s/.test(line));
      const body = (end < 0 ? rest : rest.slice(0, end)).join("\n");
      for (const match of body.matchAll(/`([^`]+\.(?:spec|journey)\.[cm]?[jt]s)`/g)) {
        if (match[1] !== undefined) listed.push(match[1]);
      }
    }
  }
  return [...new Set([...configured, ...listed])]
    .map((file) => path.resolve(target, file))
    .filter((file) => existsSync(file));
}
