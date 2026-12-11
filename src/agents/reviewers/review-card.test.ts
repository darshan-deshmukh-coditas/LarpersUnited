import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EnvelopeSchema } from "../../core/schemas.js";
import { RunStore } from "../../core/run-store.js";
import { hooks, resetHooks } from "../../orchestrator/hooks.js";
import { loadRules } from "../../rules/load.js";
import { startFakeLlm, type FakeLlm, type FakeReply } from "../../../test/support/fake-llm.js";
import { makeRouter } from "../../../test/support/router-fixture.js";
import { seededCard, seededDiff, seededText } from "../../../test/support/review-fixture.js";
import { installReviewer, reviewCard, toReviewResult, type ReviewDeps } from "./review-card.js";
import type { Finding } from "./types.js";

const RULES = loadRules();
const NONE = JSON.stringify({ findings: [] });

/** Answer each reviewer by the role named in its system prompt. */
function answerBy(llm: FakeLlm, answers: Partial<Record<string, string>>): void {
  llm.responder = (_model, body): FakeReply | undefined => {
    const messages = body["messages"] as { content?: unknown }[] | undefined;
    const system = messages?.[0]?.content;
    const role = typeof system === "string" ? /You are the (\w+) reviewer/.exec(system)?.[1] : undefined;
    if (role === undefined) return undefined;
    // The test reviewer's prompt says "test reviewer"; its name is "tests".
    return { content: answers[role === "test" ? "tests" : role] ?? NONE };
  };
}

let llm: FakeLlm;
let target: string;
beforeEach(async () => {
  llm = await startFakeLlm();
  target = mkdtempSync(path.join(os.tmpdir(), "factory-review-"));
});
afterEach(async () => {
  resetHooks();
  await llm.stop();
  rmSync(target, { recursive: true, force: true });
});

const deps = (over: Partial<ReviewDeps> = {}): ReviewDeps => ({
  router: makeRouter(llm).router,
  rules: RULES,
  ...over,
});

const finding = (severity: Finding["severity"]): Finding => ({
  reviewer: "standards",
  severity,
  file: "src/routes/users.ts",
  line: 5,
  message: `a ${severity} finding`,
});

describe("M11.T04 approved", () => {
  it("is false only when a blocker or major survives; minors alone approve", async () => {
    answerBy(llm, { security: seededText("security.json"), tests: seededText("tests.json") });
    const blocked = await reviewCard(seededCard(), seededDiff(), "a1@pa", deps());
    expect(blocked.approved).toBe(false);

    const minorOnly = JSON.stringify({
      findings: [
        { severity: "minor", file: "src/routes/users.ts", line: 7, message: "name the router usersRouter" },
      ],
    });
    answerBy(llm, { standards: minorOnly });
    const minors = await reviewCard(seededCard(), seededDiff(), "a1@pa", deps());
    expect(minors.approved).toBe(true);
    expect(minors.findings).toHaveLength(1);

    // A blocker without evidence is dropped and never blocks.
    const unbacked = JSON.stringify({ findings: [{ severity: "blocker", message: "something is wrong" }] });
    answerBy(llm, { standards: unbacked });
    expect((await reviewCard(seededCard(), seededDiff(), "a1@pa", deps())).approved).toBe(true);
  });

  it("toReviewResult turns blockers and majors into the failure note, minors into a note", () => {
    const rejected = toReviewResult({ approved: false, findings: [finding("blocker"), finding("minor")] });
    expect(rejected).toEqual({
      approved: false,
      findings: ["blocker src/routes/users.ts:5 a blocker finding (standards reviewer)"],
    });
    expect(toReviewResult({ approved: true, findings: [finding("minor")] })).toMatchObject({
      approved: true,
      note: expect.stringContaining("a minor finding") as unknown,
    });
  });
});

describe("M11.T05 family rule through reviewCard", () => {
  it("runs every selected reviewer in parallel, none on the coder's family", async () => {
    answerBy(llm, {});
    const review = await reviewCard(seededCard(), seededDiff(), "b1@pb", deps());
    expect(review.reviewers.map((r) => r.reviewer).sort()).toEqual(["security", "standards", "tests"]);
    expect(llm.requestsFor("b1")).toHaveLength(0);
    expect(new Set(review.reviewers.map((r) => r.model))).toEqual(new Set(["a1@pa"]));
  });
});

describe("M11.T10 hooks.review", () => {
  it("is registered by installReviewer; a blocker rejects with file:line findings as the note", async () => {
    answerBy(llm, { security: seededText("security.json"), tests: seededText("tests.json") });
    const store = RunStore.create(target);
    installReviewer(deps({ store, gates: () => ({ scanners: { gitleaks: seededText("gitleaks.log") } }) }));

    const result = await hooks.review(seededCard(), seededDiff(), {
      worktree: { target, dir: target, startCommit: "HEAD" },
      model: makeRouter(llm).registry.model("a1@pa"),
      attempt: 1,
    });

    expect(result.approved).toBe(false);
    if (result.approved) return;
    expect(result.findings).toEqual([
      // In reviewer order: standards, tests, security.
      expect.stringContaining("src/routes/users.test.ts:6"),
      expect.stringContaining("src/routes/users.ts:5 [NO-SECRETS-01]"),
      expect.stringContaining("src/routes/users.ts:9 [CS-BOLA-01]"),
    ]);

    // One envelope per reviewer that ran, under <run>/review/.
    for (const reviewer of ["standards", "security", "tests"]) {
      const file = path.join(store.dir, "review", `C-USERS-1.${reviewer}.json`);
      const envelope = EnvelopeSchema.parse(JSON.parse(readFileSync(file, "utf8")));
      expect(envelope).toMatchObject({
        agent: `reviewer-${reviewer}`,
        station: "review",
        cardId: "C-USERS-1",
      });
    }
    const security = EnvelopeSchema.parse(
      JSON.parse(readFileSync(path.join(store.dir, "review", "C-USERS-1.security.json"), "utf8")),
    );
    expect(security.status).toBe("failed");
    expect(security.evidence.citations).toEqual([
      { file: "src/routes/users.ts", line: 5 },
      { file: "src/routes/users.ts", line: 9 },
    ]);
  });
});
