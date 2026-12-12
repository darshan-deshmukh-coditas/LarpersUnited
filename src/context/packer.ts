/**
 * The context packer (M10, spec §1 idea 3, §3): turns one card into one self-contained prompt that
 * fits the chosen model's window. "Small context is a packaging problem, not a model problem."
 *
 * Parts, in the §3 order, each with a share of the usable window:
 *   prefix 10% · rules 15% · card 10% · code 40% · pattern 15% · sunset 15% · failure 2%
 * The usable window is the session budget (60% of the model's context). Over budget, parts shrink in
 * a fixed order: pattern trimmed to its main symbol -> code neighbours dropped -> Sunset rules beyond
 * the component docs dropped -> `{ fits: false, over }`, so M03 can widen the tier or the fixer can
 * split the card. Every part is masked before it reaches the prompt.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadPrompt, PROMPTS_DIR } from "../agents/prompts.js";
import type { Card } from "../core/schemas.js";
import type { PotatoMode, SunsetMode } from "../core/services.js";
import { ENVELOPE_INSTRUCTIONS } from "../orchestrator/hooks.js";
import type { ModelEntry } from "../router/models.js";
import { preferWholeFile } from "./edit-hygiene.js";
import { fileKind, neighbours, symbolSource, type MapSymbol, type RepoMap } from "./repo-map.js";
import type { Pack as RulePack, RuleCard } from "../rules/types.js";
import { rulesForLayers, type RuleSource } from "./rules.js";
import { registryExamplePage, sunsetDocsFor, type DocFile } from "./sunset-docs.js";
import { countTokens } from "./tokens.js";
import { mask } from "./truncate.js";

export const PART_NAMES = ["prefix", "rules", "card", "code", "pattern", "sunset", "failure"] as const;
export type PartName = (typeof PART_NAMES)[number];

export interface PackPart {
  name: PartName;
  text: string;
  tokens: number;
}

/** Share of the usable window per part (PLAN Design). */
export const PART_BUDGETS: Record<PartName, number> = {
  prefix: 0.1,
  rules: 0.15,
  card: 0.1,
  code: 0.4,
  pattern: 0.15,
  sunset: 0.15,
  failure: 0.02,
};

export const MAX_RULES = 10;
export const MAX_FAILURE_LINES = 5;
/** Files under this many lines are inlined whole (and rewritten whole on tier S). */
export const SMALL_FILE_LINES = 200;
/** Share of the window a coder session may use before M03 starts a fresh one (§3). */
export const SESSION_SHARE = 0.6;

export type Tier = "S" | "M" | "L";
export type Role = "coder" | "reviewer" | "planner";

export type PackOutcome =
  | { fits: true; prompt: string; tokens: number; parts: PackPart[]; dropped: string[] }
  | { fits: false; tokens: number; over: number; reason: string; parts: PackPart[] };

/** One row of SPEC.md's API contract table. */
export interface ApiRoute {
  method: string;
  path: string;
  request: string;
  response: string;
  status: string;
}

export interface PackOptions {
  /** The worktree (or target) the code is read from. */
  root: string;
  map?: RepoMap;
  role?: Role;
  /** The last failure note; cut to 5 lines. */
  failureNote?: string;
  /** Criterion text by ID from SPEC.md, so the card carries its criteria verbatim. */
  criteria?: Readonly<Record<string, string>>;
  /** The API contract routes from SPEC.md, so the coder builds the agreed method, path and shapes. */
  routes?: readonly ApiRoute[];
  /** Rule packs that apply to this target. Default coditas + backend + frontend. */
  packs?: readonly RulePack[];
  services?: { sunset: SunsetMode; potato: PotatoMode };
  /** The Sunset package folder, when it isn't under `root/node_modules` (tests). */
  sunsetPackageDir?: string;
  /** Override the secrets to mask (tests). */
  secrets?: readonly string[];
  /** The rule cards to choose from (default: M09's `loadRules`). */
  rules?: readonly RuleCard[];
}

/** 60% of the model's window: the most a coder session should hold before a fresh one starts. */
export function sessionBudget(model: Pick<ModelEntry, "context">): number {
  return Math.floor(model.context * SESSION_SHARE);
}

/** The model's tier from its window (§3 table). */
export function modelTier(model: Pick<ModelEntry, "context">): Tier {
  if (model.context <= 32_000) return "S";
  if (model.context <= 128_000) return "M";
  return "L";
}

/**
 * The stable prefix: the role prompt for the model's tier and the output schema. It depends only
 * on role and model, never on the card, so providers can cache it (§3).
 */
