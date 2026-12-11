/**
 * Backend and frontend permission keys must match 1:1 (M09.08, spec §7e; backend-standards step 7,
 * frontend-standards step 6). A key is a `NAME: 'value'` entry of a permissions constants file.
 */
import { readFileSync } from "node:fs";

/** `NAME=value` for every `NAME: 'value'` entry in the text. Comments are ignored. */
export function permissionKeys(text: string): Set<string> {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  const keys = new Set<string>();
  for (const match of code.matchAll(/\b([A-Z][A-Z0-9_]*)\s*:\s*(['"`])([^'"`\n]+)\2/g)) {
    keys.add(`${match[1] ?? ""}=${match[3] ?? ""}`);
  }
  return keys;
}

export interface KeyDifference {
  onlyInBackend: string[];
  onlyInFrontend: string[];
}

export function comparePermissionKeys(backend: string, frontend: string): KeyDifference {
  const back = permissionKeys(backend);
  const front = permissionKeys(frontend);
  return {
    onlyInBackend: [...back].filter((key) => !front.has(key)).sort(),
    onlyInFrontend: [...front].filter((key) => !back.has(key)).sort(),
  };
}

/** Throws with the differences when the two files disagree, or when either holds no key at all. */
export function assertPermissionKeysMatch(backendFile: string, frontendFile: string): void {
  const backend = readFileSync(backendFile, "utf8");
  const frontend = readFileSync(frontendFile, "utf8");
  if (permissionKeys(backend).size === 0 || permissionKeys(frontend).size === 0) {
    throw new Error(
      `No permission keys found in ${permissionKeys(backend).size === 0 ? backendFile : frontendFile}: expected entries like NAME: 'value'.`,
    );
  }
  const { onlyInBackend, onlyInFrontend } = comparePermissionKeys(backend, frontend);
  if (onlyInBackend.length === 0 && onlyInFrontend.length === 0) return;
  throw new Error(
    [
      "Permission keys differ between backend and frontend (they must match 1:1):",
      ...onlyInBackend.map((key) => `  only in ${backendFile}: ${key}`),
      ...onlyInFrontend.map((key) => `  only in ${frontendFile}: ${key}`),
    ].join("\n"),
  );
}
