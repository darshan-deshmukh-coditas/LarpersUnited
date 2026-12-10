// M00.T02: .env is git-ignored and .env.example lists every secret name, with no values.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../support/paths.js";
import { run } from "../support/run.js";

/** Every variable named in plans/M00-foundation/PLAN.md. */
const REQUIRED = [
  "POTATO_CLIENT_ID",
  "POTATO_CLIENT_SECRET",
  "POTATO_REDIRECT_URI",
  "POTATO_BASE_URL",
  "NPM_THERIXAI_USERNAME",
  "NPM_THERIXAI_PASSWORD",
  "GEMINI_API_KEY",
  "NVIDIA_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "OPENCODE_API_KEY",
  "ZAI_API_KEY",
] as const;

function parseEnvExample(): Map<string, string> {
  const text = readFileSync(path.join(REPO_ROOT, ".env.example"), "utf8");
  const entries = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    expect(eq, `malformed line: ${line}`).toBeGreaterThan(0);
    entries.set(line.slice(0, eq), line.slice(eq + 1));
  }
  return entries;
}

describe("M00.T02 env handling", () => {
  it(".env is git-ignored", async () => {
    const result = await run("git", ["check-ignore", "-q", ".env"], { cwd: REPO_ROOT });
    expect(result.code).toBe(0);
  });

  it(".env.example is not git-ignored", async () => {
    const result = await run("git", ["check-ignore", "-q", ".env.example"], { cwd: REPO_ROOT });
    expect(result.code).toBe(1);
  });

  it(".env.example lists every required name", () => {
    const names = [...parseEnvExample().keys()];
    expect(names).toEqual(expect.arrayContaining([...REQUIRED]));
  });

  it(".env.example holds no values", () => {
    for (const [name, value] of parseEnvExample()) {
      expect(value, name).toBe("");
    }
  });
});
