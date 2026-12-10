import { fileURLToPath } from "node:url";
import path from "node:path";

/** Absolute path of the factory repo root. */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Absolute path of a fixture under test/fixtures/. */
export function fixturePath(name: string): string {
  return path.join(REPO_ROOT, "test", "fixtures", name);
}
