// M03.T07: the gitleaks gate. Skips when the gitleaks binary isn't installed.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gateFixture, type GateFixture } from "../../test/support/gate-fixture.js";
import { createGitleaksGate, gitleaksAvailable, gitleaksGate } from "./gitleaks.js";

const available = await gitleaksAvailable();
let fx: GateFixture;

beforeAll(async () => {
  fx = await gateFixture();
});

afterAll(async () => {
  await fx.cleanup();
});

const run = async (edits: Record<string, string | null>) =>
  gitleaksGate.run({ ...(await fx.attempt(edits)), previous: [] });

describe.skipIf(!available)("M03.T07 gitleaks", () => {
  it("fails a diff that adds a fake AWS key, citing file and line", async () => {
    const result = await run({
      "server/config.ts": [
        "export const region = 'eu-west-1';",
        "export const accessKeyId = 'AKIAZ7XQ4RJ2LMN5PQ3W';",
        "export const secretAccessKey = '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';",
      ].join("\n"),
    });
    expect(result.ok).toBe(false);
    expect(result.log).toMatch(/aws/i);
    expect(result.evidence.files).toEqual(["server/config.ts"]);
    expect(result.evidence.citations?.some((c) => c.file === "server/config.ts" && c.line === 2)).toBe(true);
    expect(result.log).not.toContain("q8Vx2LmT9pRk4sWz7YbN3cJh6Fd1Ga5Eu0Io8Kl7");
  });

  it("passes a clean diff", async () => {
    const result = await run({ "server/config.ts": "export const region = 'eu-west-1';\n" });
    expect(result.ok).toBe(true);
  });
});

describe("gitleaks gate without the binary", () => {
  it("fails closed when the binary is missing", async () => {
    const gate = createGitleaksGate({ bin: "gitleaks-does-not-exist" });
    const result = await gate.run({
      ...(await fx.attempt({ "server/x.ts": "export const x = 1;\n" })),
      previous: [],
    });
    expect(result.ok).toBe(false);
    expect(result.log).toMatch(/not found/);
  });
});
