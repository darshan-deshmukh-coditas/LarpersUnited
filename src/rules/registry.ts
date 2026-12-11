/**
 * The registry check (M09.05, spec §7a): "A test in the factory's own suite fails if any rule has no
 * checker." It also fails when a rule names a checker that does not exist, and when a generated rule
 * file differs from a fresh regeneration (drift between the skills, the Sunset package and the cards).
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Services } from "../core/services.js";
import { generateInPlace } from "./gen/run.js";
import { readCheckerMap } from "./gen/checkers-map.js";
import { SKILLS, readVendored, skillPath, sha256, sourcePath } from "./gen/sources.js";
import { SUNSET_PACKAGE } from "./gen/ui-sunset.js";
import { loadRules, RULES_ROOT } from "./load.js";
import { REVIEWER, checkerNames } from "./types.js";

export interface RegistryProblems {
  /** Rules with no checker at all: `AUTH-03`. */
  missing: string[];
  /** Checkers that are not in the known set: `UI-04: sunset/no-such-rule`. */
  unknown: string[];
  /** Generated files that differ from a fresh regeneration, and stale sources. */
  drift: string[];
}

export interface RegistryOptions {
  root?: string;
  /** With a service off, its rules are not loaded and not checked (spec §0 fallbacks). */
  services?: Pick<Services, "potato" | "sunset">;
}

/** `node_modules/@coditas-ai/sunset-ui` of the factory itself. */
export const defaultSunsetPackage = (): string => path.resolve(RULES_ROOT, "..", ...SUNSET_PACKAGE);

const GENERATED_PACKS = ["backend", "frontend"] as const;

function mdFiles(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".md")) : [];
}

/** What differs between `root` and a fresh regeneration into a copy of it. */
export function driftAgainst(root: string): string[] {
  const drift: string[] = [];
  const copy = mkdtempSync(path.join(tmpdir(), "rules-drift-"));
  try {
    cpSync(root, copy, { recursive: true });
    const { files, warnings } = generateInPlace(copy);
    for (const warning of warnings) drift.push(warning);
    const fresh = new Set<string>();
    for (const file of files) {
      fresh.add(file.path);
      const onDisk = path.join(root, file.path);
      if (!existsSync(onDisk)) drift.push(`rules/${file.path} is missing: run npm run rules:gen`);
      else if (readFileSync(onDisk, "utf8") !== file.text) {
        drift.push(`rules/${file.path} differs from a fresh regeneration: run npm run rules:gen`);
      }
    }
    for (const pack of GENERATED_PACKS) {
      for (const name of mdFiles(path.join(root, pack))) {
        if (!fresh.has(`${pack}/${name}`))
          drift.push(`rules/${pack}/${name} is stale: nothing generates it any more`);
      }
      const known = new Set(loadRules({ root: copy }).map((card) => card.id));
      for (const id of readCheckerMap(path.join(root, pack, "checkers.yaml")).keys()) {
        if (!known.has(id)) drift.push(`rules/${pack}/checkers.yaml names ${id}, which is not a rule`);
      }
    }
    // the vendored skills must be what the skills say now
    const repo = path.dirname(root);
    for (const name of SKILLS) {
      const live = skillPath(repo, name);
      const vendored = sourcePath(root, name);
      if (!existsSync(live) || !existsSync(vendored)) continue;
      const wanted = sha256(readFileSync(live, "utf8").replace(/\r\n/g, "\n"));
      if (readVendored(readFileSync(vendored, "utf8")).sha256 !== wanted) {
        drift.push(
          `rules/sources/${name}.SKILL.md is out of date with .claude/skills/${name}/SKILL.md: run npm run rules:gen`,
        );
      }
    }
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  return drift;
}

/** The registry gate. All three lists empty means every loaded rule has a real checker and nothing drifted. */
export function checkRegistry(known: ReadonlySet<string>, options: RegistryOptions = {}): RegistryProblems {
  const root = options.root ?? RULES_ROOT;
  const cards = loadRules({
    root,
    ...(options.services === undefined ? {} : { services: options.services }),
  });
  const problems: RegistryProblems = { missing: [], unknown: [], drift: [] };
  for (const card of cards) {
    const names = checkerNames(card);
    if (names.length === 0) {
      problems.missing.push(card.id);
      continue;
    }
    for (const name of names) {
      if (!known.has(name)) problems.unknown.push(`${card.id}: ${name}`);
    }
    const reviewerOnly = names.length === 1 && names[0] === REVIEWER;
    if (card.checkerKind === "reviewer" && !reviewerOnly) {
      problems.unknown.push(`${card.id}: kind is reviewer but the checker is ${card.checker}`);
    }
    if (card.checkerKind !== "reviewer" && names[0] === REVIEWER) {
      problems.unknown.push(`${card.id}: kind is ${card.checkerKind} but the first checker is reviewer`);
    }
  }
  problems.drift.push(...driftAgainst(root));
  return problems;
}
