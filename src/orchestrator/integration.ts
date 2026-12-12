/**
 * The integration station (M08.07, M08.08, spec §2 station 6, §0 "Broke nothing"):
 * the branch tip goes into a throwaway copy, the full regression suite runs, then the sealed tests.
 *
 * - The vault's hashes are checked first.
 * - The suite must not shrink: fewer tests than the baseline is a failure.
 * - Every failure becomes a `Failure` made from the assertion *message* only: the title path and the
 *   masked, truncated message. Test source never leaves the vault (§1 idea 2).
 * - Failures go to `fixer.fromFailures` (M07); the fix cards are written to the run and the station
 *   sends the pipeline back to `build`.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { mask, truncate } from "../context/truncate.js";
import { FACTORY_ROOT } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import type { Card } from "../core/schemas.js";
import type { RunContext, Station, StationResult } from "../core/station.js";
import { parseSpecMd, type SpecDoc } from "../agents/spec-doc.js";
import type { Fixer } from "../agents/fixer.js";
import { BaselineSchema, type Baseline } from "../gates/baseline-schema.js";
import { detectRunner, exec, readScripts, testCommandWithJson } from "../gates/exec.js";
import {
  parseVitestJson,
  readManifest,
  runSealed,
  vaultDir,
  vaultSources,
  verifyVault,
  type SealedResult,
  type VaultOptions,
} from "../gates/sealed-tests.js";
import { pickFreePort, startApp, type RunningApp, type StartAppOptions } from "../harness/app-runner.js";
import type { LoginStub } from "../harness/login-target.js";
import { createWorktree, git, headOf, removeWorktree, runBranch } from "./git.js";
import { loginFailures, loginPaths, screensDirOf, type LoginDeps } from "./login.js";

export const DEFAULT_INTEGRATION_ROOT = path.join(FACTORY_ROOT, "var", "integration");

/** What the fix cards are made from. `test` is the title path; `message` never holds test source. */
export interface Failure {
  source: "regression" | "sealed" | "login";
  test: string;
  message: string;
  /** Criteria of the sealed file the test came from, when known. */
  criteria?: string[];
}

export interface IntegrationResult extends StationResult {
  failures: Failure[];
  counts: { baseline: number; now: number };
  /** Fix cards written this round. */
  cards: Card[];
}

export interface IntegrationDeps {
  fixer: Pick<Fixer, "fromFailures">;
  /** Where the vault is. Default `<factory>/var/vault`. */
  vault?: VaultOptions;
  /** Default `<factory>/var/integration`. */
  root?: string;
  /**
   * Start the app for the Playwright UI tests. Default: M04's `startApp` in prod mode. `options` carries the
   * port and the `POTATO_*` env when the login tests run, so a replacement must pass them on.
   */
  startApp?: (
    dir: string,
    ctx: RunContext,
    options?: Pick<StartAppOptions, "port" | "env">,
  ) => Promise<RunningApp>;
  /** Run M05's login tests against the copy, with the Potato stub. Not run when unset. */
  login?: LoginDeps;
  /** Per-command timeout. Default 10 minutes. */
  timeoutMs?: number;
}

const STACK_OR_FRAME = /^\s*(?:at\s|[❯>]\s|\d+\s*[|│]|\|\s)|\.sealed[\\/]|vitest\.sealed|node_modules/;
const MIN_SOURCE_LINE = 15;

/**
 * An assertion message safe to hand to a coder: no stack frames, no code frames, no line copied from a
 * sealed test file, masked and truncated.
 */
export function cleanMessage(raw: string, sources: readonly string[], logsDir: string): string {
  const sourceLines = new Set(
    sources.flatMap((text) =>
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length >= MIN_SOURCE_LINE),
    ),
  );
  const kept = raw
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "" && !STACK_OR_FRAME.test(line))
    .filter((line) => {
      const trimmed = line.trim();
      if (sourceLines.has(trimmed)) return false;
      for (const source of sourceLines) if (trimmed.includes(source)) return false;
      return true;
    });
  return truncate(kept.join("\n"), { dir: logsDir, head: 8, tail: 8 }).text;
}

