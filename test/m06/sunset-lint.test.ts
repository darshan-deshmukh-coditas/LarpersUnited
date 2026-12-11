// M06.T01-T04, T06, T07: the Sunset lint gate (ESLint with the factory's own config).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capture, clearSections } from "../../src/gates/baseline.js";
import { emptyBaseline } from "../../src/gates/baseline-schema.js";
import { captureSunsetBaseline, registerSunsetBaseline } from "../../src/gates/sunset-baseline.js";
import { sunsetSetupGate } from "../../src/gates/sunset-setup.js";
import { createRunChecksGate } from "../../src/gates/run-checks.js";
import { lintFiles, sunsetLintGate } from "../../src/gates/sunset-lint.js";
import { applyEdits, makeCard } from "../support/gate-fixture.js";
import { applyPatch, type PatchName } from "../support/patch-fixture.js";
import { sunsetGateFixture } from "../support/sunset-app.js";
import { diff } from "../../src/orchestrator/git.js";
import type { GateFixture } from "../support/gate-fixture.js";

let fx: GateFixture;
const card = makeCard({ layers: ["page"], allowedFiles: ["src/**"] });

beforeAll(async () => {
  fx = await sunsetGateFixture();
}, 300_000);
afterAll(async () => {
  await fx.cleanup();
});

async function attempt(patch?: PatchName, edits: Record<string, string | null> = {}) {
  const input = await fx.attempt({}, { card });
  if (patch !== undefined) applyPatch(input.worktree.dir, patch);
  applyEdits(input.worktree.dir, edits);
  return { ...input, diff: await diff(input.worktree.dir, input.worktree.startCommit) };
}
const lint = async (patch?: PatchName, edits?: Record<string, string | null>) =>
  sunsetLintGate.run({ ...(await attempt(patch, edits)), previous: [] });

describe("M06.T01 className on a Sunset component", () => {
  it("fails sunset-lint with sunset/no-seal-bypass and the typecheck gate", async () => {
    const input = await attempt("class-name");
    const result = await sunsetLintGate.run({ ...input, previous: [] });
    expect(result.ok).toBe(false);
    expect(result.log).toContain("sunset/no-seal-bypass");
    expect(result.log).toContain("src/HomePage.tsx");
    expect(result.evidence.citations?.[0]?.file).toBe("src/HomePage.tsx");

    const baseline = { ...emptyBaseline(fx.repo.sha), commands: { typecheck: "npm run typecheck" } };
    const typecheck = await createRunChecksGate().run({ ...input, baseline, previous: [] });
    expect(typecheck.ok).toBe(false);
    expect(typecheck.log).toMatch(/typecheck/);
  }, 120_000);

  it("passes the clean app", async () => {
    const result = await lint();
    expect(result).toMatchObject({ ok: true });
  });
});

describe("M06.T02 foreign UI kit", () => {
  it("fails an @mui/material import with sunset/no-foreign-ui-imports", async () => {
    const result = await lint("mui-import");
    expect(result.ok).toBe(false);
    expect(result.log).toContain("sunset/no-foreign-ui-imports");
  });
});

describe("M06.T03 raw colour, arbitrary value, token override", () => {
  const cases: [PatchName, string][] = [
    ["raw-color", "sunset/no-raw-color"],
    ["arbitrary-value", "sunset/no-arbitrary-values"],
    ["token-override", "sunset/no-token-override"],
  ];
  it.each(cases)("%s fails %s", async (patch, rule) => {
    const result = await lint(patch);
    expect(result.ok).toBe(false);
    expect(result.log).toContain(rule);
  });
});

describe("M06.T04 warnings fail too", () => {
  it("sunset/icon-weight is a warning, and --max-warnings 0 makes it fail the gate", async () => {
    const result = await lint("icon-weight");
    expect(result.ok).toBe(false);
    expect(result.log).toContain("sunset/icon-weight");
    const found = await lintFiles((await attempt("icon-weight")).worktree.dir, ["src/Icon.tsx"]);
    expect(found.map((v) => v.ruleId)).toEqual(["sunset/icon-weight"]);
  });
});

