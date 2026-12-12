/**
 * Path classes the gates share: test files, protected files, and glob matching for `allowedFiles`.
 */
import picomatch from "picomatch";

const GLOB_OPTIONS = { dot: true } as const;

/** Test files, by name or folder. */
export const TEST_GLOBS = [
  "**/*.{test,spec}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}",
  "**/__tests__/**",
  "test/**",
  "tests/**",
  "e2e/**",
] as const;

/** Files a coder may never change (§5 guards): lint, type and test-runner config, the trail, rules, agent instructions. */
export const PROTECTED_GLOBS = [
  "**/eslint.config.*",
  "**/.eslintrc*",
  "**/.eslintignore",
  "**/tsconfig*.json",
  "**/.prettierrc*",
  "**/vitest.config.*",
  "**/vitest.workspace.*",
  "**/jest.config.*",
  "**/playwright.config.*",
  ".factory/**",
  "rules/**",
  "**/AGENTS.md",
] as const;

/** Source code a change to which needs a test change (tests-required). */
export const SOURCE_GLOBS = ["**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}"] as const;

export function matcher(globs: readonly string[]): (file: string) => boolean {
  if (globs.length === 0) return () => false;
  return picomatch([...globs], GLOB_OPTIONS);
}

export const isTestFile = matcher(TEST_GLOBS);
export const isProtected = matcher(PROTECTED_GLOBS);
export const isSource = (file: string): boolean => matcher(SOURCE_GLOBS)(file) && !isTestFile(file);

/**
 * The test file that goes with a source file: `server/app.ts` -> `server/app.test.ts`. Nothing for a test, a glob
 * or a file that is not code.
 */
export function siblingTests(file: string): string[] {
  const f = file.replace(/\\/g, "/");
  if (/[*?{}[\]]/.test(f) || !isSource(f)) return [];
  const parts = /^(.*)\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.exec(f);
  return parts === null ? [] : [`${parts[1] ?? ""}.test.${parts[2] ?? ""}`];
}

/**
 * The card with the sibling test file of each source file in `allowedFiles` added. The tests-required gate fails a
 * source change that has no test change, so a card that may only touch `server/app.ts` could never pass: the scope
 * gate rejected the test the other gate demanded. A fix card made from a failing test usually lists just the source.
 */
export function withSiblingTests<T extends { allowedFiles: string[] }>(card: T): T {
  const have = new Set(card.allowedFiles.map((file) => file.replace(/\\/g, "/")));
  const extra = [...new Set(card.allowedFiles.flatMap(siblingTests))].filter((file) => !have.has(file));
  return extra.length === 0 ? card : { ...card, allowedFiles: [...card.allowedFiles, ...extra] };
}
