// M03.T16 to T18, T20, T21: the build loop against the real sample app, with the fake OpenCode shim.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { cardFixture, reply, type CardFixture } from "../../test/support/card-fixture.js";
import { makeCard } from "../../test/support/gate-fixture.js";
import { fixturePath, REPO_ROOT } from "../../test/support/paths.js";
import type { Card } from "../core/schemas.js";
import { emptyBaseline, type Baseline } from "../gates/baseline-schema.js";
import type { Gate, GateRun } from "../gates/gate.js";
import { gitleaksAvailable } from "../gates/gitleaks.js";
import { BUILTIN_GATES } from "../gates/index.js";
import { land, LandRefused, runCard, type CardLoopContext } from "./card-loop.js";
import { exec } from "../gates/exec.js";
import { createWorktree, ensureRunBranch, git, headOf, removeWorktree, runBranch } from "./git.js";
import { resetHooks, setHook } from "./hooks.js";

const T = 300_000;
const limits = { maxTokens: 1_000_000, maxMinutes: 60, maxAttempts: 5 };
const appTs = readFileSync(fixturePath("sample-app/server/app.ts"), "utf8");
const appTestTs = readFileSync(fixturePath("sample-app/server/app.test.ts"), "utf8");
let fx: CardFixture;
let gateList: Gate[];

beforeAll(async () => {
  fx = await cardFixture("sample-app", { deps: "link" });
  // The gitleaks gate fails closed without the binary; leave it out where it is not installed.
  const hasGitleaks = await gitleaksAvailable();
  gateList = BUILTIN_GATES.filter((gate) => hasGitleaks || gate.name !== "gitleaks");
}, T);

afterAll(async () => {
  await fx.cleanup();
});

afterEach(() => {
  resetHooks();
});

const baseline = (f: CardFixture = fx): Baseline => ({
  ...emptyBaseline(f.repo.sha),
  commands: { typecheck: "npm run typecheck", lint: "npm run lint", test: "npm test" },
});

function context(script: ReturnType<CardFixture["script"]>, f: CardFixture = fx): CardLoopContext {
  return {
    store: f.store,
    events: f.events,
    usage: f.usage,
    router: f.router,
    baseline: baseline(f),
    worktreesRoot: f.worktreesRoot,
    opencode: script,
    sessionTimeoutMs: 60_000,
    gates: gateList,
    limits,
  };
}

const card = (id: string, overrides: Partial<Card> = {}): Card =>
  makeCard({
    id,
    allowedFiles: ["server/app.ts", "server/health.test.ts"],
    testCommand: "npx vitest run server",
    ...overrides,
  });

const branch = () => `refs/heads/${runBranch(fx.store.runId)}`;
const head = () => headOf(fx.repo.dir, branch());

const goodEdits = {
  "server/app.ts": `${appTs}\nexport const HEALTH = "ok";\n`,
  "server/health.test.ts": [
    'import { expect, it } from "vitest";',
    'import { HEALTH } from "./app.js";',
    "",
    'it("exports HEALTH", () => {',
    '  expect(HEALTH).toBe("ok");',
    "});",
    "",
  ].join("\n"),
};

const brokenEdits = {
  "server/app.ts": `${appTs}\nexport const BROKEN: number = "not a number";\n`,
  "server/health.test.ts": goodEdits["server/health.test.ts"]
    .replace("HEALTH", "BROKEN")
    .replace('"ok"', '"not a number"'),
};

