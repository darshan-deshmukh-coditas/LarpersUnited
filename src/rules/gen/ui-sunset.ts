/**
 * The `UI-SUNSET` rule card, generated from the pinned Sunset package (M09.06, spec §7d "How the
 * card is generated").
 *
 * 1. Read `agents/rules.md` from the installed package, at the version in `templates/sunset-version.txt`.
 * 2. Split it into one entry per bullet of its rule sections.
 * 3. Give each a `UI-nn` id. `ui-sunset.checkers.yaml` names the ids that matter (UI-01 to UI-21 of the
 *    spec's table) and the bullets that belong to each, so the ids keep their meaning when the
 *    package rewords a bullet. A bullet nobody named gets the next free id from `ids.lock.json`.
 * 4. Attach checkers from the YAML. A rule with none is "reviewer only".
 *
 * A few UI rules (setup, accessibility, templates, versioning) are not in `agents/rules.md`: the YAML
 * holds their text, marked `source: docs-site`. The generated card wins where both say something.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { serializeCards } from "../load.js";
import { CHECKER_KINDS, LAYERS, REVIEWER, type Layer, type RuleCard } from "../types.js";
import { extractItems, shorten } from "./cards.js";
import { assignIds, type Lock } from "./lock.js";
import { sha256 } from "./sources.js";

export const SUNSET_PACKAGE = ["node_modules", "@coditas-ai", "sunset-ui"] as const;
export const UI_LAYERS: Layer[] = ["page", "form", "overlay", "table"];

/** The sections of `agents/rules.md` whose bullets are rules, and whether an unnamed bullet becomes one. */
const SECTIONS: { heading: string; unnamed: boolean }[] = [
  { heading: "The rules", unnamed: true },
  { heading: "Common mistakes", unnamed: true },
  { heading: "Stacking", unnamed: false },
  { heading: "Sunset's variables", unnamed: false },
];

const EntrySchema = z.object({
  /** Bullets of `rules.md` that belong to this rule: substrings, or `^start` to anchor. */
  match: z.array(z.string().min(1)).optional(),
  /** The rule text, for a rule that is not in `rules.md`. */
  rule: z.string().min(1).optional(),
  where: z.string().min(1).optional(),
  kind: z.enum(CHECKER_KINDS).optional(),
  checker: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional(),
  layers: z.array(z.enum(LAYERS)).min(1).optional(),
});
const MapSchema = z.record(z.string().regex(/^UI-\d{2,}$/), EntrySchema);
export type UiEntry = z.infer<typeof EntrySchema>;

export function parseUiMap(text: string, file: string): Map<string, UiEntry> {
  const result = MapSchema.safeParse(parse(text) ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`Bad ${file} (${issue?.path.join(".") ?? "?"}): ${issue?.message ?? "invalid"}`);
  }
  const map = new Map(Object.entries(result.data).sort(([a], [b]) => a.localeCompare(b)));
  for (const [id, entry] of map) {
    if (entry.match === undefined && entry.rule === undefined) {
      throw new Error(`Bad ${file} (${id}): needs \`match\` (bullets of rules.md) or \`rule\` (text).`);
    }
    if (entry.checker !== undefined && entry.kind === undefined) {
      throw new Error(`Bad ${file} (${id}.kind): a checker needs its kind.`);
    }
  }
  return map;
}

export function readUiMap(file: string): Map<string, UiEntry> {
  return existsSync(file) ? parseUiMap(readFileSync(file, "utf8"), file) : new Map<string, UiEntry>();
}

// ---------- reading the installed package ----------

export interface SunsetRules {
  version: string;
  /** `agents/rules.md`, as installed. */
  text: string;
}

/**
 * `agents/rules.md` from `packageDir`, which must be the pinned version (T11): the card is
 * generated from what the run installs, never from a newer or older copy.
 */
export function readInstalledRules(packageDir: string, pinned: string | undefined): SunsetRules {
  const packageJson = path.join(packageDir, "package.json");
  const rulesFile = path.join(packageDir, "agents", "rules.md");
  if (!existsSync(packageJson) || !existsSync(rulesFile)) {
    throw new Error(`@coditas-ai/sunset-ui is not installed under ${packageDir}: run the setup card first.`);
  }
  const version = (JSON.parse(readFileSync(packageJson, "utf8")) as { version?: string }).version ?? "";
  if (pinned === undefined)
    throw new Error("templates/sunset-version.txt is missing: no pinned Sunset version.");
  if (version !== pinned) {
    throw new Error(
      `The installed @coditas-ai/sunset-ui is ${version}, the pinned version is ${pinned}. Refusing to generate UI-SUNSET from a different version.`,
    );
  }
  return { version, text: readFileSync(rulesFile, "utf8").replace(/\r\n/g, "\n") };
}

const VENDOR_HEADER = /^<!-- vendored from (\S+); version (\S+); sha256: ([0-9a-f]{64}) -->\n/;

export const sunsetSourcePath = (root: string): string => path.join(root, "sources", "sunset-rules.md");

