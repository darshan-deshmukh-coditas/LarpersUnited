/** Refresh `rules/sources/*.SKILL.md` from `.claude/skills/*` (M09.02). `--check` only reports. */
import { syncSkillSources } from "../src/rules/gen/sources.js";

export { syncSkillSources };

export function main(argv: readonly string[]): number {
  const check = argv.includes("--check");
  const results = syncSkillSources({ check });
  for (const result of results) console.log(`${result.name}: ${result.status}`);
  return check && results.some((result) => result.status === "updated") ? 1 : 0;
}
