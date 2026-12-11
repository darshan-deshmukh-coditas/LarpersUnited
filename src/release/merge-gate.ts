/**
 * The merge gate (M12.01, M12.02, spec §2 station 8): before anything ships, prove that every check
 * exists, actually ran this run and is green, and that the trail is complete.
 *
 * It fails when:
 * - a required check has no result, failed, or (for a test-running check) ran 0 tests;
 * - the test count is below `baseline.json`'s ("Broke nothing" [S8]);
 * - a card commit changed source without changing a test [S12];
 * - gitleaks finds a secret anywhere in the branch diff;
 * - a parked card's commit is on the branch (§5);
 * - `events.db`, `cost.jsonl` or `RUN_REPORT.md` is missing ("Leave a trail" [S19]).
 *
 * `RUN_REPORT.md` is written by M13. The gate only checks that it exists.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RunStore } from "../core/run-store.js";
import type { Card, RunState } from "../core/schemas.js";
import type { RunContext, Station, StationResult } from "../core/station.js";
import { BaselineSchema, type Baseline } from "../gates/baseline-schema.js";
import { gates as gateRegistry, type Gate, type GateRegistry } from "../gates/gate.js";
import { createGitleaksGate } from "../gates/gitleaks.js";
import { isSource, isTestFile } from "../gates/paths.js";
import { resolveServices } from "../core/services.js";
import { diffBetween, git, headOf, runBranch } from "../orchestrator/git.js";
import { COST_FILE } from "../router/usage.js";
import { INTEGRATION_CHECK, TEST_CHECKS } from "./checks.js";

export const TRAIL_FILES = ["events.db", COST_FILE, "RUN_REPORT.md"] as const;

export interface MergeProblem {
  /** `trail`, `check`, `test-count`, `tests-required`, `gitleaks`, `parked`, `branch` */
  kind: string;
  message: string;
}

export interface MergeGateResult extends StationResult {
  problems: MergeProblem[];
}

export interface MergeGateDeps {
  /** The gate registry whose names are required checks. Default: the build loop's. */
  registry?: GateRegistry;
  /** Override the required check names (registry names plus `integration` by default). */
  required?: readonly string[];
  /** The gitleaks gate run over the whole branch diff. Default: the real binary. */
  gitleaks?: Gate;
}

/** Registered gate names (for the services that are on) plus the integration station. */
export function requiredChecks(ctx: RunContext, deps: MergeGateDeps = {}): string[] {
  if (deps.required) return [...deps.required];
  const sunset = resolveServices(ctx.config).sunset;
  return [...(deps.registry ?? gateRegistry).names({ sunset }), INTEGRATION_CHECK];
}

/** Missing results, failed checks, and test-running checks with no tests. */
export function checkResults(state: RunState, required: readonly string[]): MergeProblem[] {
  const problems: MergeProblem[] = [];
  for (const name of required) {
    const result = state.gates[name];
    if (result === undefined) {
      problems.push({ kind: "check", message: `${name}: no result this run (the check never ran)` });
      continue;
    }
    if (!result.ok) problems.push({ kind: "check", message: `${name}: failed` });
    if (result.tests === 0 || (TEST_CHECKS.has(name) && result.tests === undefined)) {
      problems.push({
        kind: "check",
        message: `${name}: ran 0 tests (green because deleted is not green)`,
      });
    }
  }
  return problems;
}

/** The suite must not shrink below the baseline. Counted by the integration check. */
export function testCountProblem(state: RunState, baseline: Baseline): MergeProblem | undefined {
  const now = state.gates[INTEGRATION_CHECK]?.tests;
  if (now === undefined || now >= baseline.testCount) return undefined;
  return {
    kind: "test-count",
    message: `test count ${String(now)} is below the baseline's ${String(baseline.testCount)}`,
  };
}

export function trailProblems(store: RunStore): MergeProblem[] {
  return TRAIL_FILES.filter((file) => !existsSync(path.join(store.dir, file))).map((file) => ({
    kind: "trail",
    message: `${file} is missing from the run folder`,
  }));
}

interface BranchCommit {
  sha: string;
  subject: string;
}

async function branchCommits(repo: string, base: string, tip: string): Promise<BranchCommit[]> {
  const out = await git(repo, ["log", "--format=%H%x09%s", `${base}..${tip}`]);
  return out
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const [sha = "", ...rest] = line.split("\t");
      return { sha, subject: rest.join("\t") };
    });
}

/** The card a commit belongs to: the build loop commits as `<cardId>: <title>`. */
function cardOf(commit: BranchCommit, cardIds: readonly string[]): string | undefined {
  return cardIds.find((id) => commit.subject.startsWith(`${id}: `));
}