export function vendoredSunset(rules: SunsetRules): string {
  return `<!-- vendored from ${SUNSET_PACKAGE.join("/")}/agents/rules.md; version ${rules.version}; sha256: ${sha256(rules.text)} -->\n${rules.text}`;
}

export function readVendoredSunset(text: string): SunsetRules {
  const match = VENDOR_HEADER.exec(text);
  if (match === null)
    throw new Error(
      "rules/sources/sunset-rules.md must start with its `vendored from … version … sha256` header.",
    );
  return { version: match[2] ?? "", text: text.slice(match[0].length) };
}

// ---------- splitting ----------

interface Bullet {
  section: string;
  unnamed: boolean;
  text: string;
}

const flat = (text: string): string => text.toLowerCase().replace(/[`*]/g, "").replace(/\s+/g, " ").trim();

/** One entry per bullet under the rule sections of `rules.md`, in document order. */
export function splitSunsetRules(text: string): Bullet[] {
  const bullets: Bullet[] = [];
  let current: { section: string; unnamed: boolean; body: string[] } | undefined;
  const close = (): void => {
    if (current === undefined) return;
    for (const item of extractItems(current.body, { bulletsOnly: true })) {
      bullets.push({ section: current.section, unnamed: current.unnamed, text: item.text });
    }
  };
  let fenced = false;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const heading = fenced ? null : /^#{2,4}\s+(.+?)\s*$/.exec(line);
    if (heading !== null) {
      close();
      const wanted = SECTIONS.find((section) => section.heading === heading[1]);
      current =
        wanted === undefined ? undefined : { section: wanted.heading, unnamed: wanted.unnamed, body: [] };
    } else current?.body.push(line);
  }
  close();
  return bullets;
}

const matches = (term: string, text: string): boolean =>
  term.startsWith("^") ? flat(text).startsWith(flat(term.slice(1))) : flat(text).includes(flat(term));

// ---------- generating ----------

export interface UiSunsetInput {
  rules: SunsetRules;
  map: Map<string, UiEntry>;
  lock: Lock;
}
export interface UiSunsetResult {
  files: { path: string; text: string }[];
  cards: RuleCard[];
  /** Things a person should look at: an entry that matched nothing in this version of the package. */
  warnings: string[];
}

export const UI_FILE = "coditas/UI-SUNSET.md";
export const UI_LOCK = "coditas/ids.lock.json";

export function generateUiSunset(input: UiSunsetInput): UiSunsetResult {
  const { rules, map } = input;
  const bullets = splitSunsetRules(rules.text);
  const warnings: string[] = [];
  const claimed = new Map<string, string[]>();
  const unnamed: Bullet[] = [];

  for (const bullet of bullets) {
    const owner = [...map].find(([, entry]) => entry.match?.some((term) => matches(term, bullet.text)));
    if (owner !== undefined) claimed.set(owner[0], [...(claimed.get(owner[0]) ?? []), bullet.text]);
    else if (bullet.unnamed) unnamed.push(bullet);
  }

  const place = (
    id: string,
    entry: UiEntry | undefined,
    rule: string,
    where: string,
    source?: string,
  ): RuleCard => ({
    id,
    rule: shorten(rule),
    where,
    checker: [entry?.checker ?? REVIEWER].flat().join(", "),
    checkerKind: entry?.checker === undefined ? "reviewer" : (entry.kind ?? "reviewer"),
    layers: entry?.layers ?? UI_LAYERS,
    pack: "coditas",
    service: "sunset",
    source,
    file: UI_FILE,
  });

  const cards: RuleCard[] = [];
  const from = `agents/rules.md, @coditas-ai/sunset-ui ${rules.version}`;
  for (const [id, entry] of map) {
    const found = claimed.get(id);
    if (found !== undefined) cards.push(place(id, entry, found.join(" "), from));
    else if (entry.rule !== undefined)
      cards.push(place(id, entry, entry.rule, entry.where ?? "spec §7d", "docs-site"));
    else
      warnings.push(
        `${id}: no bullet of agents/rules.md ${rules.version} matches ${JSON.stringify(entry.match)}.`,
      );
  }

  const { ids, lock } = assignIds(
    input.lock,
    unnamed.map((bullet) => ({ stem: "UI", text: bullet.text })),
    [...map.keys()],
  );
  unnamed.forEach((bullet, at) => {
    cards.push(place(ids[at] ?? "", undefined, bullet.text, `${from}, ${bullet.section}`));
  });
  cards.sort((a, b) => a.id.localeCompare(b.id));

  const header =
    `# Coditas-wide: Screens use Sunset UI (UI-SUNSET)\n\n` +
    `<!-- Generated by scripts/gen-ui-sunset.ts from agents/rules.md of @coditas-ai/sunset-ui ${rules.version} ` +
    `(sha256 ${sha256(rules.text).slice(0, 12)}) and rules/coditas/ui-sunset.checkers.yaml. Do not edit. ` +
    `Rules marked source: docs-site are not in the package; the generated text wins where both speak. -->`;
  return {
    files: [
      { path: UI_FILE, text: serializeCards(cards, header) },
      { path: UI_LOCK, text: `${JSON.stringify(lock, null, 2)}\n` },
    ],
    cards,
    warnings,
  };
}
