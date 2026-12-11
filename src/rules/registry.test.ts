// M09.T06, T07, T08: the registry gate. T08 runs on the committed `rules/`, so `npm run check` fails
// if any rule has no checker, names a checker that does not exist, or a generated file has drifted.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { knownCheckers, SUNSET_LINT_RULES } from "./known-checkers.js";
import { renderRegistry } from "./gen/registry-md.js";
import { serializeCards } from "./load.js";
import { RULES_ROOT } from "./load.js";
import { checkRegistry } from "./registry.js";
import type { RuleCard } from "./types.js";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const tmp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "registry-"));
  made.push(dir);
  return dir;
};

const card = (id: string, checker: string, kind: RuleCard["checkerKind"] = "lint"): RuleCard => ({
  id,
  rule: `Rule ${id}.`,
  where: "somewhere",
  checker,
  checkerKind: kind,
  layers: ["page"],
  pack: "coditas",
  file: "coditas/x.md",
});

function rulesDir(cards: RuleCard[]): string {
  const root = tmp();
  mkdirSync(path.join(root, "coditas"), { recursive: true });
  writeFileSync(path.join(root, "coditas", "x.md"), serializeCards(cards, "# test"));
  writeFileSync(path.join(root, "REGISTRY.md"), renderRegistry(cards));
  return root;
}

describe("M09.T06 every rule has a real checker", () => {
  const known = new Set(["reviewer", "sunset/no-seal-bypass", "run-checks"]);

  it("passes when every rule names known checkers", () => {
    const root = rulesDir([
      card("UI-01", "sunset/no-seal-bypass"),
      card("UI-02", "run-checks, reviewer", "gate"),
      card("UI-03", "reviewer", "reviewer"),
    ]);
    expect(checkRegistry(known, { root })).toEqual({ missing: [], unknown: [], drift: [] });
  });

  it("fails when a rule has an empty checker", () => {
    const root = rulesDir([card("UI-01", "sunset/no-seal-bypass"), card("UI-02", "")]);
    expect(checkRegistry(known, { root }).missing).toEqual(["UI-02"]);
  });

  it("fails when a checker names something that does not exist", () => {
    const root = rulesDir([card("UI-01", "sunset/no-such-rule"), card("UI-02", "run-checks, nope", "gate")]);
    expect(checkRegistry(known, { root }).unknown).toEqual(["UI-01: sunset/no-such-rule", "UI-02: nope"]);
  });

  it("fails when the kind and the checker disagree about reviewer", () => {
    const root = rulesDir([
      card("UI-01", "run-checks", "reviewer"),
      card("UI-02", "reviewer, run-checks", "gate"),
    ]);
    const { unknown } = checkRegistry(known, { root });
    expect(unknown).toHaveLength(2);
    expect(unknown[0]).toMatch(/UI-01: kind is reviewer/);
    expect(unknown[1]).toMatch(/UI-02: kind is gate but the first checker is reviewer/);
  });
});

describe("M09.T07 drift", () => {
  function copyOfRules(): string {
    const root = path.join(tmp(), "rules");
    cpSync(RULES_ROOT, root, { recursive: true });
    return root;
  }

  it("is clean on an untouched copy of the committed rules", () => {
    expect(checkRegistry(knownCheckers(), { root: copyOfRules() }).drift).toEqual([]);
  });

  it("fails when a generated rule file differs from a fresh regeneration", () => {
    const root = copyOfRules();
    const file = path.join(root, "backend", "route.md");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace("exactly one service call", "as many service calls as it likes"),
    );
    const { drift } = checkRegistry(knownCheckers(), { root });
    expect(drift).toEqual([
      expect.stringMatching(/rules\/backend\/route\.md differs from a fresh regeneration/),
    ]);
  });

  it("fails when REGISTRY.md is stale, when a generated file is stale, and when the UI card is edited", () => {
    const root = copyOfRules();
    writeFileSync(path.join(root, "REGISTRY.md"), "# old\n");
    writeFileSync(
      path.join(root, "frontend", "gone.md"),
      serializeCards(
        [{ ...card("FE-GONE-01", "reviewer", "reviewer"), pack: "frontend" }],
        "# a step the skill no longer has",
      ),
    );
    const ui = path.join(root, "coditas", "UI-SUNSET.md");
    writeFileSync(ui, readFileSync(ui, "utf8").replace("sunset/no-seal-bypass", "sunset/no-raw-color"));
    const text = checkRegistry(knownCheckers(), { root }).drift.join("\n");
    expect(text).toMatch(/rules\/REGISTRY\.md differs/);
    expect(text).toMatch(/rules\/frontend\/gone\.md is stale/);
    expect(text).toMatch(/rules\/coditas\/UI-SUNSET\.md differs/);
  });

  it("fails when a checker map names a rule that no longer exists, or a vendored skill went stale", () => {
    const root = copyOfRules();
    const map = path.join(root, "backend", "checkers.yaml");
    writeFileSync(map, `${readFileSync(map, "utf8")}BE-GONE-09:\n  kind: gate\n  checker: scope\n`);
    expect(checkRegistry(knownCheckers(), { root }).drift.join("\n")).toMatch(
      /checkers\.yaml names BE-GONE-09/,
    );
  });
});

describe("M09.T08 the real registry", () => {
  const problems = checkRegistry(knownCheckers());

  it("has no rule without a checker", () => {
    expect(problems.missing).toEqual([]);
  });

  it("names only checkers that exist", () => {
    expect(problems.unknown).toEqual([]);
  });

  it("has no drift between the skills, the Sunset package copy, the cards and REGISTRY.md", () => {
    expect(problems.drift).toEqual([]);
  });

  it("knows the Sunset lint rules, the gates, the harness checks and the login tests", () => {
    const known = knownCheckers();
    for (const name of [
      ...SUNSET_LINT_RULES,
      "gitleaks",
      "tests-required",
      "sunset-setup",
      "axe",
      "crawler",
      "login-test-7",
      "S-8",
      "reviewer",
    ]) {
      expect(known.has(name)).toBe(true);
    }
    expect(known.has("login-test-8")).toBe(false);
  });
});
