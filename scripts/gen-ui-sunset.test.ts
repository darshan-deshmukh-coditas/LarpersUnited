// M09.T10 and T11: the UI-SUNSET generator, on a trimmed copy of the package's rules.md.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EMPTY_LOCK } from "../src/rules/gen/lock.js";
import { parseCardFile } from "../src/rules/load.js";
import { generateUiSunset, parseUiMap, readInstalledRules, splitSunsetRules } from "./gen-ui-sunset.js";

const RULES = readFileSync(
  path.join(import.meta.dirname, "..", "test", "fixtures", "skills", "sunset-rules.md"),
  "utf8",
);
const MAP = `
UI-03:
  match: ["Everything must be inside SunsetProvider", "No SunsetProvider"]
  kind: lint
  checker: [sunset/require-provider, S-1]
UI-04:
  match: ["cannot be restyled"]
  kind: lint
  checker: sunset/no-seal-bypass
UI-07:
  match: ["Never set or override any"]
  kind: lint
  checker: [sunset/no-token-override]
UI-08:
  match: ["Gaps between blocks", "Cards in a GridItem"]
  kind: lint
  checker: [sunset/no-own-gap, sunset/card-size]
UI-18:
  rule: The provider sets contrast="aa".
  where: spec §7d
  kind: gate
  checker: sunset-setup
`;
const rules = { version: "0.18.0", text: RULES };
const generate = (map = MAP) => generateUiSunset({ rules, map: parseUiMap(map, "map"), lock: EMPTY_LOCK });

describe("M09.T10 generate UI-nn cards", () => {
  it("splits rules.md into one entry per bullet of its rule sections", () => {
    const bullets = splitSunsetRules(RULES);
    expect(bullets.map((b) => b.section)).toEqual([
      "The rules",
      "The rules",
      "The rules",
      "The rules",
      "The rules",
      "The rules",
      "Sunset's variables",
      "Sunset's variables",
      "Common mistakes",
      "Common mistakes",
    ]);
    expect(bullets.some((b) => /sunset\/no-seal-bypass/.test(b.text))).toBe(false); // the lint table is not a rule
  });

  it("gives mapped rules their checker and everything else is reviewer only", () => {
    const { cards, warnings } = generate();
    const card = (id: string) => cards.find((c) => c.id === id);
    expect(card("UI-04")).toMatchObject({
      checker: "sunset/no-seal-bypass",
      checkerKind: "lint",
      pack: "coditas",
    });
    expect(card("UI-04")?.rule).toMatch(/cannot be restyled/);
    // two bullets from two sections become one rule
    expect(card("UI-03")?.rule).toMatch(/inside SunsetProvider/);
    expect(card("UI-03")?.rule).toMatch(/No `?SunsetProvider/);
    expect(card("UI-03")?.checker).toBe("sunset/require-provider, S-1");
    expect(card("UI-08")?.rule).toMatch(/Gaps between blocks/);
    expect(card("UI-08")?.rule).toMatch(/Cards in a GridItem/);
    // a bullet of the package nobody named
    const stray = cards.find((c) => /brand new widget/.test(c.rule));
    expect(stray).toMatchObject({ checker: "reviewer", checkerKind: "reviewer" });
    expect(stray?.id).toMatch(/^UI-(19|2\d)$/); // after the ids the YAML names
    // a rule that is not in the package comes from the YAML, marked docs-site
    expect(card("UI-18")).toMatchObject({
      source: "docs-site",
      checker: "sunset-setup",
      checkerKind: "gate",
    });
    // a mapped id with no bullet and no text is reported, not invented
    expect(warnings).toEqual([]);
    expect(cards.every((c) => c.service === "sunset")).toBe(true);
  });

  it("reports an entry whose bullets are gone from this version of the package", () => {
    const { cards, warnings } = generate(`${MAP}UI-12:\n  match: ["Setting a value without"]\n`);
    expect(cards.some((c) => c.id === "UI-12")).toBe(true); // matched by the fixture's Common mistakes
    const gone = generate(`${MAP}UI-13:\n  match: ["Putting a control inside a trigger"]\n`);
    expect(gone.cards.some((c) => c.id === "UI-13")).toBe(false);
    expect(gone.warnings[0]).toMatch(/UI-13: no bullet of agents\/rules\.md 0\.18\.0 matches/);
    expect(warnings).toEqual([]);
  });

  it("writes a file the loader reads, with the source version and hash in its header", () => {
    const { files } = generate();
    const ui = files.find((f) => f.path === "coditas/UI-SUNSET.md");
    expect(ui?.text).toMatch(/@coditas-ai\/sunset-ui 0\.18\.0 \(sha256 [0-9a-f]{12}\)/);
    const parsed = parseCardFile(ui?.text ?? "", "coditas/UI-SUNSET.md", "coditas");
    expect(parsed.map((c) => c.id)).toEqual(generate().cards.map((c) => c.id));
    expect(generate().files).toEqual(files); // deterministic
  });

  it("keeps an unnamed bullet's id when the package rewords it", () => {
    const first = generate();
    const reworded = RULES.replace(
      "Always label a brand new widget in a way no checker can see.",
      "Label every brand new widget in a way that no checker can see.",
    );
    const second = generateUiSunset({
      rules: { version: "0.18.0", text: reworded },
      map: parseUiMap(MAP, "map"),
      lock: JSON.parse(first.files[1]?.text ?? "{}") as typeof EMPTY_LOCK,
    });
    expect(second.cards.find((c) => /brand new widget/.test(c.rule))?.id).toBe(
      first.cards.find((c) => /brand new widget/.test(c.rule))?.id,
    );
  });
});

describe("M09.T11 the pinned version", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function installed(version: string): string {
    const dir = mkdtempSync(path.join(tmpdir(), "sunset-pkg-"));
    dirs.push(dir);
    mkdirSync(path.join(dir, "agents"), { recursive: true });
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "@coditas-ai/sunset-ui", version }));
    writeFileSync(path.join(dir, "agents", "rules.md"), RULES);
    return dir;
  }

  it("reads rules.md of the pinned installed version", () => {
    const got = readInstalledRules(installed("0.18.0"), "0.18.0");
    expect(got.version).toBe("0.18.0");
    expect(got.text).toBe(RULES);
  });

  it("refuses when the installed version differs from the pinned one", () => {
    expect(() => readInstalledRules(installed("0.19.0"), "0.18.0")).toThrow(
      /installed .* is 0\.19\.0, the pinned version is 0\.18\.0/,
    );
  });

  it("refuses when nothing is installed or nothing is pinned", () => {
    expect(() => readInstalledRules(path.join(tmpdir(), "no-such-sunset"), "0.18.0")).toThrow(
      /not installed/,
    );
    expect(() => readInstalledRules(installed("0.18.0"), undefined)).toThrow(/sunset-version\.txt/);
  });
});
