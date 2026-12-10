// M03.T03: the write-scope gate.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gateFixture, type GateFixture } from "../../test/support/gate-fixture.js";
import { scopeGate } from "./scope.js";

let fx: GateFixture;

beforeAll(async () => {
  fx = await gateFixture();
});

afterAll(async () => {
  await fx.cleanup();
});

const run = async (...args: Parameters<GateFixture["attempt"]>) =>
  scopeGate.run({ ...(await fx.attempt(...args)), previous: [] });

describe("M03.T03 scope", () => {
  it("fails a change outside allowedFiles and names the file", async () => {
    const result = await run({ "server/app.ts": "export const a = 1;\n", "src/main.tsx": "// edited\n" });
    expect(result.ok).toBe(false);
    expect(result.log).toContain("src/main.tsx");
    expect(result.evidence.files).toEqual(["src/main.tsx"]);
  });

  it("passes changes inside allowedFiles, including glob matches and new files", async () => {
    const result = await run(
      { "server/app.ts": "export const a = 1;\n", "server/routes/items.ts": "export {};\n" },
      { card: { allowedFiles: ["server/app.ts", "server/routes/*.ts"] } },
    );
    expect(result.ok).toBe(true);
  });

  it("checks deletions and both sides of a rename", async () => {
    expect((await run({ "index.html": null })).ok).toBe(false);
    const content = "export const moved = 1;\n";
    const result = await run(
      { "server/index.ts": null, "server/main.ts": content },
      { card: { allowedFiles: ["server/main.ts"] } },
    );
    expect(result.ok).toBe(false);
    expect(result.evidence.files).toContain("server/index.ts");
  });
});
