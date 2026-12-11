// M06.T05: the CSS check for UI-05, UI-07 and UI-08 in changed .css files.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { CSS_RULES, scanCss, semgrepRulesPath } from "../../src/gates/sunset-css.js";
import { sunsetLintGate } from "../../src/gates/sunset-lint.js";
import type { GateFixture } from "../support/gate-fixture.js";
import { makeCard } from "../support/gate-fixture.js";
import { sunsetGateFixture } from "../support/sunset-app.js";

let fx: GateFixture;
const card = makeCard({ layers: ["page"], allowedFiles: ["src/**"] });

beforeAll(async () => {
  fx = await sunsetGateFixture();
}, 300_000);
afterAll(async () => {
  await fx.cleanup();
});

const lintCss = async (css: string) =>
  sunsetLintGate.run({ ...(await fx.attempt({ "src/app.css": css }, { card })), previous: [] });

describe("M06.T05 CSS check", () => {
  const cases: [string, string, string][] = [
    ["a --sunset-* variable being set", ":root {\n  --sunset-x: red;\n}\n", "sunset-css/no-token-override"],
    ["a --sn-* variable being set", ".a { --sn-radius: 0; }\n", "sunset-css/no-token-override"],
    ["an own gap", ".row { display: flex; gap: 8px; }\n", "sunset-css/no-own-gap"],
    ["a card wrapper size", ".project-card { width: 320px; }\n", "sunset-css/card-size"],
    ["a data-slot selector", '[data-slot="button"] { color: red; }\n', "sunset-css/no-data-slot"],
  ];
  it.each(cases)("fails %s", async (_what, css, rule) => {
    const result = await lintCss(css);
    expect(result.ok).toBe(false);
    expect(result.log).toContain(rule);
    expect(result.evidence.citations?.[0]).toMatchObject({ file: "src/app.css" });
  });

  it("passes CSS that reads tokens and sets its own spacing without gap or card size", async () => {
    const css =
      ".note { color: var(--sunset-status-info); margin-top: 12px; }\n/* gap: 4px in a comment */\n";
    expect((await lintCss(css)).ok).toBe(true);
  });

  it("reports the line, and keeps the line hash when the line moves", () => {
    const first = scanCss("a.css", ".a {\n  gap: 4px;\n}\n");
    const moved = scanCss("a.css", "\n\n.a {\n  gap: 4px;\n}\n");
    expect(first).toHaveLength(1);
    expect(first[0]?.line).toBe(2);
    expect(moved[0]?.line).toBe(4);
    expect(moved[0]?.lineHash).toBe(first[0]?.lineHash);
  });

  it("the semgrep rules file and the built-in scanner define the same rules", () => {
    const doc = parse(readFileSync(semgrepRulesPath(), "utf8")) as { rules: { id: string }[] };
    expect(doc.rules.map((r) => r.id).sort()).toEqual(
      Object.values(CSS_RULES)
        .map((r) => r.id)
        .sort(),
    );
  });
});
