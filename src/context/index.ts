/**
 * Context packer, repo map, truncation/masking and Sunset doc selection (M10, spec §3).
 *
 * `installPacker` plugs `pack` into M03's `hooks.pack(card, model)`: the map is built (or loaded
 * from its cache) from the card's target, the last failure note goes in, and every packed prompt
 * is written to `<run>/logs/prompts/<cardId>-<attempt>.json`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseSpecMd } from "../agents/spec-doc.js";
import type { PotatoMode, SunsetMode } from "../core/services.js";
import { setHook, type PackResult } from "../orchestrator/hooks.js";
import { pack, writePromptSnapshot, type ApiRoute, type PackOptions } from "./packer.js";
import { buildRepoMap, type RepoMap, type RepoMapOptions } from "./repo-map.js";
import type { Pack as RulePack, RuleCard } from "../rules/types.js";

export const MODULE_NAME = "context" as const;

export * from "./agents-md.js";
export * from "./edit-hygiene.js";
export * from "./module-summaries.js";
export * from "./packer.js";
export * from "./repo-map.js";
export * from "./rules.js";
export * from "./sunset-docs.js";
export * from "./tokens.js";
export * from "./truncate.js";

export interface InstallPackerOptions {
  /** The run folder; prompts are snapshotted under its `logs/prompts/`. */
  runDir?: string;
  services?: { sunset: SunsetMode; potato: PotatoMode };
  packs?: readonly RulePack[];
  criteria?: Readonly<Record<string, string>>;
  /** A map built at preflight; otherwise it is built (or read from cache) from the worktree's target. */
  map?: RepoMap;
  mapOptions?: RepoMapOptions;
  sunsetPackageDir?: string;
  /** The rule cards to choose from (default: M09's `loadRules`). */
  rules?: readonly RuleCard[];
}

/**
 * Criterion text and API routes from `<runDir>/SPEC.md`. The spec station writes it after the packer is
 * installed, so it is read when a card is packed; a missing or unreadable SPEC.md gives `{}`.
 */
export function specContext(runDir: string): {
  criteria?: Record<string, string>;
  routes?: ApiRoute[];
} {
  let text: string;
  try {
    text = readFileSync(path.join(runDir, "SPEC.md"), "utf8");
  } catch {
    return {};
  }
  try {
    const spec = parseSpecMd(text);
    return {
      criteria: Object.fromEntries(spec.criteria.map((c) => [c.id, c.text])),
      routes: spec.api.routes.map(({ method, path: p, request, response, status }) => ({
        method,
        path: p,
        request,
        response,
        status,
      })),
    };
  } catch {
    return {};
  }
}

/** Register the M10 packer as the build loop's `hooks.pack`. */
export function installPacker(options: InstallPackerOptions = {}): void {
  const maps = new Map<string, Promise<RepoMap>>();
  const mapFor = (target: string): Promise<RepoMap> => {
    if (options.map) return Promise.resolve(options.map);
    let map = maps.get(target);
    if (!map) {
      map = buildRepoMap(target, options.mapOptions);
      maps.set(target, map);
    }
    return map;
  };

  setHook("pack", async (card, model, context): Promise<PackResult> => {
    const map = await mapFor(context.worktree.target);
    const failureNote = context.notes.at(-1);
    const spec = options.runDir === undefined ? {} : specContext(options.runDir);
    const criteria =
      spec.criteria === undefined && options.criteria === undefined
        ? undefined
        : { ...spec.criteria, ...options.criteria };
    const packOptions: PackOptions = {
      root: context.worktree.dir,
      map,
      ...(failureNote === undefined ? {} : { failureNote }),
      ...(options.services === undefined ? {} : { services: options.services }),
      ...(options.packs === undefined ? {} : { packs: options.packs }),
      ...(criteria === undefined ? {} : { criteria }),
      ...(spec.routes === undefined || spec.routes.length === 0 ? {} : { routes: spec.routes }),
      ...(options.sunsetPackageDir === undefined ? {} : { sunsetPackageDir: options.sunsetPackageDir }),
      ...(options.rules === undefined ? {} : { rules: options.rules }),
    };
    const outcome = pack(card, model, packOptions);
    if (options.runDir !== undefined)
      writePromptSnapshot(options.runDir, card.id, context.attempt, outcome, model.ref);
    return outcome.fits ? { fits: true, prompt: outcome.prompt } : { fits: false, reason: outcome.reason };
  });
}
