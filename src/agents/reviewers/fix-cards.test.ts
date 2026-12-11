/**
 * M11.T11: blocker and major findings go to `fixer.fromFailures` and come back as `kind: "fix"`
 * cards; minors go to `<run>/review/notes.jsonl` only.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { managerFixture, type ManagerFixture } from "../../../test/support/manager-fixture.js";
import type { Card } from "../../core/schemas.js";
import { createFixer, FIX_PRIORITY, type Failure, type Fixer } from "../fixer.js";
import type { SpecDoc } from "../spec-doc.js";
import { ITEMS_SPEC } from "../../../test/support/items-spec.js";
import { findingsToFixCards, findingToFailure, NOTES_FILE } from "./fix-cards.js";
import type { Finding } from "./types.js";

const blocker: Finding = {
  reviewer: "security",
  ruleId: "NO-SECRETS",
  severity: "blocker",
  file: "server/config.ts",
  line: 4,
  message: "Hard-coded API key in source",
};
const major: Finding = {
  reviewer: "standards",
  severity: "major",
  file: "server/app.ts",
  line: 12,
  message: "Route skips the validate step",
};
const minor: Finding = {
  reviewer: "tests",
  ruleId: "TEST-NAMES",
  severity: "minor",
  file: "server/app.test.ts",
  line: 3,
  message: "Test name does not say the behaviour",
};
const uiMajor: Finding = {
  reviewer: "ui",
  ruleId: "UI-17",
  severity: "major",
  screenshot: "items-375.png",
  page: "/items",
  message: "Status shown only as a colour",
};

/** A fixer that records its calls and returns one fix card per failure. */
function fakeFixer(): Pick<Fixer, "fromFailures"> & { calls: { failures: Failure[]; spec: SpecDoc }[] } {
  const calls: { failures: Failure[]; spec: SpecDoc }[] = [];
  return {
    calls,
    fromFailures: (failures, spec) => {
      calls.push({ failures: [...failures], spec });
      return Promise.resolve(
        failures.map((f, i): Card => ({
          id: `FIX-${String(i + 1)}`,
          title: `Fix ${f.testName}`,
          kind: "fix",
          criteria: f.criteria ?? [],
          layers: ["route"],
          allowedFiles: f.file === undefined ? [] : [f.file],
          targetSymbols: [],
          nearestPattern: "",
          ruleIds: [],
          testCommand: "npm test",
          dependsOn: [],
          priority: FIX_PRIORITY,
          contextTier: "S",
        })),
      );
    },
  };
}

const readNotes = (file: string): Record<string, unknown>[] =>
  readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

let fx: ManagerFixture | undefined;
let tmp: string | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
});

describe("findingsToFixCards (M11.07)", () => {
  it("M11.T11 sends blockers and majors to fixer.fromFailures and writes minors to notes.jsonl only", async () => {
    tmp = mkdtempSync(path.join(tmpdir(), "fix-cards-"));
    const fixer = fakeFixer();
    const cards = await findingsToFixCards([blocker, minor, major], {
      fixer,
      spec: ITEMS_SPEC,
      runDir: tmp,
      cardId: "C-01",
      criteria: ["AC-3"],
    });

    expect(cards).toHaveLength(2);
    for (const card of cards) expect(card.kind).toBe("fix");
    expect(fixer.calls).toHaveLength(1);
    const sent = fixer.calls[0]?.failures ?? [];
    expect(fixer.calls[0]?.spec).toBe(ITEMS_SPEC);
    expect(sent.map((f) => f.testName)).toEqual(["review:security:NO-SECRETS", "review:standards:finding"]);
    expect(sent[0]).toMatchObject({ file: "server/config.ts", line: 4, criteria: ["AC-3"] });
    expect(sent[0]?.message).toContain("Hard-coded API key in source");
    expect(JSON.stringify(sent)).not.toContain(minor.message);

    const notes = readNotes(path.join(tmp, ...NOTES_FILE.split("/")));
    expect(notes).toEqual([{ cardId: "C-01", ...minor }]);
  });

  it("makes no fixer call when there are only minors, and appends across calls", async () => {
    fx = await managerFixture();
    const fixer = fakeFixer();
    const options = { fixer, spec: ITEMS_SPEC, store: fx.store };
    expect(await findingsToFixCards([minor], options)).toEqual([]);
    expect(await findingsToFixCards([{ ...minor, line: 9 }], options)).toEqual([]);
    expect(fixer.calls).toHaveLength(0);
    const notes = readNotes(path.join(fx.store.dir, "review", "notes.jsonl"));
    expect(notes.map((n) => n["line"])).toEqual([3, 9]);
  });

  it("makes no fixer call and writes nothing for no findings", async () => {
    tmp = mkdtempSync(path.join(tmpdir(), "fix-cards-"));
    const fixer = fakeFixer();
    expect(await findingsToFixCards([], { fixer, spec: ITEMS_SPEC, runDir: tmp })).toEqual([]);
    expect(fixer.calls).toHaveLength(0);
    expect(existsSync(path.join(tmp, "review"))).toBe(false);
  });

  it("puts a UI finding's screenshot and page into the failure message", () => {
    const failure = findingToFailure(uiMajor);
    expect(failure.testName).toBe("review:ui:UI-17");
    expect(failure.message).toContain("Status shown only as a colour");
    expect(failure.message).toContain("screenshot: items-375.png");
    expect(failure.message).toContain("page: /items");
    expect(failure.file).toBeUndefined();
    expect(failure.criteria).toBeUndefined();
  });

  it("M11.T11 through the real fixer: blocking findings come back as kind fix cards", async () => {
    fx = await managerFixture();
    fx.llm.script("a1", {
      content: JSON.stringify({
        cards: [
          {
            id: "F-1",
            title: "Move the key to env",
            criteria: ["AC-3"],
            layers: ["route"],
            allowedFiles: ["server/config.ts"],
            targetSymbols: [],
            testCommand: "npx vitest run server",
            priority: 1,
            failures: [1, 2],
          },
        ],
      }),
    });
    const fixer = createFixer({ router: fx.router, store: fx.store, budgetTokens: 50_000 });
    const cards = await findingsToFixCards([blocker, minor, uiMajor], {
      fixer,
      spec: ITEMS_SPEC,
      store: fx.store,
      criteria: ["AC-3"],
    });

    expect(cards).toHaveLength(1);
    expect(cards[0]?.kind).toBe("fix");
    expect(cards[0]?.title).toContain("review:security:NO-SECRETS");
    const prompt = JSON.stringify(fx.llm.requests.map((r) => r.body["messages"]));
    expect(prompt).toContain("Hard-coded API key in source");
    expect(prompt).toContain("items-375.png");
    expect(prompt).not.toContain(minor.message);
    expect(readNotes(path.join(fx.store.dir, "review", "notes.jsonl"))).toEqual([minor]);
  });
});
