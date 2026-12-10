// M03.T10, M03.T11: trust the diff (no diff after done) and the one in-place envelope repair.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { cardFixture, reply, type CardFixture, type OpenCodeStep } from "../../test/support/card-fixture.js";
import { makeCard } from "../../test/support/gate-fixture.js";
import { lastReplyObject, openCodeModel, runCoderStep, type CoderStepInput } from "./coder-step.js";
import { createWorktree, removeWorktree, type Worktree } from "./git.js";
import { resetHooks, setHook } from "./hooks.js";

let fx: CardFixture;
const worktrees: Worktree[] = [];
let n = 0;

beforeAll(async () => {
  fx = await cardFixture();
});

afterAll(async () => {
  for (const wt of worktrees) await removeWorktree(wt);
  await fx.cleanup();
});

afterEach(() => {
  resetHooks();
});

async function attempt(steps: OpenCodeStep[], card = makeCard(), sessionTimeoutMs = 20_000) {
  const worktree = await createWorktree({
    target: fx.repo.dir,
    runId: fx.store.runId,
    cardId: `c${String(++n)}`,
    root: fx.worktreesRoot,
  });
  worktrees.push(worktree);
  const model = fx.registry.model("a1@pa");
  const input: CoderStepInput = { card, worktree, model, attempt: 1, notes: ["earlier note"] };
  const result = await runCoderStep(input, {
    router: fx.router,
    usage: fx.usage,
    sessionTimeoutMs,
    opencode: fx.script(steps),
  });
  return { result, worktree };
}

const edit = { "server/app.ts": "export const changed = 1;\n" };

describe("coder step", () => {
  it("returns the envelope and the real diff for a good session", async () => {
    const { result } = await attempt([{ edits: edit, reply: reply("done", "Changed app.ts.") }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.envelope).toMatchObject({
      agent: "coder",
      model: "a1@pa",
      station: "build",
      cardId: "C01",
      status: "done",
    });
    expect(result.diff.files.map((f) => f.path)).toEqual(["server/app.ts"]);
    expect(result.repaired).toBe(false);
    expect(result.tokens).toBe(1200);

    const prompt = fx.prompts()[0];
    expect(prompt?.model).toBe("pa/a1");
    expect(prompt?.prompt).toContain('"id": "C01"');
    expect(prompt?.prompt).toContain("earlier note");
  });

  it("M03.T10 fails a done envelope with an empty diff as no-diff-after-done", async () => {
    const { result } = await attempt([{ reply: reply("done", "All done, trust me.") }]);
    expect(result).toMatchObject({ ok: false, reason: "no-diff-after-done" });
  });

  it("M03.T11 repairs a malformed envelope once, in place, with no reset", async () => {
    fx.llm.script("f1", { content: reply("done", "Repaired envelope.") });
    const before = fx.llm.requestsFor("f1").length;
    const { result, worktree } = await attempt([
      { edits: edit, reply: "I finished! status: done, all good" },
    ]);
    expect(result.ok).toBe(true);
    expect(result.repaired).toBe(true);
    expect(fx.llm.requestsFor("f1").length - before).toBe(1);
    expect(readFileSync(path.join(worktree.dir, "server", "app.ts"), "utf8")).toBe(edit["server/app.ts"]);
  });

  it("M03.T11 counts a second envelope failure as a failed attempt", async () => {
    fx.llm.script("f1", { content: "still not json" });
    const { result, worktree } = await attempt([{ edits: edit, reply: '{"status": "finished"}' }]);
    expect(result).toMatchObject({ ok: false, reason: "envelope-invalid", repaired: true });
    expect(existsSync(path.join(worktree.dir, "server", "app.ts"))).toBe(true);
  });

  it("passes a failed or blocked report through as a failed attempt", async () => {
    const { result } = await attempt([{ edits: edit, reply: reply("blocked", "Need the DB schema.") }]);
    expect(result).toMatchObject({ ok: false, reason: "coder-blocked" });
  });

  it("fails on a non-zero exit and on a timeout", async () => {
    expect((await attempt([{ exit: 2 }])).result).toMatchObject({ ok: false, reason: "coder-exit" });
    expect((await attempt([{ hang: true }], makeCard(), 1500)).result).toMatchObject({
      ok: false,
      reason: "timeout",
    });
  });

  it("skips the session when the packer says the card doesn't fit", async () => {
    setHook("pack", () => Promise.resolve({ fits: false, reason: "card needs 40K tokens" }));
    const { result } = await attempt([{ edits: edit }]);
    expect(result).toMatchObject({ ok: false, reason: "no-fit", tokens: 0 });
    expect(fx.prompts()).toEqual([]);
  });

  it("logs the session to cost.jsonl as a build call", () => {
    const lines = readFileSync(path.join(fx.store.dir, "cost.jsonl"), "utf8").trim().split("\n");
    expect(lines.some((line) => line.includes('"station":"build"') && line.includes('"model":"pa/a1"'))).toBe(
      true,
    );
  });
});

describe("helpers", () => {
  it("lastReplyObject takes the last reply-shaped JSON object", () => {
    const text = 'x {"type":"step"} y {"status":"failed","why":"a"} z {"status":"done","why":"b {not}"} tail';
    expect(lastReplyObject(text)).toEqual({ status: "done", why: "b {not}" });
    expect(lastReplyObject("no json here")).toBeUndefined();
  });

  it("openCodeModel uses the provider's OpenCode id when set", async () => {
    const { loadModels } = await import("../router/models.js");
    const registry = loadModels();
    expect(openCodeModel(registry, registry.model("deepseek-v4.1-flash-free@opencode-zen"))).toBe(
      "opencode/deepseek-v4.1-flash-free",
    );
    expect(openCodeModel(fx.registry, fx.registry.model("b1@pb"))).toBe("pb/b1");
  });
});
