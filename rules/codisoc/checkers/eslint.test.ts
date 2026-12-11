// M09.T16: the Codisoc ESLint additions.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { CODISOC_CHECKERS } from "../../../src/rules/known-checkers.js";
import { codisocConfig } from "./eslint.codisoc.mjs";

const cwd = path.join(import.meta.dirname, "..", "..", "..");

async function lintIn(
  dir: string,
  file: string,
  text: string,
  options: Parameters<typeof codisocConfig>[0] = { typed: false },
) {
  const eslint = new ESLint({
    cwd: dir,
    overrideConfigFile: true,
    overrideConfig: [...codisocConfig(options), { linterOptions: { reportUnusedDisableDirectives: "off" } }],
    ignore: false,
  });
  const [result] = await eslint.lintText(text, { filePath: path.join(dir, file) });
  return (result?.messages ?? []).map((m) => m.ruleId);
}

async function lint(
  file: string,
  text: string,
  options: Parameters<typeof codisocConfig>[0] = { typed: false },
) {
  const eslint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: [...codisocConfig(options), { linterOptions: { reportUnusedDisableDirectives: "off" } }],
    ignore: false,
  });
  const [result] = await eslint.lintText(text, { filePath: path.join(cwd, file) });
  return (result?.messages ?? []).map((m) => m.ruleId);
}

describe("M09.T16 Codisoc ESLint additions", () => {
  it("flags a new it.only and describe.only", async () => {
    expect(
      await lint(
        "src/a.test.ts",
        "import { it, expect } from 'vitest';\nit.only('x', () => { expect(1).toBe(1); });\n",
      ),
    ).toEqual(["vitest/no-focused-tests"]);
    expect(
      await lint(
        "src/a.test.ts",
        "import { describe, it, expect } from 'vitest';\ndescribe.only('x', () => { it('y', () => { expect(1).toBe(1); }); });\n",
      ),
    ).toEqual(["vitest/no-focused-tests"]);
  });

  it("flags a new it.skip and a test with no expect", async () => {
    expect(
      await lint(
        "src/a.test.ts",
        "import { it, expect } from 'vitest';\nit.skip('x', () => { expect(1).toBe(1); });\n",
      ),
    ).toEqual(["vitest/no-disabled-tests"]);
    expect(
      await lint("src/a.test.ts", "import { it } from 'vitest';\nit('x', () => { const a = 1; void a; });\n"),
    ).toEqual(["vitest/expect-expect"]);
  });

  it("flags an unlimited eslint-disable, in a test or in source", async () => {
    expect(await lint("src/a.ts", "/* eslint-disable */\nexport const a = 1;\n")).toEqual([
      "eslint-comments/no-unlimited-disable",
    ]);
    expect(await lint("src/a.ts", "export const a = 1; // eslint-disable-line\n")).toEqual([
      "eslint-comments/no-unlimited-disable",
    ]);
  });

  it("accepts a clean test and a disable that names its rule", async () => {
    expect(
      await lint(
        "src/a.test.ts",
        "import { it, expect } from 'vitest';\nit('x', () => { expect(1).toBe(1); });\n",
      ),
    ).toEqual([]);
    expect(await lint("src/a.ts", "// eslint-disable-next-line no-console\nconsole.log(1);\n")).toEqual([]);
  });

  it("does not apply the test rules to source files", async () => {
    expect(await lint("src/a.ts", "export const it = { only: () => 1 };\nit.only();\n")).toEqual([]);
  });

  it("forbids a feature importing another feature, once there are two or more", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "eslint-features-"));
    try {
      for (const file of ["Risk/a.ts", "Risk/b.ts", "Audit/b.ts"]) {
        mkdirSync(path.dirname(path.join(dir, "src", "features", file)), { recursive: true });
        writeFileSync(path.join(dir, "src", "features", file), "export const x = 1;\n");
      }
      const options = { typed: false, modules: ["Risk", "Audit"], basePath: dir };
      const bad = await lintIn(
        dir,
        "src/features/Risk/a.ts",
        "import { x } from '../Audit/b';\nexport const a = x;\n",
        options,
      );
      expect(bad).toContain("import/no-restricted-paths");
      const ok = await lintIn(
        dir,
        "src/features/Risk/a.ts",
        "import { x } from './b';\nexport const a = x;\n",
        options,
      );
      expect(ok).not.toContain("import/no-restricted-paths");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("holds every ESLint checker the registry knows by name, including the two type-aware rules", () => {
    const rules = new Set(
      codisocConfig({ typed: true, modules: ["A", "B"] }).flatMap((config) =>
        Object.keys(config.rules ?? {}),
      ),
    );
    const eslintCheckers = CODISOC_CHECKERS.filter((name) => !name.startsWith("codisoc/"));
    expect(eslintCheckers.length).toBe(7);
    for (const name of eslintCheckers) expect(rules.has(name)).toBe(true);
    expect(codisocConfig({ typed: false }).flatMap((c) => Object.keys(c.rules ?? {}))).not.toContain(
      "@typescript-eslint/no-floating-promises",
    );
  });
});