describe("runCard", () => {
  it(
    "M03.T22 lets a card that lists only a source file change that file's test, which the tests-required gate asks for",
    async () => {
      // A fix card made from a failing test lists just `server/app.ts`. Before, the scope gate rejected the test
      // file and tests-required rejected its absence, so no attempt could pass.
      const edits = {
        "server/app.ts": `${appTs}\nexport const HEALTH = "ok";\n`,
        "server/app.test.ts": `${appTestTs}\nit("still returns 200", async () => {\n  expect((await request(createApp()).get("/api/items")).status).toBe(200);\n});\n`,
      };
      // Its own fixture: a landed commit on the shared run branch would break the commit counts of the other tests.
      const own = await cardFixture("sample-app", { deps: "link" });
      try {
        const done = reply("done", "Added a constant and a test.", Object.keys(edits));
        const script = own.script([{ edits, reply: done }]);
        const outcome = await runCard(context(script, own), card("C22", { allowedFiles: ["server/app.ts"] }));
        expect(outcome).toMatchObject({ status: "committed", attempts: 1 });
      } finally {
        await own.cleanup();
      }
    },
    T,
  );

  it(
    "M03.T16 lands a good card as one commit on the run branch and marks it committed",
    async () => {
      const done = reply("done", "Added HEALTH and a test.", Object.keys(goodEdits));
      const script = fx.script([{ edits: goodEdits, reply: done }]);
      const outcome = await runCard(context(script), card("C16"));

      expect(outcome).toMatchObject({ status: "committed", attempts: 1 });
      const commit = outcome.status === "committed" ? outcome.commit : "";
      expect(await head()).toBe(commit);
      expect((await git(fx.repo.dir, ["rev-list", "--count", `${fx.repo.sha}..${commit}`])).trim()).toBe("1");
      expect(await git(fx.repo.dir, ["show", `${commit}:server/app.ts`])).toContain('HEALTH = "ok"');
      expect(fx.store.loadState().cards.C16).toMatchObject({ status: "committed", attempts: 1 });

      const pass = fx.events.tail(500).find((e) => e.type === "card.gate.pass" && gateOf(e) === "run-checks");
      expect(pass?.data).toMatchObject({ passing: 2, total: 2 });

      // Run-wide: every gate that let the card land is recorded, with the test count, for the merge gate.
      const recorded = fx.store.loadState().gates;
      for (const gate of gateList) expect(recorded[gate.name], gate.name).toMatchObject({ ok: true });
      expect(recorded["run-checks"]).toMatchObject({ ok: true, tests: 2 });
    },
    T,
  );

  it(
    "M03.T17 climbs every rung for a card that always leaves a type error, parks it, and leaves the run branch alone",
    async () => {
      const before = await head();
      const bad = reply("done", "Added BROKEN.", Object.keys(brokenEdits));
      const script = fx.script([{ edits: brokenEdits, reply: bad }]);
      const outcome = await runCard(context(script), card("C17"));

      expect(outcome).toMatchObject({ status: "parked", attempts: 3 });
      expect(await head()).toBe(before);
      expect(fx.store.loadState().cards.C17).toMatchObject({ status: "parked", attempts: 3 });
      expect(fx.store.loadState().cards.C17?.parkedReason).toContain("replan");

      // rung 1, rung 2 (same model + notes), rung 3 (another family + notes)
      const prompts = fx.prompts();
      expect(prompts.map((p) => p.model)).toEqual(["pa/a1", "pa/a1", "pb/b1"]);
      expect(prompts[0]?.prompt).not.toContain("Earlier attempts failed");
      expect(prompts[1]?.prompt).toContain("Earlier attempts failed");
      expect(prompts[1]?.prompt).toContain("typecheck");
      expect(prompts[2]?.prompt).toContain("Note 2");

      const notes = readdirSync(path.join(fx.store.dir, "cards", "C17", "notes")).sort();
      expect(notes).toEqual(["1.md", "2.md", "3.md"]);
      const note = readFileSync(path.join(fx.store.dir, "cards", "C17", "notes", "1.md"), "utf8");
      expect(note.trim().split("\n").length).toBeLessThanOrEqual(5);
      expect(note).toContain("run-checks");
    },
    T,
  );

  it(
    "M03.T18 counts a review with changes requested as a failed attempt, with the findings as the note",
    async () => {
      let calls = 0;
      setHook("review", () => {
        calls += 1;
        return Promise.resolve(
          calls === 1
            ? { approved: false as const, findings: ["Rename HEALTH to HEALTH_STATUS", "Missing JSDoc"] }
            : { approved: true as const },
        );
      });
      // C16 already landed health.test.ts, so this card adds its own test file.
      const edits = {
        "server/app.ts": `${appTs}\nexport const HEALTH = "ok"; // v2\n`,
        "server/review.test.ts": goodEdits["server/health.test.ts"],
      };
      const script = fx.script([{ edits, reply: reply("done", "Done.", Object.keys(edits)) }]);
      const outcome = await runCard(
        context(script),
        card("C18", { allowedFiles: ["server/app.ts", "server/review.test.ts"] }),
      );

      expect(outcome).toMatchObject({ status: "committed", attempts: 2 });
      const note = readFileSync(path.join(fx.store.dir, "cards", "C18", "notes", "1.md"), "utf8");
      expect(note).toContain("review");
      expect(note).toContain("Rename HEALTH to HEALTH_STATUS");
      expect(fx.prompts()[1]?.prompt).toContain("Rename HEALTH to HEALTH_STATUS");
    },
    T,
  );

  it("M03.T21 emits a card.* event with cardId and the model for every step", () => {
    const events = fx.events.tail(2000).filter((e) => e.type.startsWith("card."));
    const types = new Set(events.map((e) => e.type));
    for (const type of [
      "start",
      "attempt",
      "gate.fail",
      "gate.pass",
      "note",
      "rung",
      "committed",
      "parked",
    ]) {
      expect(types, `card.${type}`).toContain(`card.${type}`);
    }
    for (const event of events) {
      expect(event.cardId, event.type).toBeTruthy();
      expect(event.data as { model: string }, event.type).toMatchObject({
        model: expect.any(String) as unknown,
      });
    }
    expect(events.find((e) => e.type === "card.committed")?.data).toMatchObject({ model: "a1@pa" });
  });
});

