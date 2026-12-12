// A5: a planner sometimes writes a description where a path or command belongs ("items page source
// file", "run the items page test suite"). These helpers spot those so the card panel can flag them.

const COMMAND_STARTS = ["npm", "npx", "node", "pnpm", "yarn", "vitest", "bun", "tsx", "jest"];

/** True when `f` does not look like a real file path: no slash, no extension, or contains spaces. */
export function isPlaceholderPath(f: string): boolean {
  const s = f.trim();
  if (s === "") return true;
  if (/\s/.test(s)) return true;
  const hasSlash = /[\/]/.test(s);
  const hasExt = /\.[A-Za-z0-9]+$/.test(s);
  // A glob like "src/**" or a directory "src/items/" still counts as real.
  return !hasSlash && !hasExt;
}

/** True when `cmd` does not start with a known runner (npm, npx, node, pnpm, yarn, vitest, ...). */
export function isPlaceholderCommand(cmd: string): boolean {
  const first = cmd.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (first === "") return true;
  return !COMMAND_STARTS.includes(first);
}