export function stablePrefix(role: Role, model: Pick<ModelEntry, "context">): string {
  const name = role === "coder" ? "coder" : role;
  const tier = modelTier(model);
  const file =
    tier === "S" && existsSync(path.join(PROMPTS_DIR, `${name}.s.md`)) ? `${name}.s.md` : `${name}.md`;
  return [loadPrompt(file), "", "## Output", ENVELOPE_INSTRUCTIONS].join("\n");
}

const fence = (file: string, text: string): string => {
  const lang = path.extname(file).slice(1) || "text";
  return `### ${file}\n\`\`\`${lang}\n${text.replace(/\s+$/, "")}\n\`\`\``;
};

const ruleLine = (rule: RuleCard): string => `- [${rule.id}] ${rule.rule} (checked by: ${rule.checker})`;

const readRel = (root: string, file: string): string | undefined => {
  const abs = path.join(root, file);
  return existsSync(abs) ? readFileSync(abs, "utf8") : undefined;
};

const lineCount = (text: string): number => text.split(/\r?\n/).length;

/** Rules for the card: the planner's picks first, then rules on its layers, then `any`; at most 10. */
export function pickRules(
  card: Card,
  packs: readonly RulePack[],
  exclude: ReadonlySet<string> = new Set(),
  source: RuleSource = {},
): RuleCard[] {
  const all = rulesForLayers(card.layers, packs, source).filter((rule) => !exclude.has(rule.id));
  const rank = (rule: RuleCard): number =>
    card.ruleIds.includes(rule.id) ? 0 : rule.layers.some((layer) => card.layers.includes(layer)) ? 1 : 2;
  return all
    .map((rule, i) => ({ rule, i }))
    .sort((a, b) => rank(a.rule) - rank(b.rule) || a.i - b.i)
    .slice(0, MAX_RULES)
    .map(({ rule }) => rule);
}

function cardText(
  card: Card,
  tier: Tier,
  criteria: Readonly<Record<string, string>> | undefined,
  map: RepoMap | undefined,
  routes: readonly ApiRoute[] = [],
): string {
  const small = (file: string): boolean => {
    const lines = map?.files.find((f) => f.path === file)?.lines;
    return preferWholeFile(lines ?? 0, tier);
  };
  const wholeFile = card.allowedFiles.filter(small);
  return [
    `## Card ${card.id}: ${card.title}`,
    `Kind: ${card.kind}. Layers: ${card.layers.join(", ") || "(none)"}.`,
    "Acceptance criteria (verbatim):",
    ...card.criteria.map((id) => `- ${id}${criteria?.[id] === undefined ? "" : `: ${criteria[id]}`}`),
    ...(routes.length > 0
      ? [
          "API contract (build exactly these routes):",
          ...routes.map(
            (r) =>
              `- ${r.method} ${r.path} | request: ${r.request || "(none)"} | response: ${r.response || "(none)"} | status: ${r.status}`,
          ),
        ]
      : []),
    "Allowed files (change only these):",
    ...card.allowedFiles.map((f) => `- ${f}`),
    ...(card.targetSymbols.length > 0 ? ["Target symbols:", ...card.targetSymbols.map((s) => `- ${s}`)] : []),
    ...(wholeFile.length > 0 ? [`Edit format: rewrite these files whole: ${wholeFile.join(", ")}.`] : []),
    `Test command: ${card.testCommand}`,
  ].join("\n");
}

/** Symbols named by the card: `<file>#<name>` ids, or bare names looked up in the allowed files. */
function targetSymbolsOf(card: Card, map: RepoMap): MapSymbol[] {
  const out: MapSymbol[] = [];
  for (const target of card.targetSymbols) {
    const exact = map.symbols.find((s) => s.id === target);
    if (exact) {
      out.push(exact);
      continue;
    }
    out.push(...map.symbols.filter((s) => s.name === target && card.allowedFiles.includes(s.file)));
  }
  return out;
}

interface CodeParts {
  main: string[];
  neighbours: string[];
}

