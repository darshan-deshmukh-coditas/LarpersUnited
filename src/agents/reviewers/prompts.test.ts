import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Card } from "../../core/schemas.js";
import type { RuleCard } from "../../rules/types.js";
import { startFakeLlm, type FakeLlm } from "../../../test/support/fake-llm.js";
import { makeRouter } from "../../../test/support/router-fixture.js";
import { patchFor, runReviewer, splitPatch } from "./runner.js";
import { standardsPrompt, standardsRules } from "./standards.js";
import { testsPrompt } from "./tests.js";

const rule = (id: string, layers: RuleCard["layers"], pack: RuleCard["pack"] = "backend"): RuleCard => ({
  id,
  rule: `rule text of ${id}`,
  where: "fixture",
  checker: "reviewer",
  checkerKind: "reviewer",
  layers,
  pack,
  file: "fixture.md",
});

const RULES: RuleCard[] = [
  rule("NO-SECRETS", ["any"], "coditas"),
  rule("BE-ROUTE-01", ["route"]),
  rule("BE-SERVICE-01", ["service"]),
  rule("BE-REPO-01", ["repo"]),
  rule("FE-PAGE-01", ["page"], "frontend"),
  { ...rule("BE-ROUTE-OLD", ["route"]), supersededBy: "BE-ROUTE-01" },
];

const card = (over: Partial<Card> = {}): Card => ({
  id: "C-1",
  title: "Get a user by id",
  kind: "build",
  criteria: ["AC-1", "AC-2"],
  layers: ["route", "service"],
  allowedFiles: ["src/routes/users.ts", "src/routes/users.test.ts"],
  targetSymbols: [],
  ruleIds: [],
  testCommand: "npm test",
  dependsOn: [],
  priority: 1,
  contextTier: "S",
  ...over,
});

const PATCH = [
  "diff --git a/src/routes/users.ts b/src/routes/users.ts",
  "--- a/src/routes/users.ts",
  "+++ b/src/routes/users.ts",
  "@@ -1,0 +1,2 @@",
  "+router.get('/users/:id', getUser);",
  "+const SOURCE_MARKER = 1;",
  "diff --git a/src/routes/users.test.ts b/src/routes/users.test.ts",
  "--- /dev/null",
  "+++ b/src/routes/users.test.ts",
  "@@ -0,0 +1,2 @@",
  "+it('returns the user', async () => {",
  "+  await request(app).get('/users/1'); });",
  "",
].join("\n");

const textOf = (content: unknown): string => {
  if (typeof content !== "string") throw new Error("expected a text message");
  return content;
};
const user = (messages: { content: unknown }[]): string => textOf(messages[1]?.content);

describe("M11.T08 standards reviewer inputs", () => {
  it("holds only the rule cards for the card's layers, plus `any`, never superseded ones", () => {
    expect(standardsRules({ card: card(), rules: RULES }).map((r) => r.id)).toEqual([
      "BE-ROUTE-01",
      "BE-SERVICE-01",
      "NO-SECRETS",
    ]);
    const text = user(standardsPrompt({ card: card(), diff: { patch: PATCH }, rules: RULES }).messages);
    expect(text).toContain("BE-ROUTE-01");
    expect(text).not.toMatch(/BE-REPO-01|FE-PAGE-01|BE-ROUTE-OLD/);
    expect(text).toContain("SOURCE_MARKER");
  });

  it("ignores layers M09 does not know", () => {
    expect(standardsRules({ card: card({ layers: ["made-up"] }), rules: RULES }).map((r) => r.id)).toEqual([
      "NO-SECRETS",
    ]);
  });

  it("keeps the system prompt identical across cards (prefix caching)", () => {
    const a = standardsPrompt({ card: card(), diff: { patch: PATCH }, rules: RULES }).messages[0];
    const b = standardsPrompt({
      card: card({ id: "C-2", layers: ["page"] }),
      diff: { patch: "" },
      rules: RULES,
    }).messages[0];
    expect(a).toEqual(b);
  });
});

describe("M11.T08 test reviewer inputs", () => {
  it("holds the test diff and the criteria, and none of the source diff", () => {
    const text = user(
      testsPrompt({
        card: card(),
        diff: { patch: PATCH },
        criteria: { "AC-1": "GET /users/:id returns 404" },
      }).messages,
    );
    expect(text).toContain("returns the user");
    expect(text).toContain("AC-1: GET /users/:id returns 404");
    expect(text).toContain("- AC-2");
    expect(text).not.toContain("SOURCE_MARKER");
  });

  it("asks for expect, behaviour and 401/403/400 coverage", () => {
    const system = textOf(testsPrompt({ card: card(), diff: { patch: PATCH } }).messages[0]?.content);
    for (const word of ["expect", "behaviour", "401", "403", "400"]) expect(system).toContain(word);
  });
});

describe("patch helpers", () => {
  it("splits a unified diff per file", () => {
    expect([...splitPatch(PATCH).keys()]).toEqual(["src/routes/users.ts", "src/routes/users.test.ts"]);
    expect(patchFor({ patch: PATCH }, (file) => file.endsWith(".ts") && !file.includes("test"))).toContain(
      "SOURCE_MARKER",
    );
  });
});

describe("runReviewer", () => {
  let llm: FakeLlm;
  beforeEach(async () => {
    llm = await startFakeLlm();
  });
  afterEach(async () => {
    await llm.stop();
  });

  it("calls a model outside the coder's family and stamps the reviewer on each finding", async () => {
    const { router } = makeRouter(llm);
    const answer = {
      findings: [{ severity: "blocker", file: "src/routes/users.test.ts", line: 2, message: "no expect" }],
    };
    llm.script("b1", { content: JSON.stringify(answer) });
    const run = await runReviewer({
      router,
      reviewer: "tests",
      card: card(),
      coderModel: "a1@pa",
      prompt: testsPrompt({ card: card(), diff: { patch: PATCH } }),
    });
    expect(llm.requestsFor("a1")).toHaveLength(0);
    expect(run.model).toBe("b1@pb");
    expect(run.findings).toEqual([{ reviewer: "tests", ...answer.findings[0] }]);
  });
});
