import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkBundleSecret, registerBundleSecretCheck } from "../../src/harness/bundle-secret.js";
import { registeredChecks, resetRegistry } from "../../src/harness/registry.js";

const SECRET = "very-secret-value-123";
let dir: string;

function build(files: Record<string, string>): string {
  dir = mkdtempSync(path.join(tmpdir(), "m05-bundle-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

afterEach(() => {
  resetRegistry();
  rmSync(dir, { recursive: true, force: true });
});

describe("M05.T15 AUTH-03 bundle check", () => {
  it("passes when the build holds neither the secret nor the literal", () => {
    const result = checkBundleSecret({
      dir: build({ "index.html": "<html></html>", "assets/app.js": "console.log('hi')" }),
      secret: SECRET,
    });
    expect(result).toMatchObject({ ok: true, scanned: 2, findings: [] });
  });

  it("fails when the built frontend contains the client secret value, without repeating it", () => {
    const result = checkBundleSecret({
      dir: build({ "assets/app.js": `fetch('/x',{k:"${SECRET}"})` }),
      secret: SECRET,
    });
    expect(result.ok).toBe(false);
    expect(result.findings[0]).toMatchObject({ rule: "AUTH-03" });
    expect(result.findings[0]?.message).toContain("assets/app.js");
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("fails on the literal client_secret even when no secret value is known", () => {
    const result = checkBundleSecret({ dir: build({ "a.js": "const body = { client_secret: x }" }) });
    expect(result.ok).toBe(false);
  });

  it("fails when the build folder is missing", () => {
    build({});
    expect(checkBundleSecret({ dir: path.join(dir, "nope"), secret: SECRET }).ok).toBe(false);
  });

  it("is registered as a harness check, and not when potato is off", () => {
    build({ "a.js": "x" });
    registerBundleSecretCheck("off", { dir });
    expect(registeredChecks()).toEqual([]);
    registerBundleSecretCheck("full", { dir });
    expect(registeredChecks().map((c) => c.name)).toEqual(["auth-bundle"]);
  });
});