function codeFor(card: Card, tier: Tier, options: PackOptions): CodeParts {
  const { root, map } = options;
  const main: string[] = [];
  const near: string[] = [];
  const whole = (file: string): void => {
    const text = readRel(root, file);
    if (text !== undefined) main.push(fence(file, text));
  };

  if (tier === "S" && map) {
    const symbols = targetSymbolsOf(card, map);
    for (const symbol of symbols)
      main.push(fence(`${symbol.file} (${symbol.name})`, symbolSource(map, symbol.id, root)));
    // A file the card may change but names no symbol in: inline it whole if small (e.g. a new test's neighbour).
    const covered = new Set(symbols.map((s) => s.file));
    for (const file of card.allowedFiles) {
      if (covered.has(file)) continue;
      const text = readRel(root, file);
      if (text !== undefined && lineCount(text) < SMALL_FILE_LINES) main.push(fence(file, text));
    }
    return { main, neighbours: near };
  }

  for (const file of card.allowedFiles) whole(file);
  if (tier === "M" && map) {
    const allowed = new Set(card.allowedFiles);
    const files = new Set(
      card.allowedFiles.flatMap((file) => neighbours(map, file, 1)).filter((f) => !allowed.has(f)),
    );
    for (const file of [...files].sort()) {
      const text = readRel(root, file);
      if (text !== undefined) near.push(fence(`${file} (read only)`, text));
    }
  }
  if (tier === "L" && map) {
    const dirs = new Set(
      card.allowedFiles.flatMap((file) =>
        map.modules.filter((m) => m.files.includes(file)).map((m) => m.dir),
      ),
    );
    const allowed = new Set(card.allowedFiles);
    for (const mod of map.modules.filter((m) => dirs.has(m.dir))) {
      for (const file of mod.files.filter((f) => !allowed.has(f))) {
        const text = readRel(root, file);
        if (text !== undefined) near.push(fence(`${file} (read only)`, text));
      }
    }
  }
  return { main, neighbours: near };
}

/** The kind of file the card mainly builds: its first allowed file with a kind, else its first layer. */
export function cardKind(card: Card): string | undefined {
  for (const file of card.allowedFiles) {
    const kind = fileKind(file);
    if (kind !== undefined && kind !== "test") return kind;
  }
  return card.layers[0];
}

/** Shared leading path segments, so the closest same-kind file wins. */
function closeness(a: string, b: string): number {
  const x = a.split("/");
  const y = b.split("/");
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  return i;
}

/** The nearest-pattern file: the card's choice, else the same-kind file with the closest path. */
export function nearestPatternFile(card: Card, map: RepoMap | undefined): string | undefined {
  if (card.nearestPattern !== undefined) return card.nearestPattern;
  if (!map) return undefined;
  const kind = cardKind(card);
  if (kind === undefined) return undefined;
  const allowed = new Set(card.allowedFiles);
  const anchor = card.allowedFiles[0] ?? "";
  const candidates = map.files.filter((f) => f.kind === kind && !allowed.has(f.path));
  candidates.sort(
    (a, b) => closeness(b.path, anchor) - closeness(a.path, anchor) || a.path.localeCompare(b.path),
  );
  return candidates[0]?.path;
}

interface Pattern {
  whole: string;
  /** The main symbol only, for when the whole file doesn't fit. */
  trimmed: string;
}

function patternFor(card: Card, options: PackOptions): Pattern | undefined {
  const file = nearestPatternFile(card, options.map);
  if (file !== undefined) {
    const text = readRel(options.root, file);
    if (text !== undefined) {
      const whole = fence(file, text);
      const symbols = (options.map?.symbols ?? []).filter((s) => s.file === file && s.exported);
      const main = symbols.sort((a, b) => b.endLine - b.startLine - (a.endLine - a.startLine))[0];
      const trimmed =
        main && options.map
          ? fence(`${file} (${main.name})`, symbolSource(options.map, main.id, options.root))
          : whole;
      return { whole, trimmed };
    }
  }
  // No page of this kind in the repo yet: Sunset's registry example page (§3).
  if (cardKind(card) === "page") {
    const example = registryExamplePage(sunsetOptions(options));
    if (example) {
      const text = fence(example.path, example.text);
      return { whole: text, trimmed: text };
    }
  }
  return undefined;
}

function sunsetOptions(options: PackOptions): Parameters<typeof sunsetDocsFor>[1] {
  return {
    root: options.root,
    ...(options.sunsetPackageDir === undefined ? {} : { packageDir: options.sunsetPackageDir }),
    ...(options.services === undefined ? {} : { services: options.services }),
    ...(options.rules === undefined ? {} : { rules: options.rules }),
  };
}

const sunsetText = (files: DocFile[], rules: RuleCard[]): string =>
  [
    ...(files.length > 0
      ? ["## Sunset UI docs for this card", ...files.map((f) => fence(f.path, f.text))]
      : []),
    ...(rules.length > 0 ? ["## Sunset UI rules for this card", ...rules.map(ruleLine)] : []),
  ].join("\n");

