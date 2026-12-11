// M09.T09: the Coditas-wide pack, hand-written from the spec's tables.
import { describe, expect, it } from "vitest";
import { loadRules } from "./load.js";

const cards = loadRules().filter((card) => card.pack === "coditas");

describe("M09.T09 Coditas-wide pack", () => {
  const auth = cards.filter((card) => card.file === "coditas/AUTH-POTATO.md");

  it("holds AUTH-01 to AUTH-09, each tied to the potato service", () => {
    expect(auth.map((card) => card.id)).toEqual(
      Array.from({ length: 9 }, (_, i) => `AUTH-0${String(i + 1)}`),
    );
    expect(auth.every((card) => card.service === "potato")).toBe(true);
  });

  it("names for each AUTH rule the checker the spec's §7c table names", () => {
    const checker = (id: string): string[] =>
      (auth.find((card) => card.id === id)?.checker ?? "").split(", ");
    expect(checker("AUTH-01")).toContain("login-test-1");
    expect(checker("AUTH-02")).toEqual(["login-test-2"]);
    expect(checker("AUTH-03")).toEqual(expect.arrayContaining(["gitleaks", "auth-bundle", "reviewer"]));
    expect(checker("AUTH-04")).toContain("gitleaks");
    expect(checker("AUTH-05")).toEqual(expect.arrayContaining(["login-test-4", "login-test-5"]));
    expect(checker("AUTH-06")).toEqual(["login-test-6"]);
    expect(checker("AUTH-07")).toEqual(["login-test-7"]);
    expect(checker("AUTH-08")).toEqual(["reviewer"]);
    expect(checker("AUTH-09")).toEqual(["potato-check"]);
  });

  it("holds the PERF, A11Y, JOURNEYS and briefing rules of §7b with their budgets", () => {
    const text = (id: string): string => cards.find((card) => card.id === id)?.rule ?? "";
    expect(text("PERF-01")).toMatch(/p95 under 300 ms at 20 requests per second/);
    expect(text("PERF-02")).toMatch(/LCP|Largest Contentful Paint under 2\.5 s on the mobile profile/);
    expect(text("A11Y-01")).toMatch(/zero violations/);
    expect(text("A11Y-02")).toMatch(/keyboard/);
    expect(text("JOURNEY-01")).toMatch(/every button and link/);
    expect(cards.find((card) => card.id === "TESTS-REQUIRED-01")?.checker).toBe("tests-required");
    expect(cards.find((card) => card.id === "NO-SECRETS-01")?.checker).toBe("gitleaks");
  });

  it("keeps every rule short enough for a small coder: one to three lines", () => {
    for (const card of cards) expect(card.rule.split("\n").length).toBeLessThanOrEqual(3);
  });
});
