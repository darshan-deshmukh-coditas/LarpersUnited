/**
 * Sunset docs per card (M10, spec §3 "Sunset docs for frontend cards", §7d).
 *
 * The library's docs are too big to send whole, so a coder gets only what its card uses, from the
 * installed pinned package:
 * - `agents/components/<file>` for each name in `card.sunsetComponents`, resolved through
 *   `agents/components/index.md` (never by guessing the file name);
 * - the UI-SUNSET rule cards for those components and the card's layers;
 * - `agents/setup.md` only for the setup card;
 * - `agents/templates/auth-split.md` plus the AUTH-POTATO rules only for the sign-in card;
 * - a `registry/<item>.json` example page as the nearest pattern when the repo has no page yet.
 * It never returns `agents/sunset-full.md` or `llms-full.txt`: those are for L-tier reviewers only.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Card } from "../core/schemas.js";
import type { PotatoMode, SunsetMode } from "../core/services.js";
import { FACTORY_ROOT } from "../core/config.js";
import { SUNSET_PACKAGE } from "../gates/sunset-setup.js";
import type { RuleCard } from "../rules/types.js";
import { rulesForLayers } from "./rules.js";

/** Files a coder must never get, whatever asks for them. */
export const DENIED_FILES = new Set(["sunset-full.md", "llms-full.txt"]);

/** Components that open over the page: they pull in the `overlay` rules. */
export const OVERLAY_COMPONENTS = new Set([
  "Dialog",
  "AlertDialog",
  "Sheet",
  "Drawer",
  "Popover",
  "DropdownMenu",
  "Tooltip",
  "HoverCard",
  "ContextMenu",
]);

export interface DocFile {
  /** Path inside the package, forward slashes (`agents/components/dialog.md`). */
  path: string;
  text: string;
}

export interface SunsetDocs {
  files: DocFile[];
  rules: RuleCard[];
  /** Component names the index doesn't list (the planner named something that isn't there). */
  unknown: string[];
}

export interface SunsetDocsOptions {
  /** The target repo or worktree; the package is read from its `node_modules`. */
  root: string;
  /** The package folder itself, when it isn't under `root` (tests). */
  packageDir?: string;
  services?: { sunset: SunsetMode; potato: PotatoMode };
  /** The rule cards to choose from (default: M09's `loadRules`). */
  rules?: readonly RuleCard[];
}

const EMPTY: SunsetDocs = { files: [], rules: [], unknown: [] };

/** The installed package folder: the target's `node_modules`, else the factory's `var/sunset-docs`. */
export function sunsetPackageDir(root: string): string | undefined {
  const candidates = [
    path.join(root, "node_modules", ...SUNSET_PACKAGE.split("/")),
    path.join(FACTORY_ROOT, "var", "sunset-docs"),
  ];
  return candidates.find((dir) => existsSync(path.join(dir, "agents", "components", "index.md")));
}

/** `Name -> file` from `agents/components/index.md` links (`[`Dialog`](dialog.md)`). */
export function componentFiles(indexText: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of indexText.matchAll(/\[`?([A-Za-z][\w]*)`?\]\(([^)\s]+)\)/g)) {
    const [, name, file] = match;
    if (name !== undefined && file !== undefined) out.set(name.toLowerCase(), file.replace(/^\.\//, ""));
  }
  return out;
}

/** Is this the sign-in card? It works on the `auth` layer or uses the AuthSplit template. */
export const isSignInCard = (card: Card): boolean =>
  card.layers.includes("auth") || (card.sunsetComponents ?? []).includes("AuthSplit");

function readDoc(pkg: string, rel: string): DocFile | undefined {
  if (DENIED_FILES.has(path.posix.basename(rel))) return undefined;
  const file = path.join(pkg, ...rel.split("/"));
  return existsSync(file) ? { path: rel, text: readFileSync(file, "utf8") } : undefined;
}

const mentions = (rule: RuleCard, name: string): boolean => new RegExp(`\\b${name}\\b`).test(rule.rule);

export function sunsetDocsFor(card: Card, options: SunsetDocsOptions): SunsetDocs {
  const sunset = options.services?.sunset ?? "on";
  const potato = options.services?.potato ?? "stub";
  if (sunset === "off") return EMPTY;
  const pkg = options.packageDir ?? sunsetPackageDir(options.root);
  const source = {
    ...(options.rules === undefined ? {} : { rules: options.rules }),
    ...(options.services === undefined ? {} : { services: options.services }),
  };

  const files: DocFile[] = [];
  const unknown: string[] = [];
  const components = card.sunsetComponents ?? [];

  if (pkg !== undefined) {
    const index = componentFiles(readDoc(pkg, "agents/components/index.md")?.text ?? "");
    for (const name of components) {
      const file = index.get(name.toLowerCase());
      const doc = file === undefined ? undefined : readDoc(pkg, `agents/components/${file}`);
      if (doc) files.push(doc);
      else unknown.push(name);
    }
    if (card.kind === "setup") {
      const setup = readDoc(pkg, "agents/setup.md");
      if (setup) files.push(setup);
    }
    if (isSignInCard(card)) {
      const auth = readDoc(pkg, "agents/templates/auth-split.md");
      if (auth) files.push(auth);
    }
  }

  // UI-SUNSET rules: the ones that name a component the card uses, or sit on one of its layers.
  const layers = new Set<string>(card.layers);
  if (components.some((c) => OVERLAY_COMPONENTS.has(c))) layers.add("overlay");
  const ui = rulesForLayers([...layers], ["coditas"], source).filter(
    (rule) =>
      rule.id.startsWith("UI-") &&
      (components.some((c) => mentions(rule, c)) || rule.layers.some((layer) => layers.has(layer))),
  );
  const auth =
    isSignInCard(card) && potato !== "off"
      ? rulesForLayers(["auth"], ["coditas"], source).filter((rule) => rule.id.startsWith("AUTH-"))
      : [];
  return { files, rules: dedupe([...ui, ...auth]), unknown };
}

function dedupe(rules: RuleCard[]): RuleCard[] {
  const seen = new Set<string>();
  return rules.filter((rule) => !seen.has(rule.id) && Boolean(seen.add(rule.id)));
}

/**
 * An example page from the package's shadcn registry, for a page card when the repo has no page
 * of that kind yet. Picks the first `registry/*page*.json` (sorted) and returns its first file.
 */
export function registryExamplePage(options: SunsetDocsOptions): DocFile | undefined {
  if ((options.services?.sunset ?? "on") === "off") return undefined;
  const pkg = options.packageDir ?? sunsetPackageDir(options.root);
  if (pkg === undefined) return undefined;
  const dir = path.join(pkg, "registry");
  if (!existsSync(dir)) return undefined;
  const items = readdirSync(dir)
    .filter((name) => name.endsWith(".json") && /page/i.test(name))
    .sort();
  for (const item of items) {
    try {
      const raw = JSON.parse(readFileSync(path.join(dir, item), "utf8")) as {
        files?: { path?: string; content?: string }[];
      };
      const first = raw.files?.find((f) => typeof f.content === "string");
      if (first?.content !== undefined) {
        return {
          path: `registry/${item}${first.path === undefined ? "" : ` (${first.path})`}`,
          text: first.content,
        };
      }
    } catch {
      /* a broken registry item is skipped */
    }
  }
  return undefined;
}
