/**
 * `npm run rules:gen`: sync the skill sources, regenerate every generated rule file and the registry.
 *
 *   node dist/rules/gen/cli.js [--sunset-package <dir>] [--check]
 *
 * With `--sunset-package`, `agents/rules.md` is vendored from that installed package first (it must
 * be the pinned version). With `--check`, nothing is written: it exits 1 if anything is out of date.
 */
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readPinnedVersion } from "../../gates/sunset-setup.js";
import { RULES_ROOT } from "../load.js";
import { syncSkillSources } from "./sources.js";
import { generateInPlace } from "./run.js";
import { defaultSunsetPackage, driftAgainst } from "../registry.js";

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

export function main(args: readonly string[]): number {
  const check = args.includes("--check");
  const given = option(args, "--sunset-package");
  const sunsetPackage = given ?? (existsSync(defaultSunsetPackage()) ? defaultSunsetPackage() : undefined);

  if (check) {
    const drift = driftAgainst(RULES_ROOT);
    for (const line of drift) console.log(`drift: ${line}`);
    return drift.length === 0 ? 0 : 1;
  }

  for (const result of syncSkillSources()) console.log(`skill ${result.name}: ${result.status}`);
  const generated = generateInPlace(RULES_ROOT, {
    ...(sunsetPackage === undefined ? {} : { sunsetPackage }),
    pinned: readPinnedVersion(),
  });
  for (const file of generated.files) console.log(`wrote rules/${file.path}`);
  for (const warning of generated.warnings) console.warn(`warning: ${warning}`);
  return generated.warnings.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
