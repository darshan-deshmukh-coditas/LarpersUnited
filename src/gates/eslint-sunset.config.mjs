// The factory's own Sunset lint config (M06.03, spec §7d). The gate runs ESLint with this file,
// so it works even when the target's lint config (a protected path) does not include Sunset.
//
// The Sunset plugin is read from the TARGET's installed package, not from the factory:
// FACTORY_SUNSET_TARGET is the folder the gate is checking (the card's worktree).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import tseslint from "typescript-eslint";

const PACKAGE = ["node_modules", "@coditas-ai", "sunset-ui"];

/** Walk up from `start` to the first `node_modules/@coditas-ai/sunset-ui`. */
function findPackage(start) {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, ...PACKAGE);
    if (existsSync(path.join(candidate, "package.json"))) return candidate;
    if (path.dirname(dir) === dir) return undefined;
  }
}

const target = process.env.FACTORY_SUNSET_TARGET ?? process.cwd();
const packageDir = findPackage(target);
if (packageDir === undefined) {
  throw new Error(`@coditas-ai/sunset-ui is not installed under ${target}: run the setup card first.`);
}
const exported = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")).exports?.[
  "./eslint"
];
const relative = typeof exported === "string" ? exported : (exported?.import ?? exported?.default);
if (typeof relative !== "string") throw new Error("@coditas-ai/sunset-ui has no ./eslint export.");
const sunset = (await import(pathToFileURL(path.join(packageDir, relative)).href)).default;

export default [
  {
    files: ["**/*.{jsx,tsx}"],
    languageOptions: { parser: tseslint.parser },
    ...sunset.configs.recommended,
  },
];
