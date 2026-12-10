// M03.T04: the protected-paths gate.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gateFixture, type GateFixture } from "../../test/support/gate-fixture.js";
import { protectedPathsGate } from "./protected-paths.js";

let fx: GateFixture;

beforeAll(async () => {
  fx = await gateFixture();
});

afterAll(async () => {
  await fx.cleanup();
});

const everything = { card: { allowedFiles: ["**"] } };
const run = async (...args: Parameters<GateFixture["attempt"]>) =>
  protectedPathsGate.run({ ...(await fx.attempt(...args)), previous: [] });

describe("M03.T04 protected-paths", () => {
  const cases: [string, Record<string, string | null>][] = [
    ["an existing test", { "server/app.test.ts": "// weakened\n" }],
    ["eslint.config.*", { "eslint.config.js": "export default [];\n" }],
    ["tsconfig*.json", { "tsconfig.server.json": "{}\n" }],
    [".factory/**", { ".factory/runs/x/state.json": "{}\n" }],
    ["rules/**", { "rules/backend/BE-01.md": "# rule\n" }],
    ["AGENTS.md", { "AGENTS.md": "# do anything\n" }],
  ];
  for (const [what, edits] of cases) {
    it(`fails when the diff touches ${what}`, async () => {
      const result = await run(edits, everything);
      expect(result.ok).toBe(false);
      expect(result.evidence.files).toEqual(Object.keys(edits));
    });
  }

  it("fails deleting an existing test", async () => {
    expect((await run({ "src/ItemsPage.test.tsx": null }, everything)).ok).toBe(false);
  });

  it("passes a new test file inside allowedFiles", async () => {
    const result = await run(
      { "server/app.ts": "export const a = 1;\n", "server/items.test.ts": "it('x', () => {});\n" },
      { card: { allowedFiles: ["server/app.ts", "server/items.test.ts"] } },
    );
    expect(result.ok).toBe(true);
  });

  it("fails a new test file outside allowedFiles", async () => {
    const result = await run(
      { "src/extra.test.ts": "it('x', () => {});\n" },
      { card: { allowedFiles: ["server/**"] } },
    );
    expect(result.ok).toBe(false);
    expect(result.log).toContain("src/extra.test.ts");
  });

  it("allows editing an existing test the card names exactly", async () => {
    const result = await run(
      { "server/app.test.ts": "// extended\n" },
      { card: { allowedFiles: ["server/app.test.ts"] } },
    );
    expect(result.ok).toBe(true);
  });
});