const nextRound = (root: string, runId: string): number => {
  const dir = path.join(root, runId);
  return existsSync(dir) ? readdirSync(dir).length + 1 : 1;
};

function readBaseline(store: RunStore): Baseline {
  return BaselineSchema.parse(JSON.parse(readFileSync(path.join(store.dir, "baseline.json"), "utf8")));
}

const tally = (results: readonly SealedResult[]) => ({
  passing: results.filter((r) => r.status === "passed").length,
  total: results.length,
});

export interface IntegrationStation extends Station {
  run(ctx: RunContext): Promise<IntegrationResult>;
}

export function createIntegrationStation(deps: IntegrationDeps): IntegrationStation {
  return {
    name: "test",
    async run(ctx: RunContext): Promise<IntegrationResult> {
      const { store } = ctx;
      const runId = store.runId;
      const emit = (type: string, data: unknown): void => {
        ctx.events.append({ runId, station: "test", type, data });
      };
      const stop = (note: string): IntegrationResult => {
        emit("integration.blocked", { note });
        return { ok: false, note, failures: [], counts: { baseline: 0, now: 0 }, cards: [] };
      };

      const vault = vaultDir(runId, deps.vault);
      const check = verifyVault(vault);
      if (!check.ok)
        return stop(`The sealed vault was changed after it was sealed: ${check.problems.join("; ")}`);

      let baseline: Baseline;
      let spec: SpecDoc;
      try {
        baseline = readBaseline(store);
        spec = parseSpecMd(readFileSync(path.join(store.dir, "SPEC.md"), "utf8"));
      } catch (error) {
        return stop(
          `Integration needs baseline.json and SPEC.md: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      const manifest = readManifest(vault);
      const sources = vaultSources(vault);
      const root = deps.root ?? DEFAULT_INTEGRATION_ROOT;
      const round = nextRound(root, runId);
      const target = store.target;
      let tip: string;
      try {
        tip = await headOf(target, `refs/heads/${runBranch(runId)}`);
      } catch {
        tip = (await git(target, ["rev-parse", "HEAD"])).trim();
      }

      const failures: Failure[] = [];
      let regression = { passing: 0, total: 0 };
      let sealedTally = { passing: 0, total: 0 };
      let now = 0;
      const timeoutMs = deps.timeoutMs ?? 10 * 60_000;
      const logs = store.logsDir;
      mkdirSync(logs, { recursive: true });
      const clean = (raw: string): string => cleanMessage(raw, sources, logs);

      const copy = await createWorktree({ target, runId, cardId: String(round), root, from: tip });
      let app: RunningApp | undefined;
      let stub: LoginStub | undefined;
      try {
        // 1. Full regression suite, the baseline's own test command.
        const command = baseline.commands.test;
        if (command) {
          const report = path.join(logs, `integration-${String(round)}-regression.json`);
          const runner = detectRunner(command, readScripts(copy.dir));
          const result = await exec(testCommandWithJson(command, runner, report), copy.dir, timeoutMs);
          const parsed = parseVitestJson(report);
          now = parsed.length;
          regression = tally(parsed);
          for (const r of parsed.filter((p) => p.status !== "passed")) {
            failures.push({ source: "regression", test: r.test, message: clean(r.message) });
          }
          if (parsed.length === 0 && result.code !== 0) {
            failures.push({
              source: "regression",
              test: "regression suite",
              message: clean(`The test command failed before any test ran.\n${result.output.slice(-1500)}`),
            });
          }
          if (now < baseline.testCount) {
            failures.push({
              source: "regression",
              test: "test count",
              message: `The suite now has ${String(now)} tests but the baseline had ${String(baseline.testCount)}. Tests were deleted or skipped: restore them.`,
            });
          }
        } else {
          now = baseline.testCount;
        }

        // 2. The sealed tests (API now, UI and login when an app can run).
        const loginEntry = manifest.files.find((f) => f.source === "login");
        const login = loginEntry === undefined ? undefined : deps.login;
        const needsApp = manifest.files.some((f) => f.path.startsWith("ui/")) || login !== undefined;
        if (needsApp) {
          try {
            // The stub's redirect URI names the app's port, so the port is picked first.
            const paths = loginPaths(spec);
            const port = login === undefined ? undefined : await pickFreePort();
            if (login !== undefined && port !== undefined) {
              stub = await login.startStub(`http://localhost:${String(port)}`, paths);
            }
            const options = port === undefined || stub === undefined ? {} : { port, env: stub.env };
            app = await (
              deps.startApp ??
              ((dir, _ctx, extra) => startApp(dir, { mode: "prod", runDir: store.dir, ...extra }))
            )(copy.dir, ctx, options);
          } catch (error) {
            emit("integration.app-failed", { why: error instanceof Error ? error.message : String(error) });
          }
        }
        const sealed = await runSealed(vault, copy.dir, {
          ...(app ? { baseUrl: app.baseUrl } : {}),
          scratch: logs,
          timeoutMs,
        });
        for (const note of sealed.notes) emit("integration.note", { note });
        const criteriaOf = new Map(manifest.files.map((f) => [f.path, f.criteria]));
        sealedTally = tally(sealed.results);
        for (const r of sealed.results.filter((p) => p.status !== "passed")) {
          const criteria = criteriaOf.get(r.file) ?? [];
          failures.push({
            source: "sealed",
            test:
              r.test === r.file
                ? `a sealed test file did not load (${criteria.join(", ") || "no criterion"})`
                : r.test,
            message: clean(r.message),
            ...(criteria.length > 0 ? { criteria } : {}),
          });
        }
        if (login !== undefined && app !== undefined && stub !== undefined) {
          const outcomes = await login.run({
            baseUrl: app.baseUrl,
            stub,
            paths: loginPaths(spec),
            screensDir: screensDirOf(store.dir),
          });
          emit("integration.login", { passed: outcomes.filter((o) => o.ok).length, total: outcomes.length });
          failures.push(...loginFailures(outcomes, loginEntry?.criteria));
        } else if (login !== undefined) {
          emit("integration.note", { note: "Sign-in tests not run: the app did not start." });
        }
      } finally {
        await app?.stop().catch(() => undefined);
        await stub?.stub.stop().catch(() => undefined);
        await removeWorktree({ target, dir: copy.dir });
        rmSync(path.join(root, runId, String(round)), { recursive: true, force: true });
      }

      const counts = { baseline: baseline.testCount, now };
      const total = regression.total + sealedTally.total;
      const passing = regression.passing + sealedTally.passing;
      emit("integration.result", {
        passing,
        total,
        sealed: sealedTally,
        regression,
        failures: failures.length,
        counts,
      });
      if (failures.length === 0) {
        return {
          ok: true,
          note: `Integration green: regression ${String(regression.passing)}/${String(regression.total)}, sealed ${String(sealedTally.passing)}/${String(sealedTally.total)}.`,
          failures,
          counts,
          cards: [],
        };
      }

      // 3. Failures become fix cards (messages only).
      const cards = await deps.fixer.fromFailures(
        failures.map((f) => ({
          testName: f.test,
          message: f.message,
          ...(f.criteria ? { criteria: f.criteria } : {}),
        })),
        spec,
      );
      const written = unique(cards, new Set(Object.keys(store.loadState().cards)));
      for (const card of written) {
        store.writeCard(card);
        store.updateState((s) => ({
          ...s,
          cards: { ...s.cards, [card.id]: { status: "queued", attempts: 0 } },
        }));
        emit("fix.created", { cardId: card.id, criteria: card.criteria, title: card.title });
      }
      return {
        ok: false,
        next: "build",
        note: `Integration found ${String(failures.length)} failure(s) (regression ${String(regression.passing)}/${String(regression.total)}, sealed ${String(sealedTally.passing)}/${String(sealedTally.total)}); ${String(written.length)} fix card(s) queued.`,
        failures,
        counts,
        cards: written,
      };
    },
  };
}

/** Give each card an id the run has not used (a second round can propose the same fix ids). */
function unique(cards: readonly Card[], used: Set<string>): Card[] {
  return cards.map((card) => {
    let id = card.id;
    for (let n = 2; used.has(id); n++) id = `${card.id}-r${String(n)}`;
    used.add(id);
    return id === card.id ? card : { ...card, id, dependsOn: card.dependsOn };
  });
}

// `mask` is re-exported for callers that build their own messages.
export { mask };
