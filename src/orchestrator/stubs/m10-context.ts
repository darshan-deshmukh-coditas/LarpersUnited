/**
 * STUB(M10): replace when M10 (context packer and repo map) merges.
 *
 * Matches `buildRepoMap(target, options?)` in `src/context/repo-map.ts` and
 * `writeAgentsMd(worktree, baseline, options?)` in `src/context/agents-md.ts` on branch
 * `m10-context-packer`. The stub map lists the tracked files only; the stub `AGENTS.md` holds the
 * baseline commands between the factory markers.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Baseline } from "../../gates/baseline-schema.js";

/** STUB(M10): the real `RepoMap` has symbols, routes, models, components, edges and modules. */
export interface RepoMap {
  files: { path: string }[];
  symbols: unknown[];
  routes: unknown[];
  modules: unknown[];
}

export function buildRepoMap(target: string): Promise<RepoMap> {
  let files: string[] = [];
  try {
    files = execFileSync("git", ["ls-files"], { cwd: target, encoding: "utf8" })
      .split(/\r?\n/)
      .filter((f) => f !== "");
  } catch {
    files = [];
  }
  return Promise.resolve({ files: files.map((p) => ({ path: p })), symbols: [], routes: [], modules: [] });
}

export const FACTORY_START = "<!-- factory:start -->";
export const FACTORY_END = "<!-- factory:end -->";

export function writeAgentsMd(worktree: string, baseline: Baseline): string {
  const file = path.join(worktree, "AGENTS.md");
  const block = [
    FACTORY_START,
    "## Factory rules (generated; M10 stub)",
    "",
    `- Install: ${baseline.commands.install ?? "(none found)"}`,
    `- Typecheck: ${baseline.commands.typecheck ?? "(none found)"}`,
    `- Lint: ${baseline.commands.lint ?? "(none found)"}`,
    `- Test: ${baseline.commands.test ?? "(none found)"}`,
    "- Edit only the files on your card. Never silence a check.",
    FACTORY_END,
  ].join("\n");
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  const start = current.indexOf(FACTORY_START);
  const end = current.indexOf(FACTORY_END);
  const next =
    start >= 0 && end > start
      ? `${current.slice(0, start)}${block}${current.slice(end + FACTORY_END.length)}`
      : `${current}${current === "" || current.endsWith("\n") ? "" : "\n"}${block}\n`;
  writeFileSync(file, next);
  return file;
}
