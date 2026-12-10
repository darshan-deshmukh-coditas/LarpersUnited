/**
 * A real worktree of a fixture repo for gate tests: apply edits, take the diff, build a GateInput.
 * One temp repo per test file; each `attempt` gets a fresh worktree from the same base commit.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Card } from "../../src/core/schemas.js";
import { emptyBaseline, type Baseline } from "../../src/gates/baseline-schema.js";
import type { GateInput } from "../../src/gates/gate.js";
import { createWorktree, diff, removeWorktree, type Worktree } from "../../src/orchestrator/git.js";
import { tmpRepo, type TmpRepo, type TmpRepoOptions } from "./tmp-repo.js";

/** File edits: a string writes the file, `null` deletes it. */
export type Edits = Record<string, string | null>;

export function makeCard(overrides: Partial<Card> = {}): Card {
  return {
    id: "C01",
    title: "Test card",
    kind: "build",
    criteria: ["AC-1"],
    layers: ["route"],
    allowedFiles: ["server/app.ts", "server/app.test.ts"],
    targetSymbols: [],
    ruleIds: [],
    testCommand: "npx vitest run server",
    dependsOn: [],
    priority: 1,
    contextTier: "S",
    ...overrides,
  };
}

export interface GateFixture {
  repo: TmpRepo;
  logsDir: string;
  /** A fresh worktree with `edits` applied, and the GateInput for it. */
  attempt(
    edits: Edits,
    options?: { card?: Partial<Card>; baseline?: Baseline },
  ): Promise<Omit<GateInput, "previous">>;
  cleanup(): Promise<void>;
}

export async function gateFixture(
  fixture = "sample-app",
  options: TmpRepoOptions = { deps: "none" },
): Promise<GateFixture> {
  const repo = await tmpRepo(fixture, options);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "factory-wt-"));
  const logsDir = path.join(root, "logs");
  mkdirSync(logsDir);
  const worktrees: Worktree[] = [];
  let n = 0;

  return {
    repo,
    logsDir,
    async attempt(edits, attemptOptions = {}) {
      const worktree = await createWorktree({
        target: repo.dir,
        runId: "gates",
        cardId: `a${String(++n)}`,
        root,
        from: repo.sha,
      });
      worktrees.push(worktree);
      applyEdits(worktree.dir, edits);
      return {
        worktree,
        card: makeCard(attemptOptions.card),
        baseline: attemptOptions.baseline ?? emptyBaseline(repo.sha),
        diff: await diff(worktree.dir, worktree.startCommit),
        logsDir,
      };
    },
    async cleanup() {
      for (const worktree of worktrees) await removeWorktree(worktree);
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      await repo.cleanup();
    },
  };
}

export function applyEdits(dir: string, edits: Edits): void {
  for (const [file, content] of Object.entries(edits)) {
    const full = path.join(dir, ...file.split("/"));
    if (content === null) {
      rmSync(full, { force: true });
    } else {
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
  }
}
