/**
 * Module summaries and `map.md` (M10, spec §3 "Repo map"): one paragraph per module, written by a
 * cheap large-context model (`think-L`), cached next to the symbol index in
 * `var/map/<repoHash>/summaries.json`. `map.md` is the compact view the planners read.
 *
 * Summaries spend the scarce think-L budget (§4), so: one call per module, and none at all when
 * less than 20% of the pool's daily requests are left. `map.md` then renders from symbols only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Router } from "../router/router.js";
import { DEFAULT_MAP_ROOT, type MapModule, type RepoMap } from "./repo-map.js";

export const SUMMARY_POOL = "think-L";
/** Below this share of the pool's daily requests, summaries are skipped. */
export const MIN_BUDGET_SHARE = 0.2;

export type Summaries = Record<string, string>;

export interface SummaryOptions {
  router: Router;
  cacheDir?: string;
}

/** Share of the think-L pool's daily requests still free, 0–1, across its providers. */
export function poolBudgetShare(router: Router, pool = SUMMARY_POOL): number {
  const providers = new Set(router.registry.pool(pool).map((model) => model.provider));
  let left = 0;
  let total = 0;
  for (const name of providers) {
    total += router.registry.provider(name).rpd;
    left += router.budgets.remainingRpd(name);
  }
  return total === 0 ? 0 : left / total;
}

/** The input a summary call sees: the module's files and its symbols, routes and models. */
export function moduleDigest(map: RepoMap, mod: MapModule): string {
  const inModule = new Set(mod.files);
  const lines = [`Module: ${mod.name} (${mod.dir})`, "Files:"];
  for (const file of mod.files) {
    const names = map.symbols.filter((s) => s.file === file && s.exported).map((s) => s.name);
    lines.push(`- ${file}${names.length > 0 ? `: ${names.join(", ")}` : ""}`);
  }
  const routes = map.routes.filter((r) => inModule.has(r.file));
  if (routes.length > 0) lines.push("Routes:", ...routes.map((r) => `- ${r.method} ${r.path}`));
  const models = map.models.filter((m) => inModule.has(m.file));
  if (models.length > 0) lines.push(`Models: ${models.map((m) => m.name).join(", ")}`);
  return lines.join("\n");
}

const SYSTEM = [
  "You summarise one module of a codebase for a planner.",
  "Write one paragraph of at most 80 words: what the module does, its main entry points and what it depends on.",
  "Plain text only. No lists, no headings, no code.",
].join(" ");

/**
 * One think-L call per module, cached per repo hash. Returns `{}` (and makes no calls) when the
 * budget is under `MIN_BUDGET_SHARE`. A module whose call fails is left out, not retried.
 */
export async function summarizeModules(map: RepoMap, options: SummaryOptions): Promise<Summaries> {
  const dir = path.join(options.cacheDir ?? DEFAULT_MAP_ROOT, map.repoHash);
  const file = path.join(dir, "summaries.json");
  const cached: Summaries = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Summaries) : {};
  const todo = map.modules.filter((mod) => cached[mod.dir] === undefined);
  if (todo.length === 0) return cached;
  if (poolBudgetShare(options.router) < MIN_BUDGET_SHARE) return cached;

  const out: Summaries = { ...cached };
  for (const mod of todo) {
    try {
      const result = await options.router.call({
        pool: SUMMARY_POOL,
        station: "understand",
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: moduleDigest(map, mod) },
        ],
      });
      out[mod.dir] = result.output.trim().replace(/\s+/g, " ");
    } catch {
      /* no summary for this module; the planner still has its symbols */
    }
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(out, null, 2));
  return out;
}

/** The compact map the planners read: modules with summaries, files and exports, routes, models, pages. */
export function renderMapMd(map: RepoMap, summaries: Summaries = {}): string {
  const out = ["# Repo map", ""];
  for (const mod of map.modules) {
    out.push(`## ${mod.name} (\`${mod.dir}\`)`, "");
    const summary = summaries[mod.dir];
    if (summary !== undefined) out.push(summary, "");
    for (const file of mod.files) {
      const kind = map.files.find((f) => f.path === file)?.kind;
      const names = map.symbols.filter((s) => s.file === file && s.exported).map((s) => s.name);
      out.push(
        `- \`${file}\`${kind === undefined ? "" : ` [${kind}]`}${names.length > 0 ? `: ${names.join(", ")}` : ""}`,
      );
    }
    out.push("");
  }
  if (map.routes.length > 0) {
    out.push("## Routes", "", ...map.routes.map((r) => `- ${r.method} ${r.path} → \`${r.file}\``), "");
  }
  if (map.models.length > 0) {
    out.push("## Models", "", ...map.models.map((m) => `- ${m.name} → \`${m.file}\``), "");
  }
  const pages = map.components.filter((c) => c.page);
  if (pages.length > 0) out.push("## Pages", "", ...pages.map((c) => `- ${c.name} → \`${c.file}\``), "");
  return out.join("\n");
}

/** Summarise (budget allowing) and write `map.md` into the map cache folder. Returns its path. */
export async function writeMapMd(map: RepoMap, options: SummaryOptions): Promise<string> {
  const summaries = await summarizeModules(map, options);
  const dir = path.join(options.cacheDir ?? DEFAULT_MAP_ROOT, map.repoHash);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "map.md");
  writeFileSync(file, renderMapMd(map, summaries));
  return file;
}