const gateOf = (event: { data: unknown }) => (event.data as { gate?: string }).gate;

describe("land", () => {
  const ok = (gate: string) => ({ gate, ok: true, log: "", evidence: { files: [] }, ms: 1 });
  const worktree = { target: "/nowhere", dir: "/nowhere/wt", startCommit: "abc" };
  const input = (gates: GateRun, approved = true) => ({
    store: fx.store,
    card: card("C20"),
    worktree,
    gates,
    review: approved ? { approved: true as const } : { approved: false as const, findings: ["no"] },
    baseline: baseline(),
    gateList: gateList,
  });

  it("M03.T20 throws unless every gate result is ok and the review approved", async () => {
    const red = { ...ok("run-checks"), ok: false };
    await expect(land(input({ ok: false, results: [ok("scope"), red], failed: red }))).rejects.toThrow(
      LandRefused,
    );
    // a lying `ok: true` on the run does not hide a red result
    await expect(land(input({ ok: true, results: [ok("scope"), red] }))).rejects.toThrow(LandRefused);
    await expect(land(input({ ok: true, results: [] }))).rejects.toThrow(LandRefused);
    await expect(land(input({ ok: true, results: [ok("scope")] }, false))).rejects.toThrow(LandRefused);
  });

  it("M03.T20 is the only call site that commits to the run branch", () => {
    const sources: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) sources.push(full);
      }
    };
    walk(path.join(REPO_ROOT, "src"));
    const callers = (needle: RegExp) =>
      sources.filter((file) => needle.test(readFileSync(file, "utf8"))).map((file) => path.basename(file));
    // git.ts defines them; card-loop.ts calls each once, inside land()
    expect(callers(/\bcommitAll\(/).sort()).toEqual(["card-loop.ts", "git.ts"]);
    expect(callers(/\badvanceBranch\(/).sort()).toEqual(["card-loop.ts", "git.ts"]);
    // src/github moves the local base branch (main) after a push or a fetch, never the run branch.
    expect(callers(/update-ref/).sort()).toEqual(["git.ts", "main.ts", "repo.ts"]);
    const loop = readFileSync(path.join(REPO_ROOT, "src", "orchestrator", "card-loop.ts"), "utf8");
    expect(loop.match(/\bcommitAll\(/g)).toHaveLength(1);
    expect(loop.match(/\badvanceBranch\(/g)).toHaveLength(1);
    const inLand = /export async function land[\s\S]*?\n}\n/.exec(loop)?.[0] ?? "";
    expect(inLand).toContain("commitAll(");
    expect(inLand).toContain("advanceBranch(");
  });
});

