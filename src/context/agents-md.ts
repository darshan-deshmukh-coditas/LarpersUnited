/**
 * Generated `AGENTS.md` in the target worktree (M10.07, spec §3 "AGENTS.md in the target repo").
 *
 * OpenCode reads `AGENTS.md` on every session. Preflight writes it from `templates/AGENTS.md`: the
 * Coditas-wide rules, the real typecheck/lint/test commands from `baseline.json` and the protected
 * paths, plus `templates/AGENTS.sunset.md` when Sunset is on. Lines for a service that is off are
 * left out, so with `sunset: off` the file says nothing about Sunset at all (PLAN "Fallback").
 *
 * Any existing `AGENTS.md` content is kept as it is. The factory's text lives in one
 * `<!-- factory:start -->` … `<!-- factory:end -->` block, appended below on the first run and
 * replaced in place on later runs, so writing twice gives the same file.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import type { Services } from "../core/services.js";
import type { Baseline } from "../gates/baseline-schema.js";
import { PROTECTED_GLOBS } from "../gates/paths.js";
import { SUNSET_PACKAGE } from "../gates/sunset-setup.js";

export const FACTORY_START = "<!-- factory:start -->";
export const FACTORY_END = "<!-- factory:end -->";
/** What a check with no command in the baseline renders as. */
export const NO_COMMAND = "(none found)";

export interface AgentsMdOptions {
  /** Which optional services are on. Default: Potato `stub`, Sunset `on`. */
  services?: Pick<Services, "potato" | "sunset">;
  /** Where `AGENTS.md` and `AGENTS.sunset.md` live. Default: the factory's `templates/`. */
  templatesDir?: string;
}

type Flag = "potato" | "sunset";

const COMMENT_LINE = /^\s*<!--.*-->\s*$/;
const IF_MARKER = /\s*<!--\s*if:(\w+)\s*-->\s*$/;

/**
 * Renders a template: drops whole-line HTML comments (template notes), keeps a line ending in
 * `<!-- if:<flag> -->` only when that flag is on (marker removed), and fills `{{name}}` values.
 */
export function renderTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
  flags: Readonly<Record<Flag, boolean>>,
): string {
  const lines: string[] = [];
  for (const line of template.replace(/\r\n/g, "\n").split("\n")) {
    const marker = IF_MARKER.exec(line);
    if (marker) {
      const flag = marker[1] as Flag;
      if (flags[flag]) lines.push(line.slice(0, marker.index));
      continue;
    }
    if (COMMENT_LINE.test(line)) continue;
    lines.push(line);
  }
  return lines
    .join("\n")
    .replace(/\{\{(\w+)\}\}/g, (match, name: string) => values[name] ?? match)
    .trim();
}

const command = (value: string | undefined): string => (value ? `\`${value}\`` : NO_COMMAND);

/** The text of the factory block, markers included. */
export function renderFactoryBlock(baseline: Baseline, options: AgentsMdOptions = {}): string {
  const templatesDir = options.templatesDir ?? path.join(FACTORY_ROOT, "templates");
  const flags = {
    potato: (options.services?.potato ?? "stub") !== "off",
    sunset: (options.services?.sunset ?? "on") === "on",
  };
  const values = {
    typecheck: command(baseline.commands.typecheck),
    lint: command(baseline.commands.lint),
    test: command(baseline.commands.test),
    protectedPaths: PROTECTED_GLOBS.map((glob) => `- \`${glob}\``).join("\n"),
    sunsetPackage: SUNSET_PACKAGE,
  };

  const read = (name: string): string => readFileSync(path.join(templatesDir, name), "utf8");
  const sections = [renderTemplate(read("AGENTS.md"), values, flags)];
  if (flags.sunset) sections.push(renderTemplate(read("AGENTS.sunset.md"), values, flags));

  return [FACTORY_START, ...sections, FACTORY_END].join("\n\n");
}

/**
 * Writes `<worktree>/AGENTS.md` and returns the text written. Existing content outside the factory
 * block is kept byte for byte; the block is appended once and replaced on later runs.
 */
export function writeAgentsMd(worktree: string, baseline: Baseline, options: AgentsMdOptions = {}): string {
  const file = path.join(worktree, "AGENTS.md");
  const block = renderFactoryBlock(baseline, options);
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";

  let text: string;
  const start = existing.indexOf(FACTORY_START);
  const end = start === -1 ? -1 : existing.indexOf(FACTORY_END, start);
  if (start !== -1 && end !== -1) {
    text = existing.slice(0, start) + block + existing.slice(end + FACTORY_END.length);
  } else if (existing.trim() === "") {
    text = `${block}\n`;
  } else {
    const separator = existing.endsWith("\n") ? "\n" : "\n\n";
    text = `${existing}${separator}${block}\n`;
  }

  writeFileSync(file, text, "utf8");
  return text;
}
