/**
 * The skill sources (M09.02). The two skills are copied into `rules/sources/` with their sha256 in
 * a header, so generation is reproducible on a clean machine and a changed skill shows up as drift
 * (decision: vendor, not read live; see PLAN.md, Open items).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RULES_ROOT } from "../load.js";

export const SKILLS = ["backend-standards", "frontend-standards"] as const;
export type SkillName = (typeof SKILLS)[number];

const HEADER = /^<!-- vendored from (\S+); sha256: ([0-9a-f]{64}) -->\n/;

export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const lf = (text: string): string => text.replace(/\r\n/g, "\n");

export const skillPath = (repo: string, name: SkillName): string =>
  path.join(repo, ".claude", "skills", name, "SKILL.md");
export const sourcePath = (root: string, name: SkillName): string =>
  path.join(root, "sources", `${name}.SKILL.md`);

/** The text of a vendored copy: header line, then the skill unchanged. */
export function vendoredText(name: SkillName, skill: string): string {
  const body = lf(skill);
  return `<!-- vendored from .claude/skills/${name}/SKILL.md; sha256: ${sha256(body)} -->\n${body}`;
}

/** Split a vendored copy into its header fields and the skill text. */
export function readVendored(text: string): { from: string; sha256: string; skill: string } {
  const match = HEADER.exec(text);
  if (match === null)
    throw new Error("A vendored skill must start with its `vendored from … sha256` header.");
  return { from: match[1] ?? "", sha256: match[2] ?? "", skill: text.slice(match[0].length) };
}

export interface SyncResult {
  name: SkillName;
  status: "updated" | "unchanged" | "missing-skill";
}

/** Copy the skills under `repo/.claude/skills` into `root/sources`. With `check`, write nothing. */
export function syncSkillSources(
  options: { repo?: string; root?: string; check?: boolean } = {},
): SyncResult[] {
  const repo = options.repo ?? path.resolve(RULES_ROOT, "..");
  const root = options.root ?? RULES_ROOT;
  return SKILLS.map((name): SyncResult => {
    const from = skillPath(repo, name);
    if (!existsSync(from)) return { name, status: "missing-skill" };
    const wanted = vendoredText(name, readFileSync(from, "utf8"));
    const target = sourcePath(root, name);
    if (existsSync(target) && readFileSync(target, "utf8") === wanted) return { name, status: "unchanged" };
    if (options.check !== true) {
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, wanted);
    }
    return { name, status: "updated" };
  });
}