async function changedFiles(repo: string, sha: string): Promise<string[]> {
  const out = await git(repo, ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "--root", sha]);
  return out.split("\0").filter((file) => file !== "");
}

export function readBaselineFile(store: RunStore): Baseline {
  return BaselineSchema.parse(JSON.parse(readFileSync(path.join(store.dir, "baseline.json"), "utf8")));
}

/** Run every merge check and return all the problems found (not just the first). */
export async function runMergeGate(ctx: RunContext, deps: MergeGateDeps = {}): Promise<MergeGateResult> {
  const { store } = ctx;
  const state = store.loadState();
  const problems: MergeProblem[] = [...trailProblems(store)];
  problems.push(...checkResults(state, requiredChecks(ctx, deps)));

  let baseline: Baseline | undefined;
  try {
    baseline = readBaselineFile(store);
  } catch (error) {
    problems.push({
      kind: "branch",
      message: `baseline.json is missing or invalid: ${error instanceof Error ? error.message : String(error)}`,
    });
  }

  if (baseline) {
    const countProblem = testCountProblem(state, baseline);
    if (countProblem) problems.push(countProblem);

    let tip: string | undefined;
    try {
      tip = await headOf(store.target, `refs/heads/${runBranch(store.runId)}`);
    } catch {
      problems.push({ kind: "branch", message: `the run branch ${runBranch(store.runId)} does not exist` });
    }
    if (tip !== undefined) {
      problems.push(...(await branchProblems(ctx, state, baseline, tip, deps)));
    }
  }

  const ok = problems.length === 0;
  ctx.events.append({
    runId: store.runId,
    station: "deploy",
    type: ok ? "merge.passed" : "merge.failed",
    data: { problems },
  });
  return {
    ok,
    problems,
    note: ok
      ? "Merge gate green: every check ran and passed, and the trail is complete."
      : `Merge gate failed: ${problems.map((p) => p.message).join("; ")}`,
  };
}

async function branchProblems(
  ctx: RunContext,
  state: RunState,
  baseline: Baseline,
  tip: string,
  deps: MergeGateDeps,
): Promise<MergeProblem[]> {
  const { store } = ctx;
  const problems: MergeProblem[] = [];
  const commits = await branchCommits(store.target, baseline.commit, tip);
  const cardIds = Object.keys(state.cards).sort((a, b) => b.length - a.length);

  // Every card commit that changes source also changes a test [S12].
  for (const commit of commits) {
    const card = cardOf(commit, cardIds);
    if (card === undefined) continue;
    const files = await changedFiles(store.target, commit.sha);
    const source = files.filter(isSource);
    if (source.length > 0 && !files.some(isTestFile)) {
      problems.push({
        kind: "tests-required",
        message: `card ${card} (${commit.sha.slice(0, 8)}) changed ${source.join(", ")} with no test change`,
      });
    }
  }

  // Parked cards never merge (§5).
  const parked = Object.entries(state.cards)
    .filter(([, card]) => card.status === "parked")
    .map(([id]) => id);
  for (const commit of commits) {
    const card = cardOf(commit, parked);
    if (card !== undefined) {
      problems.push({
        kind: "parked",
        message: `parked card ${card} has commit ${commit.sha.slice(0, 8)} on the branch`,
      });
    }
  }

  // gitleaks over the whole branch diff.
  const diff = await diffBetween(store.target, baseline.commit, tip);
  const gitleaks = deps.gitleaks ?? createGitleaksGate();
  const scan = await gitleaks.run({
    worktree: { target: store.target, dir: store.target, startCommit: baseline.commit },
    card: BRANCH_CARD,
    baseline,
    diff,
    previous: [],
    logsDir: store.logsDir,
  });
  if (!scan.ok) {
    problems.push({ kind: "gitleaks", message: scan.log.split("\n")[0] ?? "gitleaks failed" });
  }
  return problems;
}

/** The gitleaks gate takes a card; the branch scan is not about one. */
const BRANCH_CARD: Card = {
  id: "merge-gate",
  title: "whole branch",
  kind: "build",
  criteria: ["merge-gate"],
  layers: [],
  allowedFiles: ["**"],
  targetSymbols: [],
  ruleIds: [],
  testCommand: "npm test",
  dependsOn: [],
  priority: 0,
  contextTier: "S",
};

/** Station 8. A failure returns `{ ok: false }`; it never deploys [S11]. */
export function createMergeGate(deps: MergeGateDeps = {}): Station {
  return {
    name: "deploy",
    run: (ctx) => runMergeGate(ctx, deps),
  };
}

export const mergeGate: Station = createMergeGate();