describe("M06.T06 baseline", () => {
  const sourceWithMui = 'import { Button } from "@mui/material";\n\nexport const Foreign = Button;\n';

  it("passes a violation that is in the baseline, even after its line moves, and fails a new one", async () => {
    const base = await attempt("mui-import");
    const [violation] = await lintFiles(base.worktree.dir, ["src/Foreign.tsx"]);
    expect(violation?.ruleId).toBe("sunset/no-foreign-ui-imports");
    const baseline = {
      ...emptyBaseline(fx.repo.sha),
      sections: {
        sunset: {
          sunsetLint: [{ file: "src/Foreign.tsx", ruleId: violation?.ruleId, lineHash: violation?.lineHash }],
        },
      },
    };

    expect((await sunsetLintGate.run({ ...base, baseline, previous: [] })).ok).toBe(true);

    // The same import, now on line 3: still the baseline's violation.
    const moved = await attempt(undefined, { "src/Foreign.tsx": `// moved\n\n${sourceWithMui}` });
    expect((await sunsetLintGate.run({ ...moved, baseline, previous: [] })).ok).toBe(true);

    // The same rule in a new file is new.
    const added = await attempt("mui-import", {
      "src/Other.tsx": 'import { Card } from "@mui/material";\n\nexport const Other = Card;\n',
    });
    const result = await sunsetLintGate.run({ ...added, baseline, previous: [] });
    expect(result.ok).toBe(false);
    expect(result.log).toContain("src/Other.tsx");
    expect(result.log).not.toContain("src/Foreign.tsx");
  });
});

describe("M06.T07 the factory's own config", () => {
  it("is used even though the target's eslint.config has no Sunset rules", async () => {
    const input = await attempt("class-name");
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    expect(readFileSync(path.join(input.worktree.dir, "eslint.config.js"), "utf8")).not.toContain("sunset");
    expect((await sunsetLintGate.run({ ...input, previous: [] })).ok).toBe(false);
  });

  it("fails the gate, not passes it, when Sunset is not installed in the target", async () => {
    const input = await attempt("class-name");
    const { rmSync } = await import("node:fs");
    const path = await import("node:path");
    // A fresh worktree without the linked node_modules.
    rmSync(path.join(input.worktree.dir, "node_modules"), { recursive: true, force: true });
    const result = await sunsetLintGate.run({ ...input, previous: [] }).catch((e: unknown) => e);
    expect(result instanceof Error ? result.message : (result as { ok: boolean }).ok).not.toBe(true);
  });
});

describe("M06.05 baseline capture", () => {
  it("records lint, setup and CSS problems of the base branch, and both gates subtract them", async () => {
    const base = await attempt("mui-import", { "src/app.css": ".row { gap: 8px; }\n" });
    applyPatch(base.worktree.dir, "no-contrast");
    const recorded = await captureSunsetBaseline(base.worktree.dir);
    expect(recorded.sunsetLint.map((e) => e.ruleId).sort()).toEqual([
      "sunset-css/no-own-gap",
      "sunset/no-foreign-ui-imports",
    ]);
    expect(recorded.sunsetSetup).toEqual([{ check: "contrast-aa", file: "src/main.tsx" }]);

    const withBaseline = {
      ...base,
      baseline: { ...base.baseline, sections: { sunset: recorded } },
      previous: [],
    };
    expect((await sunsetLintGate.run(withBaseline)).ok).toBe(true);
    expect((await sunsetSetupGate.run(withBaseline)).ok).toBe(true);
    expect((await sunsetLintGate.run({ ...withBaseline, baseline: base.baseline })).ok).toBe(false);
  });

  it("is added to baseline.capture as the sunset section", async () => {
    registerSunsetBaseline();
    try {
      const result = await capture(fx.repo.dir, { install: "never", timeoutMs: 120_000 });
      expect(result.sections.sunset).toEqual({ sunsetLint: [], sunsetSetup: [], sunsetScreens: [] });
    } finally {
      clearSections();
    }
  }, 180_000);
});