/** Pack one card for one model. Never throws for size: over budget gives `fits: false`. */
export function pack(card: Card, model: ModelEntry, options: PackOptions): PackOutcome {
  const role = options.role ?? "coder";
  const tier = card.contextTier;
  const secrets = options.secrets;
  const part = (name: PartName, text: string): PackPart => {
    const masked = mask(text, secrets);
    return { name, text: masked, tokens: countTokens(masked) };
  };
  if (tier === "L" && role === "coder") {
    return {
      fits: false,
      tokens: 0,
      over: 0,
      reason: "tier L is for planning and review, not coding",
      parts: [],
    };
  }

  const usable = sessionBudget(model);
  const sunset = sunsetDocsFor(card, sunsetOptions(options));
  const sunsetIds = new Set(sunset.rules.map((r) => r.id));
  const packs = options.packs ?? ["coditas", "backend", "frontend"];
  const offIds = (rule: RuleCard): boolean =>
    (options.services?.sunset === "off" && rule.id.startsWith("UI-")) ||
    (options.services?.potato === "off" && rule.id.startsWith("AUTH-"));

  // Rules: capped at 10 and at the part's budget.
  const rules: string[] = ["## Rules that apply to this card"];
  for (const rule of pickRules(card, packs, sunsetIds, {
    ...(options.rules === undefined ? {} : { rules: options.rules }),
    ...(options.services === undefined ? {} : { services: options.services }),
  }).filter((r) => !offIds(r))) {
    if (countTokens([...rules, ruleLine(rule)].join("\n")) > PART_BUDGETS.rules * usable) break;
    rules.push(ruleLine(rule));
  }

  const code = codeFor(card, tier, options);
  const pattern = patternFor(card, options);
  const failure =
    options.failureNote === undefined || options.failureNote.trim() === ""
      ? ""
      : [
          "## Last attempt failed",
          ...options.failureNote.trim().split(/\r?\n/).slice(0, MAX_FAILURE_LINES),
        ].join("\n");

  const dropped: string[] = [];
  let patternText = pattern ? `## Example to copy (nearest existing pattern)\n${pattern.whole}` : "";
  if (pattern && countTokens(patternText) > PART_BUDGETS.pattern * usable) {
    patternText = `## Example to copy (nearest existing pattern)\n${pattern.trimmed}`;
    dropped.push("pattern trimmed to its main symbol");
  }
  let neighbourText = code.neighbours.join("\n\n");
  let sunsetRules = sunset.rules;

  const build = (): PackPart[] => {
    const codeText = [
      ...(code.main.length > 0 ? ["## Code to change", ...code.main] : []),
      ...(neighbourText === "" ? [] : ["## Related code (imports and callers, read only)", neighbourText]),
    ].join("\n\n");
    return [
      part("prefix", stablePrefix(role, model)),
      part("rules", rules.length > 1 ? rules.join("\n") : ""),
      part("card", cardText(card, tier, options.criteria, options.map, options.routes)),
      part("code", codeText),
      part("pattern", patternText),
      part("sunset", sunsetText(sunset.files, sunsetRules)),
      part("failure", failure),
    ];
  };
  const total = (parts: PackPart[]): number => countTokens(joinParts(parts));

  let parts = build();
  const steps: (() => boolean)[] = [
    () => {
      if (!pattern || patternText.endsWith(pattern.trimmed)) return false;
      patternText = `## Example to copy (nearest existing pattern)\n${pattern.trimmed}`;
      dropped.push("pattern trimmed to its main symbol");
      return true;
    },
    () => {
      if (neighbourText === "") return false;
      neighbourText = "";
      dropped.push("code neighbours");
      return true;
    },
    () => {
      if (sunsetRules.length === 0 || sunset.files.length === 0) return false;
      sunsetRules = [];
      dropped.push("Sunset rules beyond the component docs");
      return true;
    },
  ];
  for (const step of steps) {
    if (total(parts) <= usable) break;
    if (step()) parts = build();
  }

  const tokens = total(parts);
  if (tokens > usable) {
    return {
      fits: false,
      tokens,
      over: tokens - usable,
      reason: `prompt is ${String(tokens)} tokens; the budget is ${String(usable)}`,
      parts,
    };
  }
  return { fits: true, prompt: joinParts(parts), tokens, parts, dropped };
}

const joinParts = (parts: readonly PackPart[]): string =>
  parts
    .filter((p) => p.text !== "")
    .map((p) => p.text)
    .join("\n\n");

/** Write what the coder saw to `<runDir>/logs/prompts/<cardId>-<attempt>.json` (§3 "Handoffs are files"). */
export function writePromptSnapshot(
  runDir: string,
  cardId: string,
  attempt: number,
  outcome: PackOutcome,
  model: string,
): string {
  const dir = path.join(runDir, "logs", "prompts");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${cardId}-${String(attempt)}.json`);
  writeFileSync(
    file,
    JSON.stringify(
      {
        cardId,
        attempt,
        model,
        fits: outcome.fits,
        tokens: outcome.tokens,
        parts: outcome.parts.map((p) => ({ name: p.name, tokens: p.tokens, text: p.text })),
        ...(outcome.fits ? { dropped: outcome.dropped } : { over: outcome.over, reason: outcome.reason }),
      },
      null,
      2,
    ),
  );
  return file;
}
