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
