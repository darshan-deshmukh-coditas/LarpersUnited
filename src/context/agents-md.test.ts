// M10.T16, M10.T17 and the AGENTS.md half of M10.T21: the generated AGENTS.md.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Baseline, emptyBaseline } from "../gates/baseline-schema.js";
import { PROTECTED_GLOBS } from "../gates/paths.js";
import { FACTORY_END, FACTORY_START, NO_COMMAND, writeAgentsMd } from "./agents-md.js";

let worktree: string;

beforeEach(() => {
  worktree = mkdtempSync(path.join(os.tmpdir(), "factory-agents-md-"));
});

afterEach(() => {
  rmSync(worktree, { recursive: true, force: true });
});

function baseline(): Baseline {
  const result = emptyBaseline("abc123");
  result.commands = {
    install: "npm ci",
    typecheck: "npm run typecheck",
    lint: "npm run lint -- --max-warnings 0",
    test: "npx vitest run",
  };
  return result;
}

const count = (text: string, part: string): number => text.split(part).length - 1;
const agentsFile = (): string => path.join(worktree, "AGENTS.md");

describe("M10.T16 generated AGENTS.md content", () => {
  it("says to read the installed Sunset package, never the site", () => {
    const text = writeAgentsMd(worktree, baseline());

    expect(readFileSync(agentsFile(), "utf8")).toBe(text);
    expect(text).toContain("node_modules/@coditas-ai/sunset-ui/");
    expect(text).toContain("node_modules/@coditas-ai/sunset-ui/agents/global.md");
    expect(text).toContain("node_modules/@coditas-ai/sunset-ui/agents/rules.md");
    expect(text).toContain("node_modules/@coditas-ai/sunset-ui/agents/components/");
    expect(text.indexOf("agents/global.md")).toBeLessThan(text.indexOf("agents/rules.md"));
    expect(text).toMatch(/never the docs site/);
  });

  it("contains the real typecheck, lint and test commands from the baseline", () => {
    const text = writeAgentsMd(worktree, baseline());

    expect(text).toContain("Typecheck: `npm run typecheck`");
    expect(text).toContain("Lint: `npm run lint -- --max-warnings 0`");
    expect(text).toContain("Test: `npx vitest run`");
    expect(text).not.toContain(NO_COMMAND);
    expect(text).not.toMatch(/\{\{\w+\}\}/);
  });

  it("says (none found) for a command the baseline lacks", () => {
    const partial = emptyBaseline();
    partial.commands = { test: "npm test" };
    const text = writeAgentsMd(worktree, partial);

    expect(text).toContain(`Typecheck: ${NO_COMMAND}`);
    expect(text).toContain(`Lint: ${NO_COMMAND}`);
    expect(text).toContain("Test: `npm test`");
  });

  it("lists every protected path, AGENTS.md included", () => {
    const text = writeAgentsMd(worktree, baseline());

    for (const glob of PROTECTED_GLOBS) expect(text).toContain(`- \`${glob}\``);
    expect(text).toContain("`**/AGENTS.md`");
  });

  it("keeps the Coditas-wide rules and drops template notes", () => {
    const text = writeAgentsMd(worktree, baseline());

    expect(text).toMatch(/comes with tests/);
    expect(text).toMatch(/Never commit secrets/);
    expect(text).toMatch(/Sign-in goes through Potato/);
    expect(text).toMatch(/UI uses Sunset UI/);
    expect(text).not.toMatch(/if:\w+/);
    expect(text).not.toMatch(/template/i);
  });
});

describe("M10.T17 existing AGENTS.md is kept", () => {
  const existing = "# Project agents\n\nUse pnpm. Keep functions small.\n";

  it("keeps the existing content on top, unchanged, with the block appended once", () => {
    writeFileSync(agentsFile(), existing);
    const text = writeAgentsMd(worktree, baseline());

    expect(text.startsWith(existing)).toBe(true);
    expect(count(text, FACTORY_START)).toBe(1);
    expect(count(text, FACTORY_END)).toBe(1);
    expect(text.indexOf(FACTORY_START)).toBeGreaterThan(existing.length - 1);
    expect(count(text, "## Sunset UI")).toBe(1);
  });

  it("gives the same file when run twice", () => {
    writeFileSync(agentsFile(), existing);
    const first = writeAgentsMd(worktree, baseline());
    const second = writeAgentsMd(worktree, baseline());

    expect(second).toBe(first);
    expect(readFileSync(agentsFile(), "utf8")).toBe(first);
  });

  it("replaces the block in place when the inputs change", () => {
    writeFileSync(agentsFile(), existing.trimEnd());
    writeAgentsMd(worktree, baseline());
    const changed = baseline();
    changed.commands.test = "npm run test:ci";
    const text = writeAgentsMd(worktree, changed);

    expect(text.startsWith(existing.trimEnd())).toBe(true);
    expect(count(text, FACTORY_START)).toBe(1);
    expect(text).toContain("Test: `npm run test:ci`");
    expect(text).not.toContain("npx vitest run");
  });

  it("writes only the block when there is no AGENTS.md", () => {
    expect(existsSync(agentsFile())).toBe(false);
    const text = writeAgentsMd(worktree, baseline());

    expect(text.startsWith(FACTORY_START)).toBe(true);
    expect(text.endsWith(`${FACTORY_END}\n`)).toBe(true);
  });
});

describe("M10.T21 AGENTS.md with services off", () => {
  it("has no Sunset text at all when sunset is off", () => {
    const text = writeAgentsMd(worktree, baseline(), {
      services: { potato: "full", sunset: "off" },
    });

    expect(text).not.toMatch(/sunset/i);
    expect(text).toMatch(/Sign-in goes through Potato/);
    expect(text).toContain("Typecheck: `npm run typecheck`");
  });

  it("has no Potato line when potato is off", () => {
    const text = writeAgentsMd(worktree, baseline(), { services: { potato: "off", sunset: "on" } });

    expect(text).not.toMatch(/potato/i);
    expect(text).toMatch(/UI uses Sunset UI/);
  });

  it("drops a Sunset section left by an earlier run once sunset is off", () => {
    writeAgentsMd(worktree, baseline());
    const text = writeAgentsMd(worktree, baseline(), {
      services: { potato: "stub", sunset: "off" },
    });

    expect(count(text, FACTORY_START)).toBe(1);
    expect(text).not.toMatch(/sunset/i);
  });
});
