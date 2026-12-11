// M09.T15: dependency-cruiser module boundaries, with a legacy baseline.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { cruise, type ICruiseOptions, type IConfiguration } from "dependency-cruiser";
import { afterEach, describe, expect, it } from "vitest";

const config = createRequire(import.meta.url)("./depcruise.cjs") as IConfiguration;

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function backend(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "depcruise-"));
  made.push(dir);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

interface Violation {
  from: string;
  to: string;
  rule: string;
}

async function violations(dir: string, known: Violation[] = []): Promise<Violation[]> {
  const options: ICruiseOptions = {
    ruleSet: config,
    baseDir: dir,
    validate: true,
    ignoreKnown: true,
    ...(known.length === 0
      ? {}
      : {
          knownViolations: known.map((v) => ({
            type: "dependency" as const,
            from: v.from,
            to: v.to,
            rule: { name: v.rule, severity: "error" as const },
          })),
        }),
  };
  const result = await cruise(["src"], options);
  const output = result.output as {
    summary: { violations: { from: string; to: string; rule: { name: string; severity: string } }[] };
  };
  // a known (baseline) violation stays in the list with severity "ignore": it does not fail the run
  return output.summary.violations
    .filter((v) => v.rule.severity !== "ignore")
    .map((v) => ({ from: v.from, to: v.to, rule: v.rule.name }));
}

const MODULES = {
  "src/feature-modules/user/user.service.js": "export const getUserById = () => 1;\n",
  "src/feature-modules/user/user.repo.js": "export const findOne = () => 1;\n",
  "src/feature-modules/user/user.schema.js": "export const UserSchema = {};\n",
};

describe("M09.T15 module boundaries", () => {
  it("flags a new cross-module repo import and a cross-module schema import", async () => {
    const dir = backend({
      ...MODULES,
      "src/feature-modules/audit/audit.service.js":
        'import { findOne } from "../user/user.repo.js";\nimport { UserSchema } from "../user/user.schema.js";\nexport const a = [findOne, UserSchema];\n',
    });
    const found = await violations(dir);
    expect(found.map((v) => v.to).sort()).toEqual([
      "src/feature-modules/user/user.repo.js",
      "src/feature-modules/user/user.schema.js",
    ]);
    expect(found.every((v) => v.rule === "no-cross-module-repo-or-schema")).toBe(true);
  });

  it("does not flag a call through another module's service, or an import inside the same module", async () => {
    const dir = backend({
      ...MODULES,
      "src/feature-modules/audit/audit.service.js":
        'import { getUserById } from "../user/user.service.js";\nimport { r } from "./audit.repo.js";\nexport const a = [getUserById, r];\n',
      "src/feature-modules/audit/audit.repo.js": "export const r = 1;\n",
      "src/feature-modules/user/user.service2.js":
        'import { findOne } from "./user.repo.js";\nexport const x = findOne;\n',
    });
    expect(await violations(dir)).toEqual([]);
  });

  it("ignores a violation that is already in the legacy baseline, and still flags a new one", async () => {
    const legacy = 'import { findOne } from "../user/user.repo.js";\nexport const a = findOne;\n';
    const dir = backend({
      ...MODULES,
      "src/feature-modules/audit/audit.service.js": legacy,
    });
    const baseline = await violations(dir);
    expect(baseline).toHaveLength(1);
    expect(await violations(dir, baseline)).toEqual([]);

    // a new file breaks the rule the same way: not in the baseline, so it fails
    writeFileSync(
      path.join(dir, "src/feature-modules/audit/audit.export.js"),
      'import { UserSchema } from "../user/user.schema.js";\nexport const b = UserSchema;\n',
    );
    const after = await violations(dir, baseline);
    expect(after).toEqual([
      {
        from: "src/feature-modules/audit/audit.export.js",
        to: "src/feature-modules/user/user.schema.js",
        rule: "no-cross-module-repo-or-schema",
      },
    ]);
  });
});
