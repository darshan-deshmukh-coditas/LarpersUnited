import { afterEach, describe, expect, it } from "vitest";
import { managerFixture, type ManagerFixture } from "../../test/support/manager-fixture.js";
import type { Card } from "../core/schemas.js";
import { badFiles, createFixer, truncateFailure, type Failure } from "./fixer.js";
import type { RepoView } from "./repo-view.js";
import { ITEMS_SPEC } from "../../test/support/items-spec.js";

const json = (value: unknown): { content: string } => ({ content: JSON.stringify(value) });

let fx: ManagerFixture | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
});

const TEST_SOURCE = "expect(filterItems(items, 'AL')).toEqual(['Alpha'])";
const failures: Failure[] = [
  {
    testName: "filters by name ignoring case",
    message: `AssertionError: expected [] to equal ['Alpha']\n  12| ${TEST_SOURCE}\n  13| })\n`,
    file: "server/items.sealed.test.ts",
    line: 12,
    criteria: ["AC-3"],
  },
  {
    testName: "returns 400 for a long q",
    message: "expected 200 to be 400",
    file: "server/items.sealed.test.ts",
    line: 30,
    criteria: ["AC-4"],
  },
  {
    testName: "shows No items match",
    message: "Unable to find text",
    file: "src/ItemsPage.sealed.test.tsx",
    line: 8,
    criteria: ["AC-5"],
  },
];

const fixCard = (over: Record<string, unknown>) => ({
  id: "F-1",
  title: "Make the filter ignore case",
  criteria: ["AC-3"],
  layers: ["route"],
  allowedFiles: ["server/app.ts"],
  targetSymbols: ["createApp"],
  testCommand: "npx vitest run server",
  priority: 1,
  failures: [1],
  ...over,
});

describe("fixer.fromFailures (M07.09)", () => {
  it("M07.T22 turns 3 failures into fix cards that cite names and file:line, with no test source", async () => {
    fx = await managerFixture();
    fx.llm.script(
      "a1",
      json({
        cards: [
          fixCard({}),
          fixCard({ id: "F-2", title: "Validate q length", criteria: ["AC-4"], failures: [2] }),
          fixCard({
            id: "F-3",
            title: "Show the empty message",
            layers: ["page"],
            allowedFiles: ["src/ItemsPage.tsx"],
            failures: [3],
          }),
        ],
      }),
    );
    const fixer = createFixer({ router: fx.router, store: fx.store, budgetTokens: 50_000 });
    const cards = await fixer.fromFailures(failures, ITEMS_SPEC);

    expect(cards).toHaveLength(3);
    for (const card of cards) expect(card.kind).toBe("fix");
    const titles = cards.map((c) => c.title).join("\n");
    for (const f of failures) {
      expect(titles).toContain(f.testName);
      expect(titles).toContain(`${f.file ?? ""}:${String(f.line)}`);
    }
    expect(cards[0]?.criteria).toEqual(["AC-3"]);

    const prompt = JSON.stringify(fx.llm.requests.map((r) => r.body["messages"]));
    expect(prompt).toContain("filters by name ignoring case");
    expect(prompt).toContain("expected [] to equal");
    expect(prompt).not.toContain(TEST_SOURCE);
    expect(prompt).not.toContain("12|");
  });

  it("assigns a failure the model forgot to the first card", async () => {
    fx = await managerFixture();
    fx.llm.script("a1", json({ cards: [fixCard({ failures: [1] })] }));
    const cards = await createFixer({ router: fx.router, budgetTokens: 50_000 }).fromFailures(
      failures,
      ITEMS_SPEC,
    );
    expect(cards).toHaveLength(1);
    expect(cards[0]?.title).toContain("shows No items match");
    expect(cards[0]?.criteria).toEqual(expect.arrayContaining(["AC-3", "AC-4", "AC-5"]));
  });

  it("truncateFailure drops code frames and long output", () => {
    const text = truncateFailure(`boom\n  > 4| secret()\n${"x\n".repeat(50)}`);
    expect(text).not.toContain("secret");
    expect(text.split("\n").length).toBeLessThanOrEqual(6);
  });
});