describe("M03.T19 one-at-a-time landing with re-gating", () => {
  let fx2: CardFixture;

  beforeAll(async () => {
    fx2 = await cardFixture("sample-app", { deps: "link" });
    await ensureRunBranch(fx2.repo.dir, fx2.store.runId);
  }, T);

  afterAll(async () => {
    await fx2.cleanup();
  });

  const file = (name: string, content: string) => ({
    [`server/${name}.ts`]: `export const ${name.toUpperCase()} = ${content};\n`,
    [`server/${name}.test.ts`]: [
      'import { expect, it } from "vitest";',
      `import { ${name.toUpperCase()} } from "./${name}.js";`,
      "",
      `it("exports ${name.toUpperCase()}", () => {`,
      `  expect(${name.toUpperCase()}).toBe(${content});`,
      "});",
      "",
    ].join("\n"),
  });
  const cardFor = (id: string, files: string[]) =>
    makeCard({ id, allowedFiles: files, testCommand: "npx vitest run server" });

  /** Typecheck, lint and tests on a commit of the run branch, in a throwaway worktree. */
  async function runBranchIsGreen(commit: string, name: string): Promise<boolean> {
    const wt = await createWorktree({
      target: fx2.repo.dir,
      runId: fx2.store.runId,
      cardId: name,
      root: fx2.worktreesRoot,
      from: commit,
    });
    try {
      for (const command of ["npm run typecheck", "npm run lint", "npm test"]) {
        const result = await exec(command, wt.dir, 240_000);
        if (result.code !== 0) throw new Error(`${command} failed on ${commit}:\n${result.output}`);
      }
      return true;
    } finally {
      await removeWorktree(wt);
    }
  }

  it(
    "rebases the second card on the first, re-gates it, and keeps the run branch green after each merge",
    async () => {
      const start = await headOf(fx2.repo.dir, `refs/heads/${runBranch(fx2.store.runId)}`);
      const a = file("alpha", "1");
      const b = file("beta", "2");
      const scriptA = fx2.script([{ edits: a, reply: reply("done", "Added alpha.", Object.keys(a)) }]);
      const ctxA = context(scriptA, fx2);
      const scriptB = fx2.script([{ edits: b, reply: reply("done", "Added beta.", Object.keys(b)) }]);
      const ctxB = context(scriptB, fx2);

      // Both worktrees start from `start`; whichever lands second must be rebased.
      const [one, two] = await Promise.all([
        runCard(ctxA, cardFor("C19A", Object.keys(a))),
        runCard(ctxB, cardFor("C19B", Object.keys(b))),
      ]);
      expect([one.status, two.status]).toEqual(["committed", "committed"]);
      if (one.status !== "committed" || two.status !== "committed") return;

      const [first, second] = (
        await git(fx2.repo.dir, ["rev-list", "--reverse", `${start}..${runBranch(fx2.store.runId)}`])
      )
        .trim()
        .split("\n");
      expect(
        await git(fx2.repo.dir, ["rev-list", "--count", `${start}..${runBranch(fx2.store.runId)}`]),
      ).toBe("2\n");
      expect(await git(fx2.repo.dir, ["rev-parse", `${second ?? ""}^`])).toBe(`${first ?? ""}\n`);
      expect([one.commit, two.commit]).toContain(second);

      const regates = fx2.events
        .tail(2000)
        .filter((e) => e.type === "card.gate.pass" && (e.data as { regate?: boolean }).regate === true);
      expect(new Set(regates.map((e) => e.cardId)).size).toBe(1);
      expect(regates.map((e) => (e.data as { gate: string }).gate)).toContain("run-checks");

      expect(await runBranchIsGreen(first ?? "", "verify-1")).toBe(true);
      expect(await runBranchIsGreen(second ?? "", "verify-2")).toBe(true);
      // both cards' work is in the final tree
      const tree = await git(fx2.repo.dir, ["ls-tree", "-r", "--name-only", second ?? ""]);
      for (const name of ["alpha", "beta"]) expect(tree).toContain(`server/${name}.ts`);
    },
    T * 2,
  );

  it(
    "counts a rebase conflict as a failed attempt, then retries from the new run branch head",
    async () => {
      const append = (names: string[]) => ({
        "server/app.ts": `${appTs}\n${names.map((n) => `export const ${n} = 1;`).join("\n")}\n`,
      });
      const both = { ...append(["P", "Q"]), ...file("p", "1"), ...file("q", "2") };
      const mine = (name: "P" | "Q") => ({
        ...append([name]),
        ...(name === "P" ? file("p", "1") : file("q", "2")),
      });
      const run = (name: "P" | "Q") => {
        const script = fx2.script([
          { edits: mine(name), reply: reply("done", `Added ${name}.`, Object.keys(mine(name))) },
          { edits: both, reply: reply("done", `Added ${name} again.`, Object.keys(both)) },
        ]);
        const files = [
          "server/app.ts",
          `server/${name.toLowerCase()}.ts`,
          `server/${name.toLowerCase()}.test.ts`,
        ];
        return runCard(context(script, fx2), cardFor(`C19${name}`, files));
      };
      const before = await headOf(fx2.repo.dir, `refs/heads/${runBranch(fx2.store.runId)}`);
      const [p, q] = await Promise.all([run("P"), run("Q")]);

      expect([p.status, q.status]).toEqual(["committed", "committed"]);
      const attempts = [p, q].map((o) => o.attempts).sort();
      expect(attempts).toEqual([1, 2]);
      const loser = p.attempts === 2 ? "C19P" : "C19Q";
      const note = readFileSync(path.join(fx2.store.dir, "cards", loser, "notes", "1.md"), "utf8");
      expect(note).toContain("rebase");
      expect(
        await git(fx2.repo.dir, ["rev-list", "--count", `${before}..${runBranch(fx2.store.runId)}`]),
      ).toBe("2\n");
    },
    T * 2,
  );
});
