// The Codisoc ESLint additions (M09.07, spec §7e). The factory's code gate runs this file next to
// the codebase's own config, only when the target is Codisoc.
//
//   FACTORY_CODISOC_TSCONFIG: the tsconfig the typed rules need (default `tsconfig.json`).
//
// Rules, and the rule card each one checks:
//   @typescript-eslint/no-floating-promises, no-misused-promises   no floating promises
//   eslint-comments/no-unlimited-disable                           the agent can't silence its tools
//   vitest/no-focused-tests, no-disabled-tests                     the agent can't silence its tools
//   vitest/expect-expect                                           test assertions must exist
//   import/no-restricted-paths                                     features don't import features (frontend)
import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";
import vitest from "@vitest/eslint-plugin";
import importPlugin from "eslint-plugin-import";
import tseslint from "typescript-eslint";

/** Frontend feature folders: `src/features/<Module>` may not import another module's folder. */
export function featureZones(modules) {
  return modules.map((module) => ({
    target: `./src/features/${module}`,
    from: modules.filter((other) => other !== module).map((other) => `./src/features/${other}`),
    message: `Features don't import features: ${module} may not import another module's feature folder. Share code through src/components or src/hooks.`,
  }));
}

/**
 * @param {{ modules?: string[], typed?: boolean, tsconfigRootDir?: string, basePath?: string }} [options]
 *   `modules`: the frontend feature folders, read from `src/features` at preflight.
 *   `basePath`: the frontend folder the zone paths are relative to (default: the current folder).
 *   `typed`: also turn on the two type-aware rules (they need a tsconfig).
 */
export function codisocConfig(options = {}) {
  const { modules = [], typed = true, tsconfigRootDir, basePath = process.cwd() } = options;
  const configs = [
    {
      files: ["**/*.{ts,tsx,js,jsx,mjs}"],
      languageOptions: { parser: tseslint.parser },
      plugins: { "eslint-comments": eslintComments },
      rules: { "eslint-comments/no-unlimited-disable": "error" },
    },
    {
      files: ["**/*.{test,spec}.{ts,tsx,js,jsx}"],
      plugins: { vitest },
      rules: {
        "vitest/no-focused-tests": "error",
        "vitest/no-disabled-tests": "error",
        "vitest/expect-expect": "error",
      },
    },
  ];
  if (modules.length > 1) {
    configs.push({
      files: ["src/features/**/*.{ts,tsx}"],
      plugins: { import: importPlugin },
      settings: { "import/resolver": { node: { extensions: [".ts", ".tsx", ".js", ".jsx"] } } },
      rules: { "import/no-restricted-paths": ["error", { basePath, zones: featureZones(modules) }] },
    });
  }
  if (typed) {
    configs.push({
      files: ["**/*.{ts,tsx}"],
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: {
          projectService: true,
          ...(tsconfigRootDir === undefined ? {} : { tsconfigRootDir }),
        },
      },
      plugins: { "@typescript-eslint": tseslint.plugin },
      rules: {
        "@typescript-eslint/no-floating-promises": "error",
        "@typescript-eslint/no-misused-promises": "error",
      },
    });
  }
  return configs;
}

export default codisocConfig();
