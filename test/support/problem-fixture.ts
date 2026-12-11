/** The items-filter fixture problem (M08): its SPEC.md and a correct implementation patch. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseSpecMd } from "../../src/agents/spec-doc.js";
import { REPO_ROOT } from "./paths.js";
import { run } from "./run.js";

const PROBLEMS = path.join(REPO_ROOT, "test", "fixtures", "problems");
export const FIXTURE_PATCH = path.join(PROBLEMS, "items-filter.patch");
export const FIXTURE_SPEC = path.join(PROBLEMS, "items-filter.spec.md");

export const fixtureSpecText = (): string => readFileSync(FIXTURE_SPEC, "utf8");
export const fixtureSpec = () => parseSpecMd(fixtureSpecText());

/** Apply the fixture's correct implementation to a repo working tree. */
export async function applyFixturePatch(dir: string): Promise<void> {
  const result = await run("git", ["apply", "--ignore-whitespace", FIXTURE_PATCH], { cwd: dir });
  if (result.code !== 0) throw new Error(`items-filter.patch did not apply: ${result.stderr}`);
}
