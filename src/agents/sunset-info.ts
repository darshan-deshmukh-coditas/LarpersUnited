/** What the planner needs from the Sunset docs (M07.06, spec §3 "Sunset docs for frontend cards"). */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import { SUNSET_PACKAGE, checkSunsetSetup } from "../gates/sunset-setup.js";

export interface SunsetPlanInfo {
  /** The app doesn't depend on Sunset yet: the planner adds the setup card. */
  notInstalled: boolean;
  /** Text of `agents/components/index.md`, or "" when the docs aren't available. */
  indexText: string;
  /** Component names read from the index. Empty means "can't check". */
  components: string[];
  /** Text of `agents/setup.md`, or "". */
  setupText: string;
}

/** Component names in `agents/components/index.md`: link text or the first PascalCase word of a list or table row. */
export function parseComponentIndex(text: string): string[] {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const row = /^\s*(?:[-*]|\d+\.|\|)\s*(.*)$/.exec(line)?.[1];
    if (row === undefined) continue;
    const name = /\[`?([A-Z][A-Za-z0-9]*)`?\]/.exec(row)?.[1] ?? /`?\b([A-Z][A-Za-z0-9]+)\b`?/.exec(row)?.[1];
    if (name !== undefined && name !== "Name" && name !== "Component") names.add(name);
  }
  return [...names];
}

const read = (file: string): string => (existsSync(file) ? readFileSync(file, "utf8") : "");

/** Read the Sunset docs from the target's `node_modules`, else from the factory's `var/sunset-docs` cache. */
export function loadSunsetInfo(target: string): SunsetPlanInfo {
  const notInstalled = checkSunsetSetup(target).notInstalled;
  const roots = [
    path.join(target, "node_modules", ...SUNSET_PACKAGE.split("/")),
    path.join(FACTORY_ROOT, "var", "sunset-docs"),
  ];
  const root = roots.find((r) => existsSync(path.join(r, "agents", "components", "index.md")));
  const indexText = root ? read(path.join(root, "agents", "components", "index.md")) : "";
  const setupText = root ? read(path.join(root, "agents", "setup.md")) : "";
  return { notInstalled, indexText, components: parseComponentIndex(indexText), setupText };
}
