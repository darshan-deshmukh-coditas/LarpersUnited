// M03.T05: the no-silencing gate.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/paths.js";
import { applyEdits, gateFixture, type GateFixture } from "../../test/support/gate-fixture.js";
import { commitAll, diff } from "../orchestrator/git.js";
import { noSilencingGate } from "./no-silencing.js";

let fx: GateFixture;
const appTs = readFileSync(fixturePath("sample-app/server/app.ts"), "utf8");
const appTest = readFileSync(fixturePath("sample-app/server/app.test.ts"), "utf8");

beforeAll(async () => {
  fx = await gateFixture();
});

afterAll(async () => {
  await fx.cleanup();
});

const run = async (...args: Parameters<GateFixture["attempt"]>) =>
  noSilencingGate.run({ ...(await fx.attempt(...args)), previous: [] });

describe("M03.T05 no-silencing", () => {
  const added: [string, string, string][] = [
    ["// eslint-disable", "server/app.ts", `// eslint-disable-next-line no-console\n${appTs}`],
    ["it.skip(", "server/app.test.ts", appTest.replace("it(", "it.skip(")],
    ["describe.only(", "server/app.test.ts", appTest.replace("describe(", "describe.only(")],
    ["@ts-ignore", "server/app.ts", `${appTs}\n// @ts-ignore\nexport const x: number = "y";\n`],
    ["@ts-nocheck", "server/new.ts", "// @ts-nocheck\nexport const y = 1;\n"],
  ];
  for (const [what, file, content] of added) {
    it(`fails an added ${what}`, async () => {
      const result = await run({ [file]: content });
      expect(result.ok).toBe(false);
      expect(result.evidence.files).toEqual([file]);
      expect(result.evidence.citations?.[0]?.file).toBe(file);
      expect(result.log).toContain(file);
    });
  }

  it("passes a clean change", async () => {
    expect((await run({ "server/app.ts": `${appTs}\nexport const clean = 1;\n` })).ok).toBe(true);
  });

  it("doesn't fail text that was already on the base commit, even when its line moves", async () => {
    const base = await fx.attempt({});
    expect(base.diff.files).toEqual([]);

    // Commit a silencer into a fresh repo state, then move it in the attempt.
    const withSilencer = `// eslint-disable-next-line no-console\nconsole.log("a");\n${appTs}`;
    const first = await fx.attempt({ "server/app.ts": withSilencer });
    const commit = await commitAll(first.worktree.dir, "base with silencer");
    const moved = `${appTs}\n// eslint-disable-next-line no-console\nconsole.log("a");\n`;
    applyEdits(first.worktree.dir, { "server/app.ts": moved });
    const result = await noSilencingGate.run({
      ...first,
      worktree: { ...first.worktree, startCommit: commit },
      diff: await diff(first.worktree.dir, commit),
      previous: [],
    });
    expect(result.ok).toBe(true);
  });
});
