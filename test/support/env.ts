import { existsSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./paths.js";

let loaded = false;

/** Load the factory's .env into process.env once (existing values win). Live tests only. */
export function loadFactoryEnv(): void {
  if (loaded) return;
  loaded = true;
  const file = path.join(REPO_ROOT, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}

/** The names in `names` that are missing or empty in process.env. */
export function missingEnv(names: readonly string[]): string[] {
  return names.filter((name) => !process.env[name]);
}
