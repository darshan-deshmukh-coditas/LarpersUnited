/**
 * M11.T09: the seeded diff (hard-coded secret, `:id` route without an ownership check, a test with
 * no `expect`) through the security and test reviewers, on recorded fake-LLM answers, then the
 * evidence filter.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadRules } from "../../rules/load.js";
import type { NewEvent } from "../../status/events.js";
import { startFakeLlm, type FakeLlm } from "../../../test/support/fake-llm.js";
import { makeRouter } from "../../../test/support/router-fixture.js";
import { seededCard, seededDiff, seededText } from "../../../test/support/review-fixture.js";
import { filterFindings } from "./evidence.js";
import { runReviewer } from "./runner.js";
import { securityPrompt } from "./security.js";
import { testsPrompt } from "./tests.js";
import { verdictOf } from "./types.js";

let llm: FakeLlm;
beforeEach(async () => {
  llm = await startFakeLlm();
});
afterEach(async () => {
  await llm.stop();
});

describe("M11.T09 seeded diff", () => {
  it("security finds two blockers and tests one, each with file and line", async () => {
    const { router } = makeRouter(llm);
    const card = seededCard();
    const diff = seededDiff();
    // The coder is a1 (fam1); review-M's next model is b1, which replays the recorded answers.
    llm.script("b1", { content: seededText("security.json") }, { content: seededText("tests.json") });
    const events: NewEvent[] = [];
    const sink = { append: (event: NewEvent) => events.push(event) };

    const security = await runReviewer({
      router,
      reviewer: "security",
      card,
      coderModel: "a1@pa",
      prompt: securityPrompt({
        card,
        diff,
        scanners: { gitleaks: seededText("gitleaks.log") },
        rules: loadRules(),
      }),
    });
    const tests = await runReviewer({
      router,
      reviewer: "tests",
      card,
      coderModel: "a1@pa",
      prompt: testsPrompt({ card, diff }),
    });

    const sec = verdictOf(
      filterFindings(security.findings, { diff }, { events: sink, cardId: card.id }).kept,
    );
    const tst = verdictOf(filterFindings(tests.findings, { diff }, { events: sink, cardId: card.id }).kept);

    expect(sec.approved).toBe(false);
    expect(sec.findings.map((f) => [f.severity, f.file, f.line, f.ruleId])).toEqual([
      ["blocker", "src/routes/users.ts", 5, "NO-SECRETS-01"],
      ["blocker", "src/routes/users.ts", 9, "CS-BOLA-01"],
    ]);
    expect(tst.approved).toBe(false);
    expect(tst.findings.map((f) => [f.severity, f.file, f.line])).toEqual([
      ["blocker", "src/routes/users.test.ts", 6],
    ]);

    // One made-up finding per reviewer was dropped and logged.
    expect(events.map((e) => (e.data as { reason: string }).reason)).toEqual([
      "file-not-in-diff",
      "no-file-line",
    ]);
    // Neither reviewer ran on the coder's model.
    expect(llm.requestsFor("a1")).toHaveLength(0);
    expect([security.model, tests.model]).toEqual(["b1@pb", "b1@pb"]);
  });
});
