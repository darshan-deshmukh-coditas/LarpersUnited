/**
 * Generating the backend and frontend rule cards from the two skills (M09.03, spec §3 and §7b).
 *
 * Each `## Step N` of a skill becomes one file; each bullet, numbered item, rule-like paragraph and
 * layer-table row in it becomes one card. The intake step (AskUserQuestion), the read-context step
 * and the plan-and-tasks step are dropped: the spec station decides change type, module and part
 * name itself (§7b "Hands-off adaptation"). Splitting is crude on purpose: a person skims the first
 * generated set once, and `ids.lock.json` keeps ids stable afterwards.
 */
import { serializeCards } from "../load.js";
import { REVIEWER, type CheckerKind, type Layer, type Pack, type RuleCard } from "../types.js";
import type { CheckerMap } from "./checkers-map.js";
import { assignIds, type Lock } from "./lock.js";
import { sha256, type SkillName } from "./sources.js";

interface StepRule {
  /** Matches the step title, without its "Step N" prefix. */
  title: RegExp;
  /** The id stem after the pack prefix: `API` in `FE-API-01`. Ignored for `skip`. */
  stem: string;
  layers: Layer[];
  skip?: boolean;
  /** Never let keywords change the layers. */
  fixed?: boolean;
}

interface SkillConfig {
  skill: SkillName;
  pack: Extract<Pack, "backend" | "frontend">;
  prefix: "BE" | "FE";
  steps: StepRule[];
  /** If a card's text matches, it goes to these layers instead of the step's. Matches add up. */
  keywords: [RegExp, Layer[]][];
  /** Layer-table rows (first cell, lower case) to the layers they apply to. */
  tableLayers?: Record<string, Layer[]>;
}

const INTAKE_AND_PLAN: StepRule[] = [
  { title: /^intake/i, stem: "", layers: [], skip: true },
  { title: /^read context/i, stem: "", layers: [], skip: true },
  { title: /^plan(?: and| \+) tasks?/i, stem: "", layers: [], skip: true },
];

export const CONFIGS: Record<SkillName, SkillConfig> = {
  "backend-standards": {
    skill: "backend-standards",
    pack: "backend",
    prefix: "BE",
    steps: [
      ...INTAKE_AND_PLAN,
      { title: /^request pipeline/i, stem: "ROUTE", layers: ["route"], fixed: true },
      { title: /^cross-module/i, stem: "XMOD", layers: ["service", "repo"], fixed: true },
      { title: /^transactions/i, stem: "TXN", layers: ["service", "repo"], fixed: true },
      { title: /^database changes/i, stem: "DB", layers: ["migration", "schema"] },
      { title: /^permissions/i, stem: "PERM", layers: ["auth", "route"], fixed: true },
      { title: /^conventions/i, stem: "CONV", layers: ["route", "service"] },
      { title: /^spec update/i, stem: "SPEC", layers: ["route"], fixed: true },
      { title: /^definition of done/i, stem: "DONE", layers: ["test"], fixed: true },
      { title: /^scope discipline/i, stem: "SCOPE", layers: ["any"], fixed: true },
    ],
    keywords: [
      [/\bmigrations?\b|seeders?|sequelize\.sync/i, ["migration"]],
      [/associations?\b|\bschema\.ts/i, ["schema"]],
      [/raw sql|\brepos?\b(?! may)/i, ["repo"]],
      [/pagination/i, ["route", "service"]],
      [/ResponseWrapper|HttpStatusCodes/i, ["route"]],
      [/AppError|error messages?|string literals/i, ["service"]],
    ],
    tableLayers: {
      route: ["route"],
      service: ["service"],
      repo: ["repo"],
      schema: ["schema"],
      types: ["route"],
      constants: ["service"],
      docs: ["route"],
    },
  },
  "frontend-standards": {
    skill: "frontend-standards",
    pack: "frontend",
    prefix: "FE",
    steps: [
      ...INTAKE_AND_PLAN,
      { title: /^folder layout/i, stem: "LAYOUT", layers: ["page"], fixed: true },
      { title: /^api layer/i, stem: "API", layers: ["rtk-endpoint"], fixed: true },
      { title: /^routing/i, stem: "ROUTE", layers: ["page"], fixed: true },
      { title: /^permissions/i, stem: "PERM", layers: ["auth", "page"], fixed: true },
      { title: /^forms and modals/i, stem: "FORM", layers: ["form", "overlay"] },
      { title: /^tables and lists/i, stem: "TABLE", layers: ["table"], fixed: true },
      { title: /^styling/i, stem: "STYLE", layers: ["page"], fixed: true },
      { title: /^state/i, stem: "STATE", layers: ["page"], fixed: true },
      { title: /^code style/i, stem: "CODE", layers: ["any"], fixed: true },
      { title: /^tests/i, stem: "TEST", layers: ["test"], fixed: true },
      { title: /^done gate/i, stem: "DONE", layers: ["test"], fixed: true },
    ],
    keywords: [
      [/injectEndpoints|createApi|baseApi|RTK|API_TAG_TYPES|providesTags|invalidatesTags/, ["rtk-endpoint"]],
      [/modals?\b|dialog|sheet|drawer/i, ["overlay"]],
      [/\bforms?\b|FormField|zodResolver|react-hook-form|schemas?\//i, ["form"]],
    ],
  },
};

/** One thing a step says, before it becomes a card. */
interface Item {
  text: string;
  /** Set for layer-table rows: the first cell, which is also the id stem. */
  row?: string;
}

interface Step {
  /** `Step 4` or the bare heading for an unnumbered one. */
  label: string;
  title: string;
  body: string[];
}

const HEADING = /^##\s+(.+?)\s*$/;
const STEP_PREFIX = /^(Step\s+\d+)\s*[:—–-]\s*(.+)$/;

/** The `##` sections of a skill, after its front-matter. */
export function splitSteps(skill: string): Step[] {
  const lines = skill.replace(/\r\n/g, "\n").split("\n");
  const steps: Step[] = [];
  let current: Step | undefined;
  let fenced = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const match = fenced ? null : HEADING.exec(line);
    if (match !== null) {
      const heading = match[1] ?? "";
      const numbered = STEP_PREFIX.exec(heading);
      current = { label: numbered?.[1] ?? heading, title: numbered?.[2] ?? heading, body: [] };
      steps.push(current);
    } else current?.body.push(line);
  }
  return steps;
}

