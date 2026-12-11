/**
 * Loading rule cards (M09.01, spec §7a). Cards live in `rules/<pack>/*.md`. A file is an optional
 * heading followed by one block per rule:
 *
 *     ---
 *     id: BE-ROUTE-01
 *     layers: [route]
 *     checker: routes-test
 *     checkerKind: test
 *     where: backend-standards, Step 3
 *     ---
 *     One to three lines of rule text.
 *
 * A body therefore never holds a line that is only `---`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { z } from "zod";
import type { Services } from "../core/services.js";
import {
  CARD_SERVICES,
  CHECKER_KINDS,
  LAYERS,
  PACKS,
  type Layer,
  type Pack,
  type RuleCard,
} from "./types.js";

/** The factory's own `rules/` folder. Works from `src/rules` and from `dist/rules`. */
export const RULES_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "rules");

/** Folders and files under `rules/` that hold no cards. */
const NOT_CARDS = new Set(["sources", "checkers", "REGISTRY.md", "README.md"]);

const nonEmpty = z.string().trim().min(1);

const FrontMatterSchema = z.object({
  id: z.string().regex(/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d{2,}$/, "like BE-ROUTE-01"),
  layers: z.array(z.enum(LAYERS)).min(1),
  /** May be empty here: `checkRegistry` reports that as a missing checker. */
  checker: z.string().trim(),
  checkerKind: z.enum(CHECKER_KINDS),
  where: nonEmpty,
  "superseded-by": nonEmpty.optional(),
  service: z.enum(CARD_SERVICES).optional(),
  source: nonEmpty.optional(),
});

/** Is this folder a Codisoc repo: `apps/backend` and `apps/frontend` both present (spec §10)? */
export function isCodisocTarget(target: string): boolean {
  return (
    existsSync(path.join(target, "apps", "backend")) && existsSync(path.join(target, "apps", "frontend"))
  );
}

function cardFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (NOT_CARDS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...cardFiles(full));
    else if (entry.name.endsWith(".md")) found.push(full);
  }
  return found.sort();
}

const fail = (file: string, field: string, message: string): never => {
  throw new Error(`Bad rule card in ${file} (${field}): ${message}`);
};

/** Parse one rule file. `file` is only for messages; `pack` comes from the folder. */
export function parseCardFile(text: string, file: string, pack: Pack): RuleCard[] {
  const parts = text.replace(/\r\n/g, "\n").split(/^---\n/m);
  if (parts.length < 3 || parts.length % 2 === 0) {
    return fail(file, "front-matter", "expected `---` front-matter followed by a body, one pair per rule");
  }
  const cards: RuleCard[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    let raw: unknown;
    try {
      raw = parse(parts[i] ?? "");
    } catch (error) {
      return fail(file, "front-matter", error instanceof Error ? error.message : String(error));
    }
    const result = FrontMatterSchema.safeParse(raw);
    if (!result.success) {
      const issue = result.error.issues[0];
      return fail(file, issue?.path.join(".") || "front-matter", issue?.message ?? "invalid");
    }
    const meta = result.data;
    const rule = (parts[i + 1] ?? "").trim();
    if (rule === "") return fail(file, `${meta.id} body`, "a rule needs one to three lines of text");
    cards.push({
      id: meta.id,
      rule,
      where: meta.where,
      checker: meta.checker,
      checkerKind: meta.checkerKind,
      layers: meta.layers,
      pack,
      supersededBy: meta["superseded-by"],
      service: meta.service,
      source: meta.source,
      file,
    });
  }
  return cards;
}

export interface LoadOptions {
  /** The rules folder. Default: the factory's own. */
  root?: string;
  /** Leave out the Codisoc pack unless this target is a Codisoc repo. No target: load every pack. */
  target?: string;
  /** Leave out the cards of a service that is off (spec §0). No services: load every card. */
  services?: Pick<Services, "potato" | "sunset">;
}

/** Every card under `rules/`, sorted by id. Throws, naming the file and field, on a bad card. */
export function loadRules(options: LoadOptions = {}): RuleCard[] {
  const root = options.root ?? RULES_ROOT;
  const cards: RuleCard[] = [];
  for (const full of cardFiles(root)) {
    const relative = path.relative(root, full).split(path.sep).join("/");
    const pack = relative.split("/")[0];
    if (!(PACKS as readonly string[]).includes(pack ?? "")) continue;
    cards.push(...parseCardFile(readFileSync(full, "utf8"), relative, pack as Pack));
  }
  const seen = new Map<string, string>();
  for (const card of cards) {
    const earlier = seen.get(card.id);
    if (earlier !== undefined) {
      throw new Error(`Rule id ${card.id} is used twice: in ${earlier} and in ${card.file}.`);
    }
    seen.set(card.id, card.file);
  }

  const { target, services } = options;
  return cards
    .filter((card) => card.pack !== "codisoc" || target === undefined || isCodisocTarget(target))
    .filter((card) => {
      if (services === undefined || card.service === undefined) return true;
      return card.service === "potato" ? services.potato !== "off" : services.sunset !== "off";
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The cards for the layers a card touches, from the asked packs. Cards for layer `any` are always
 * in, and a card another rule has superseded (`superseded-by`) is never sent (spec §3).
 */
export function rulesFor(
  layers: readonly Layer[],
  packs: readonly Pack[],
  cards: readonly RuleCard[] = loadRules(),
): RuleCard[] {
  const want = new Set<Layer>(layers);
  return cards
    .filter((card) => packs.includes(card.pack))
    .filter((card) => card.supersededBy === undefined)
    .filter((card) => card.layers.includes("any") || card.layers.some((layer) => want.has(layer)))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** The text of a rule file for `cards`, in the format `parseCardFile` reads. */
export function serializeCards(cards: readonly RuleCard[], heading: string): string {
  const field = (key: string, value: string): string =>
    stringify({ [key]: value }, { lineWidth: 0 }).trimEnd();
  const blocks = cards.map((card) => {
    const lines = [
      field("id", card.id),
      `layers: [${card.layers.join(", ")}]`,
      field("checker", card.checker),
      field("checkerKind", card.checkerKind),
      field("where", card.where),
    ];
    if (card.supersededBy !== undefined) lines.push(field("superseded-by", card.supersededBy));
    if (card.service !== undefined) lines.push(field("service", card.service));
    if (card.source !== undefined) lines.push(field("source", card.source));
    return `---\n${lines.join("\n")}\n---\n${card.rule.trim()}\n`;
  });
  return `${heading}\n\n${blocks.join("\n")}`;
}
