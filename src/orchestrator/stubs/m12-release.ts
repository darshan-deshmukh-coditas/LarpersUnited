/**
 * STUB(M12): replace when M12 (release) merges.
 *
 * Matches the M12 PLAN design: `mergeGate`, `deployStation` (both station name "deploy"),
 * `watchStation` ("watch") and `rollback(ctx, reason)`. The stub merge gate checks that every
 * required gate result in `state.json.gates` is ok, the stub deploy tags the run branch tip
 * `factory/good/<runId>/<n>` and records a promoted preview in `<run>/release/deploy.json`, and the
 * stub watch window passes unless a test injects a rollback.
 */
import type { RunContext, Station, StationResult } from "../../core/station.js";
import { git, headOf, runBranch } from "../git.js";

export interface SmokeResult {
  ok: boolean;
  checks: { name: string; ok: boolean; detail?: string }[];
}

/** What release stations hand back to the line: a rollback carries the failures for fix cards. */
export interface ReleaseResult extends StationResult {
  rolledBack?: { reason: string; restoredTag: string; failures: { testName: string; message: string }[] };
}

export interface ReleaseStation extends Station {
  run(ctx: RunContext): Promise<ReleaseResult>;
}

export const goodTag = (runId: string, n: number): string => `factory/good/${runId}/${String(n)}`;

/** STUB(M12): the merge gate. Fails on a missing or red required result. */
export function createMergeGate(options: { required?: readonly string[] } = {}): ReleaseStation {
  return {
    name: "deploy",
    run(ctx) {
      const gates = ctx.store.loadState().gates;
      const required = options.required ?? Object.keys(gates);
      const missing = required.filter((name) => !gates[name]);
      const red = required.filter((name) => gates[name] && !gates[name].ok);
      const ok = missing.length === 0 && red.length === 0;
      ctx.events.append({
        runId: ctx.store.runId,
        station: "deploy",
        type: ok ? "merge-gate.pass" : "merge-gate.fail",
        data: { missing, red },
      });
      return Promise.resolve({
        ok,
        note: ok ? "merge gate passed (M12 stub)" : `merge gate: missing ${missing.join(", ")} red ${red.join(", ")}`,
      });
    },
  };
}

async function tagTip(ctx: RunContext): Promise<{ tag: string; commit: string }> {
  const branch = runBranch(ctx.store.runId);
  const commit = await headOf(ctx.store.target, `refs/heads/${branch}`).catch(() =>
    headOf(ctx.store.target, "HEAD"),
  );
  const existing = (await git(ctx.store.target, ["tag", "--list", `factory/good/${ctx.store.runId}/*`]))
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  const tag = goodTag(ctx.store.runId, existing.length);
  await git(ctx.store.target, ["tag", "-f", tag, commit]);
  return { tag, commit };
}

export interface DeployOptions {
  /** STUB(M12): a smoke failure for round n (tests). Default: smoke passes. */
  smoke?: (round: number) => SmokeResult;
}

/** STUB(M12): deploy to preview, smoke, promote, tag. */
export function createDeployStation(options: DeployOptions = {}): ReleaseStation {
  let round = 0;
  return {
    name: "deploy",
    async run(ctx) {
      round += 1;
      const smoke = options.smoke?.(round) ?? { ok: true, checks: [{ name: "GET /", ok: true }] };
      if (!smoke.ok) {
        const restoredTag = goodTag(ctx.store.runId, 0);
        const failures = smoke.checks
          .filter((c) => !c.ok)
          .map((c) => ({ testName: `smoke ${c.name}`, message: c.detail ?? "smoke check failed" }));
        ctx.events.append({
          runId: ctx.store.runId,
          station: "deploy",
          type: "release.rollback",
          data: { restoredTag, failures: failures.length },
        });
        return { ok: true, note: "smoke failed; rolled back (M12 stub)", rolledBack: { reason: "smoke failed", restoredTag, failures } };
      }
      const { tag, commit } = await tagTip(ctx);
      ctx.store.writeText(
        "release/deploy.json",
        `${JSON.stringify({ stub: "M12", previewUrl: "http://127.0.0.1:4318", promoted: true, tag, commit, smoke }, null, 2)}\n`,
      );
      ctx.events.append({ runId: ctx.store.runId, station: "deploy", type: "release.promoted", data: { tag, commit } });
      return { ok: true, note: `promoted ${tag} (M12 stub)` };
    },
  };
}

/** STUB(M12): the watch window. */
export function createWatchStation(options: { rollback?: (round: number) => string | undefined } = {}): ReleaseStation {
  let round = 0;
  return {
    name: "watch",
    run(ctx) {
      round += 1;
      const reason = options.rollback?.(round);
      if (reason !== undefined) {
        const restoredTag = goodTag(ctx.store.runId, 0);
        ctx.events.append({ runId: ctx.store.runId, station: "watch", type: "release.rollback", data: { reason } });
        return Promise.resolve({
          ok: true,
          rolledBack: { reason, restoredTag, failures: [{ testName: "watch window", message: reason }] },
        });
      }
      ctx.events.append({ runId: ctx.store.runId, station: "watch", type: "watch.pass", data: null });
      return Promise.resolve({ ok: true, note: "watch window clean (M12 stub)" });
    },
  };
}
