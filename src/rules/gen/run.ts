/**
 * Running the generators against a rules folder (M09.03 to M09.06): read the vendored sources, the
 * id locks and the checker maps under `root`, and produce the files that should exist. `generateInPlace`
 * writes them; the registry check does the same in a copy of `root` and compares (drift).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadRules, RULES_ROOT } from "../load.js";
import { generateRuleCards, type GeneratedFile } from "./cards.js";
import { readCheckerMap } from "./checkers-map.js";
import { lockText, readLock } from "./lock.js";
import { renderRegistry } from "./registry-md.js";
import { readVendored, SKILLS, sourcePath } from "./sources.js";
import {
  generateUiSunset,
  readInstalledRules,
  readUiMap,
  readVendoredSunset,
  sunsetSourcePath,
  vendoredSunset,
  UI_LOCK,
} from "./ui-sunset.js";

export type { GeneratedFile };

export const REGISTRY_FILE = "REGISTRY.md";

/** Backend and frontend cards, and their id locks, from `root/sources`. Packs whose source is missing are skipped. */
export function generateSkillCards(root: string = RULES_ROOT): { files: GeneratedFile[] } {
  const files: GeneratedFile[] = [];
  for (const name of SKILLS) {
    const source = sourcePath(root, name);
    if (!existsSync(source)) continue;
    const pack = name === "backend-standards" ? "backend" : "frontend";
    const { skill } = readVendored(readFileSync(source, "utf8"));
    const result = generateRuleCards(name, {
      skill,
      lock: readLock(path.join(root, pack, "ids.lock.json")),
      checkers: readCheckerMap(path.join(root, pack, "checkers.yaml")),
    });
    files.push(...result.files, { path: `${pack}/ids.lock.json`, text: lockText(result.lock) });
  }
  return { files };
}

/** `UI-SUNSET.md` from the vendored `agents/rules.md`, or nothing when it was never vendored. */
export function generateUiCard(root: string = RULES_ROOT): { files: GeneratedFile[]; warnings: string[] } {
  const source = sunsetSourcePath(root);
  if (!existsSync(source)) return { files: [], warnings: [] };
  const { files, warnings } = generateUiSunset({
    rules: readVendoredSunset(readFileSync(source, "utf8")),
    map: readUiMap(path.join(root, "coditas", "ui-sunset.checkers.yaml")),
    lock: readLock(path.join(root, UI_LOCK)),
  });
  return { files, warnings };
}

export function writeFiles(root: string, files: readonly GeneratedFile[]): void {
  for (const file of files) {
    const target = path.join(root, file.path);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.text);
  }
}

export interface GenerateOptions {
  /** An installed `@coditas-ai/sunset-ui` to vendor `agents/rules.md` from first (must be the pinned version). */
  sunsetPackage?: string;
  /** The pinned Sunset version. Needed with `sunsetPackage`. */
  pinned?: string | undefined;
}

export interface Generated {
  /** Every file written, relative to `root`. */
  files: GeneratedFile[];
  warnings: string[];
}

/**
 * Regenerate everything generated under `root`: vendor Sunset's rules when a package is given, the
 * backend, frontend and UI-SUNSET cards, then `REGISTRY.md` from all cards on disk.
 */
export function generateInPlace(root: string = RULES_ROOT, options: GenerateOptions = {}): Generated {
  const written: GeneratedFile[] = [];
  if (options.sunsetPackage !== undefined) {
    const vendored = {
      path: "sources/sunset-rules.md",
      text: vendoredSunset(readInstalledRules(options.sunsetPackage, options.pinned)),
    };
    writeFiles(root, [vendored]);
    written.push(vendored);
  }
  const skills = generateSkillCards(root);
  writeFiles(root, skills.files);
  const ui = generateUiCard(root);
  writeFiles(root, ui.files);
  const registry = { path: REGISTRY_FILE, text: renderRegistry(loadRules({ root })) };
  writeFiles(root, [registry]);
  return { files: [...written, ...skills.files, ...ui.files, registry], warnings: ui.warnings };
}