const RULEISH = /\b(must|never|only|always|every|don'?t|do not|need|enforce|prefer|no)\b/i;

const plain = (text: string): string =>
  text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

const cell = (text: string): string => plain(text.replace(/^\s*—\s*$/, ""));

/** The rules a step holds: list items, rule-like paragraphs and "Must / Must not" table rows. */
export function extractItems(body: readonly string[], options: { bulletsOnly?: boolean } = {}): Item[] {
  const items: Item[] = [];
  let paragraph: string[] = [];
  let fenced = false;
  let table: string[] = [];
  let listItem: { lines: string[] } | undefined;
  let lead: string | undefined;
  let commands: string[] = [];

  const flushParagraph = (): void => {
    const text = plain(paragraph.join(" "));
    paragraph = [];
    lead = text.endsWith(":") ? text : undefined;
    if (options.bulletsOnly === true || text === "" || text.endsWith(":") || !RULEISH.test(text)) return;
    items.push({ text });
  };
  const flushList = (): void => {
    if (listItem === undefined) return;
    const text = plain(listItem.lines.join(" ").replace(/^\[[ x]\]\s*/, ""));
    listItem = undefined;
    if (text !== "" && !/^[✅❌]/.test(text)) items.push({ text });
  };
  const flushTable = (): void => {
    const [header, , ...rows] = table;
    table = [];
    if (header === undefined || options.bulletsOnly === true) return;
    const names = header
      .split("|")
      .slice(1, -1)
      .map((name) => plain(name).toLowerCase());
    const must = names.indexOf("must");
    const mustNot = names.indexOf("must not");
    if (must < 0 || mustNot < 0) return;
    for (const row of rows) {
      const cells = row.split("|").slice(1, -1).map(cell);
      const layer = cells[0]?.replace(/`/g, "") ?? "";
      const file = cells[1] ?? "";
      const yes = cells[must] ?? "";
      const no = cells[mustNot] ?? "";
      const text = `${layer}${file === "" ? "" : ` (${file})`}. Must: ${yes}.${no === "" ? "" : ` Must not: ${no}.`}`;
      items.push({ text, row: layer.toLowerCase() });
    }
  };
  const flushAll = (): void => {
    flushParagraph();
    flushList();
    if (table.length > 0) flushTable();
  };

  for (const line of body) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      if (fenced) commands = [];
      else if (
        lead !== undefined &&
        commands.length > 0 &&
        commands.every((c) => /^(?:npm|npx|yarn|pnpm)\s/.test(c))
      ) {
        items.push({ text: `${lead} ${commands.join("; ")}.` });
        lead = undefined;
      }
      continue;
    }
    if (fenced) {
      if (line.trim() !== "") commands.push(line.trim());
      continue;
    }
    if (/^#{3,}\s/.test(line)) {
      flushAll();
      continue;
    }
    if (line.trim() === "") {
      flushParagraph();
      if (table.length > 0) flushTable();
      continue;
    }
    if (line.trimStart().startsWith("|")) {
      flushParagraph();
      flushList();
      table.push(line.trim());
      continue;
    }
    if (table.length > 0) flushTable();
    if (/^(?:[-*]|\d+\.)\s+/.test(line)) {
      flushParagraph();
      flushList();
      listItem = { lines: [line.replace(/^(?:[-*]|\d+\.)\s+/, "")] };
    } else if (/^\s+[-*]\s+/.test(line) && listItem !== undefined) {
      const nested = line.replace(/^\s+[-*]\s+/, "");
      listItem.lines.push(/[.;:]$/.test(nested) ? nested : `${nested};`);
    } else if (/^\s+\S/.test(line) && listItem !== undefined) {
      listItem.lines.push(line.trim());
    } else {
      flushList();
      paragraph.push(line.trim());
    }
  }
  flushAll();
  return items;
}

const MAX_RULE = 480;

/** Short enough for a small coder's context: whole sentences, cut at {@link MAX_RULE}. */
export function shorten(text: string): string {
  const clean = text.replace(/;\s*;/g, ";").replace(/[;\s]+$/, "");
  if (clean.length <= MAX_RULE) return clean;
  const sentences = clean.match(/[^.!?]+[.!?]+(?:\s|$)/g) ?? [clean];
  let out = "";
  for (const sentence of sentences) {
    if ((out + sentence).length > MAX_RULE) break;
    out += sentence;
  }
  return out.trim() === "" ? `${clean.slice(0, MAX_RULE).trimEnd()}…` : `${out.trim()} …`;
}

export function layersFor(config: SkillConfig, rule: StepRule, item: Item): Layer[] {
  if (item.row !== undefined && config.tableLayers?.[item.row] !== undefined) {
    return config.tableLayers[item.row] ?? rule.layers;
  }
  if (rule.fixed === true) return rule.layers;
  const hits = new Set<Layer>();
  for (const [pattern, layers] of config.keywords) {
    if (pattern.test(item.text)) for (const layer of layers) hits.add(layer);
  }
  return hits.size === 0 ? rule.layers : [...hits];
}

export type { Item };

export interface GeneratedFile {
  /** Relative to the rules folder: `backend/route.md`. */
  path: string;
  text: string;
}

export interface CardGeneration {
  files: GeneratedFile[];
  lock: Lock;
  cards: RuleCard[];
}

export interface CardInput {
  /** The text of `rules/sources/<skill>.SKILL.md`, without its header. */
  skill: string;
  lock: Lock;
  checkers: CheckerMap;
}

/** Cards for one skill: one file per step, ids kept by the lock, checkers from the map. */
export function generateRuleCards(name: SkillName, input: CardInput): CardGeneration {
  const config = CONFIGS[name];
  const planned: { step: Step; rule: StepRule; item: Item; stem: string; layers: Layer[] }[] = [];
  for (const step of splitSteps(input.skill)) {
    const rule = config.steps.find((candidate) => candidate.title.test(step.title));
    if (rule === undefined) {
      throw new Error(
        `${name}: no rule-card mapping for "${step.label}: ${step.title}". Add it to CONFIGS in src/rules/gen/cards.ts.`,
      );
    }
    if (rule.skip === true) continue;
    for (const item of extractItems(step.body)) {
      const stem = item.row === undefined ? rule.stem : item.row.toUpperCase().replace(/[^A-Z0-9]/g, "");
      planned.push({
        step,
        rule,
        item: { ...item, text: shorten(item.text) },
        stem,
        layers: layersFor(config, rule, item),
      });
    }
  }

  const { ids, lock } = assignIds(
    input.lock,
    planned.map((p) => ({ stem: `${config.prefix}-${p.stem}`, text: p.item.text })),
  );

  const cards: RuleCard[] = planned.map((p, at) => {
    const id = ids[at] ?? "";
    const entry = input.checkers.get(id);
    return {
      id,
      rule: p.item.text,
      where: `${name}, ${p.step.label === p.step.title ? p.step.title : `${p.step.label}: ${p.step.title}`}`,
      checker: entry?.checker ?? REVIEWER,
      checkerKind: (entry?.kind ?? "reviewer") satisfies CheckerKind,
      layers: p.layers,
      pack: config.pack,
      supersededBy: entry?.supersededBy,
      file: "",
    };
  });

  const byFile = new Map<string, { title: string; label: string; cards: RuleCard[] }>();
  planned.forEach((p, at) => {
    const card = cards[at];
    if (card === undefined) return;
    const file = `${config.pack}/${p.rule.stem.toLowerCase()}.md`;
    card.file = file;
    const group = byFile.get(file) ?? { title: p.step.title, label: p.step.label, cards: [] };
    group.cards.push(card);
    byFile.set(file, group);
  });

  const header = (title: string, label: string): string =>
    `# ${config.pack === "backend" ? "Backend" : "Frontend"}: ${title}\n\n` +
    `<!-- Generated by scripts/gen-rule-cards.ts from rules/sources/${name}.SKILL.md (${label}, sha256 ${sha256(input.skill).slice(0, 12)}). Do not edit. -->`;

  const files = [...byFile.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, group]) => ({
      path,
      text: serializeCards(
        group.cards.sort((a, b) => a.id.localeCompare(b.id)),
        header(group.title, group.label),
      ),
    }));
  return { files, lock, cards };
}
