import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { managerFixture, type ManagerFixture } from "../../../test/support/manager-fixture.js";
import { fixtureSpecText } from "../../../test/support/problem-fixture.js";
import { EnvelopeSchema } from "../../core/schemas.js";
import { createFixer } from "../fixer.js";
import {
  ACCEPTANCE_AGENT,
  ACCEPTANCE_FILE,
  createAcceptanceStation,
  summarizeDiff,
  type AcceptanceDeps,
} from "./acceptance.js";

const LONG = 60_000;
const json = (value: unknown): { content: string } => ({ content: JSON.stringify(value) });

/** The run's final diff: the filter route and the page, but no "No items match" empty state (AC-5). */
const PATCH = [
  "diff --git a/server/app.ts b/server/app.ts",
  "--- a/server/app.ts",
  "+++ b/server/app.ts",
  "@@ -1,3 +1,5 @@",
  ' app.get("/api/items", (req, res) => {',
  '+  const q = String(req.query.q ?? "").toLowerCase();',
  "+  res.json({ items: items.filter((i) => i.name.toLowerCase().includes(q)) });",
  "-  res.json({ items });",
  " });",
  "diff --git a/src/pages/ItemsPage.tsx b/src/pages/ItemsPage.tsx",
  "--- a/src/pages/ItemsPage.tsx",
  "+++ b/src/pages/ItemsPage.tsx",
  "@@ -1,2 +1,4 @@",
  '+<input aria-label="Filter" value={q} onChange={(e) => setQ(e.target.value)} />',
  "+{shown.map((item) => <li key={item.id}>{item.name}</li>)}",
  "",
].join("\n");

const REPORT = "integration.result {passing: 12, total: 12, sealed: {passing: 6, total: 6}}";

let fx: ManagerFixture | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
});

async function setup(extra: Partial<AcceptanceDeps> = {}) {
  fx = await managerFixture({});
  fx.store.writeText("SPEC.md", fixtureSpecText());
  const station = createAcceptanceStation({
    router: fx.router,
    fixer: createFixer({ router: fx.router, store: fx.store, budgetTokens: 50_000 }),
    coderModel: "a1@pa",
    readDiff: () => PATCH,
    readReport: () => REPORT,
    ...extra,
  });
  return { fx, station };
}

const readAcceptance = (f: ManagerFixture) =>
  EnvelopeSchema.parse(JSON.parse(readFileSync(path.join(f.store.dir, ACCEPTANCE_FILE), "utf8")));

const systemOf = (body: Record<string, unknown>): string => {
  const messages = body["messages"] as { role: string; content: unknown }[];
  const content = messages.find((m) => m.role === "system")?.content;
  return typeof content === "string" ? content : "";
};