const big: Card = {
  id: "C-09",
  title: "Everything at once",
  kind: "build",
  criteria: ["AC-1", "AC-2"],
  layers: ["route", "page"],
  allowedFiles: ["server/a.ts", "server/b.ts", "src/C.tsx", "src/D.tsx"],
  targetSymbols: ["a", "b"],
  nearestPattern: "server/app.ts",
  ruleIds: [],
  testCommand: "npm test",
  dependsOn: ["C-01"],
  priority: 80,
  contextTier: "S",
};
const part = (id: string, files: string[], criteria: string[]) => ({
  id,
  title: `Part ${id}`,
  criteria,
  layers: ["route"],
  allowedFiles: files,
  targetSymbols: [],
  testCommand: "npm test",
  priority: 80,
});

describe("fixer.replan (M07.09)", () => {
  const fileTokens = (): number => 4000;

  it("M07.T23 splits an oversized card into cards that fit and keep the criteria", async () => {
    fx = await managerFixture();
    fx.llm.script(
      "a1",
      json({
        cards: [
          part("x", ["server/a.ts", "server/b.ts"], ["AC-1"]),
          part("y", ["src/C.tsx", "src/D.tsx"], ["AC-2"]),
        ],
      }),
    );
    const fixer = createFixer({ router: fx.router, store: fx.store, budgetTokens: 15_000, fileTokens });
    const cards = await fixer.replan(big, ["attempt 1 failed at run-checks"]);
    expect(cards.length).toBeGreaterThanOrEqual(2);
    expect(new Set(cards.flatMap((c) => c.criteria))).toEqual(new Set(big.criteria));
    expect(cards.map((c) => c.id)).toEqual(["C-09.1", "C-09.2"]);
    expect(cards[0]?.dependsOn).toEqual(["C-01"]);
    expect(cards[1]?.dependsOn).toEqual(["C-09.1"]);
    expect(cards.every((c) => c.nearestPattern === "server/app.ts")).toBe(true);
  });

  it("re-asks once when a split card is still too big, then splits by files in code", async () => {
    fx = await managerFixture();
    const same = json({
      cards: [
        part("x", ["server/a.ts", "server/b.ts", "src/C.tsx"], ["AC-1"]),
        part("y", ["src/D.tsx"], ["AC-2"]),
      ],
    });
    fx.llm.script("a1", same, same);
    const fixer = createFixer({ router: fx.router, budgetTokens: 12_000, fileTokens });
    const cards = await fixer.replan(big, []);
    expect(fx.llm.requests).toHaveLength(2);
    expect(cards.length).toBeGreaterThanOrEqual(2);
    expect(new Set(cards.flatMap((c) => c.criteria))).toEqual(new Set(big.criteria));
    for (const c of cards) expect(c.allowedFiles.length).toBeLessThan(big.allowedFiles.length);
  });

  it("raises the context tier when the model keeps one card", async () => {
    fx = await managerFixture();
    fx.llm.script(
      "a1",
      json({ cards: [{ ...part("C-09", big.allowedFiles, ["AC-1", "AC-2"]), contextTier: "M" }] }),
    );
    const cards = await createFixer({ router: fx.router, budgetTokens: 100_000, fileTokens }).replan(big, []);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ id: "C-09", contextTier: "M" });
  });
});

describe("fixer.badFiles (rehearsal run 3)", () => {
  const files = ["src/ItemsPage.tsx", "server/app.ts"];
  const view = { files, has: (f: string) => files.includes(f) } as unknown as RepoView;
  it("rejects wildcards, placeholders and missing folders; allows a new file in an existing folder", () => {
    expect(
      badFiles(
        ["src/routes/items.*", "TBD", "src/pages/items.tsx", "src/ItemsPage.tsx", "src/ItemsCount.tsx"],
        view,
      ),
    ).toEqual(["src/routes/items.*", "TBD", "src/pages/items.tsx"]);
  });
  it("checks nothing without a repo view", () => {
    expect(badFiles(["TBD"], undefined)).toEqual([]);
  });
});
