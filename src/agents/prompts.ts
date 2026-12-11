/** Loads the role prompts in `src/agents/prompts/*.md` (M07). */
import { readFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";

export const PROMPTS_DIR = path.join(FACTORY_ROOT, "src", "agents", "prompts");

export function loadPrompt(name: string): string {
  return readFileSync(path.join(PROMPTS_DIR, name), "utf8").trim();
}

/** A labelled block for a user message. */
export function section(title: string, body: string): string {
  return `## ${title}\n${body.trim() === "" ? "(none)" : body.trim()}`;
}