describe("acceptance station (M11.09)", () => {
  it(
    "M11.T15 a criterion with no matching code or test is a gap, the gap becomes a fix card, and the result is ok: false",
    async () => {
      const { fx, station } = await setup();
      // b1 is the first think-L model outside the coder's family (a1 = fam1).
      fx.llm.script(
        "b1",
        json({
          pass: false,
          why: "AC-5 has no empty-state message in the diff and no test; the rest are covered.",
          gaps: [
            {
              criterion: "AC-5",
              message: "Nothing shows 'No items match' when the filter matches nothing.",
              file: "src/pages/ItemsPage.tsx",
            },
            { criterion: "AC-99", message: "not a real criterion" },
          ],
        }),
      );
      // The fixer (think-M) turns the gap into a fix card.
      fx.llm.script(
        "a1",
        json({
          cards: [
            {
              id: "F-1",
              title: "Show the empty state on the items page",
              criteria: ["AC-5"],
              layers: ["page"],
              allowedFiles: ["src/pages/ItemsPage.tsx"],
              targetSymbols: ["ItemsPage"],
              failures: [1],
            },
          ],
        }),
      );

      const result = await station.run(fx.ctx);

      expect(result).toMatchObject({ ok: false, next: "build", pass: false });
      expect(result.gaps.map((g) => g.criterion)).toEqual(["AC-5"]);
      expect(result.cards).toHaveLength(1);
      expect(result.cards[0]).toMatchObject({ id: "F-1", kind: "fix", criteria: ["AC-5"] });

      // The acceptance call went to b1 only, never to the coder's family.
      const acceptanceSystem = systemOf(fx.llm.requestsFor("b1")[0]?.body ?? {});
      expect(acceptanceSystem).toContain("acceptance reviewer");
      expect(fx.llm.requestsFor("a1").some((r) => systemOf(r.body).includes("acceptance reviewer"))).toBe(
        false,
      );

      // The reviewer saw the criteria verbatim, the diff summary and the report.
      const user = JSON.stringify(fx.llm.requestsFor("b1")[0]?.body["messages"]);
      expect(user).toContain('AC-5: When nothing matches, the page shows the message \\"No items match\\".');
      expect(user).toContain("server/app.ts (+2 -1)");
      expect(user).toContain("integration.result");

      // The fixer saw the gap as a failure for AC-5.
      const fixerAsk = JSON.stringify(fx.llm.requestsFor("a1")[0]?.body["messages"]);
      expect(fixerAsk).toContain("acceptance: AC-5 not met");

      // The fix card is written and queued.
      expect(readdirSync(path.join(fx.store.dir, "cards"))).toContain("F-1.json");
      expect(fx.store.loadState().cards["F-1"]).toEqual({ status: "queued", attempts: 0 });

      const envelope = readAcceptance(fx);
      expect(envelope).toMatchObject({ agent: ACCEPTANCE_AGENT, station: "review", status: "failed" });
      expect(envelope.model).toContain("b1");
      expect(envelope.payload).toMatchObject({ pass: false, fixCards: ["F-1"] });
    },
    LONG,
  );

  it(
    "M11.T16 when every criterion is covered it passes and writes review/acceptance.json with agent, model and why",
    async () => {
      const { fx, station } = await setup();
      fx.llm.script(
        "b1",
        json({ pass: true, why: "All six criteria have code and a passing test.", gaps: [] }),
      );

      const result = await station.run(fx.ctx);

      expect(result).toMatchObject({ ok: true, pass: true, gaps: [], cards: [] });
      expect(result.next).toBeUndefined();
      expect(fx.llm.requestsFor("a1")).toHaveLength(0); // no fixer call, no coder-family review
      expect(existsSync(path.join(fx.store.dir, "cards", "F-1.json"))).toBe(false);

      const envelope = readAcceptance(fx);
      expect(envelope.agent).toBe(ACCEPTANCE_AGENT);
      expect(envelope.model).toContain("b1");
      expect(envelope.why).toBe("All six criteria have code and a passing test.");
      expect(envelope).toMatchObject({ station: "review", status: "done", payload: { pass: true } });
      expect(envelope.evidence.files).toEqual(["server/app.ts", "src/pages/ItemsPage.tsx"]);
    },
    LONG,
  );

  it(
    "is blocked, and still writes acceptance.json, when every think-L model shares a coder family",
    async () => {
      const { fx, station } = await setup({ coderModel: ["a1@pa", "b1@pb", "c1@pc"] });
      const result = await station.run(fx.ctx);
      expect(result.ok).toBe(false);
      expect(fx.llm.requests).toHaveLength(0);
      expect(readAcceptance(fx)).toMatchObject({ agent: ACCEPTANCE_AGENT, model: "none", status: "blocked" });
    },
    LONG,
  );
});

describe("summarizeDiff", () => {
  it("lists files with added and removed counts and cuts long files", () => {
    const long = [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -0,0 +1,5 @@",
      ...Array.from({ length: 5 }, (_, i) => `+line ${String(i)}`),
    ].join("\n");
    const text = summarizeDiff(long, { maxLinesPerFile: 2 });
    expect(text).toContain("- a.ts (+5 -0)");
    expect(text).toContain("line 1");
    expect(text).not.toContain("line 2");
    expect(text).toContain("3 more added line(s) cut");
    expect(summarizeDiff("")).toBe("");
  });
});
