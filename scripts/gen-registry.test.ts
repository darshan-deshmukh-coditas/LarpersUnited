// M09.T05: a rule missing from checkers.yaml is "reviewer only" in REGISTRY.md.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { generateRuleCards } from "../src/rules/gen/cards.js";
import { parseCheckerMap } from "../src/rules/gen/checkers-map.js";
import { EMPTY_LOCK } from "../src/rules/gen/lock.js";
import { renderRegistry } from "./gen-registry.js";

const skill = readFileSync(
  path.join(import.meta.dirname, "..", "test", "fixtures", "skills", "frontend-standards.SKILL.md"),
  "utf8",
);

describe("M09.T05 reviewer-only rules", () => {
  const checkers = parseCheckerMap("FE-API-01:\n  kind: semgrep\n  checker: codisoc/rtk-tags\n", "map");
  const { cards } = generateRuleCards("frontend-standards", { skill, lock: EMPTY_LOCK, checkers });
  const registry = renderRegistry(cards);
  const row = (id: string): string => registry.split("\n").find((line) => line.startsWith(`| ${id} |`)) ?? "";

  it("gives a rule missing from checkers.yaml checkerKind reviewer", () => {
    expect(cards.find((c) => c.id === "FE-API-02")).toMatchObject({
      checkerKind: "reviewer",
      checker: "reviewer",
    });
  });

  it('lists it in REGISTRY.md with "reviewer only", and a mapped rule without the flag', () => {
    expect(row("FE-API-02")).toMatch(/\| reviewer \| reviewer only \|$/);
    expect(row("FE-API-01")).toMatch(/`codisoc\/rtk-tags` \| semgrep \| {2}\|$/);
  });

  it("counts both kinds in its summary line", () => {
    expect(registry).toMatch(
      new RegExp(
        `${String(cards.length)} rules: 1 with a checker, ${String(cards.length - 1)} reviewer only`,
      ),
    );
  });

  it("escapes pipes and cuts long rules to one table line", () => {
    const long = renderRegistry([
      { ...(cards[0] as (typeof cards)[number]), id: "X-TEST-01", rule: `a | b ${"long ".repeat(60)}` },
    ]);
    const line = long.split("\n").find((l) => l.startsWith("| X-TEST-01"));
    expect(line).toContain("a \\| b");
    expect(line).toContain("…");
  });
});
