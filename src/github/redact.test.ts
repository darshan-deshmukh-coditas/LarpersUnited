import { afterEach, describe, expect, it } from "vitest";
import { redact } from "./redact.js";

// fake tokens, built at run time so no scanner mistakes them for real ones
const classic = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
const oauth = "gho_" + "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2";
const server = "ghs_" + "abcdefghijklmnopqrstuvwxyz0123456789";
const fine = "github_pat_" + "11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyzABCDEFGHIJ";

describe("redact", () => {
  const saved = process.env.GH_TOKEN;
  afterEach(() => {
    if (saved === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = saved;
  });

  it("removes classic, oauth, server and fine-grained tokens", () => {
    for (const token of [classic, oauth, server, fine]) {
      const out = redact(`fatal: bad token ${token} used`);
      expect(out).not.toContain(token);
      expect(out).toBe("fatal: bad token *** used");
    }
  });

  it("removes x-access-token credentials in URLs and loose text", () => {
    const url = `https://x-access-token:${classic}@github.com/acme/widgets.git`;
    const out = redact(`fatal: unable to access '${url}': 403`);
    expect(out).toBe("fatal: unable to access 'https://***@github.com/acme/widgets.git': 403");
    expect(redact(`x-access-token:secretvalue123@github.com`)).toBe("x-access-token:***@github.com");
  });

  it("removes user:pass from any URL", () => {
    expect(redact("clone https://alice:hunter2@github.com/o/r.git")).toBe(
      "clone https://***@github.com/o/r.git",
    );
    expect(redact("http://bob:p%40ss@example.com/x")).toBe("http://***@example.com/x");
    expect(redact("ssh://git:pw@host/repo")).toBe("ssh://***@host/repo");
  });

  it("removes a bare token used as the URL user", () => {
    expect(redact(`https://${classic}@github.com/o/r`)).toBe("https://***@github.com/o/r");
    expect(redact(`https://abcdefghijklmnopqrstuvwxyz0123456789@github.com/o/r`)).toBe(
      "https://***@github.com/o/r",
    );
  });

  it("removes authorization headers", () => {
    expect(redact("Authorization: Bearer abc.def.ghi-123")).toBe("Authorization: Bearer ***");
    expect(redact("authorization: token sometokenvalue")).toBe("authorization: token ***");
  });

  it("removes the literal GH_TOKEN value whatever its shape", () => {
    process.env.GH_TOKEN = "weird-token-shape-42";
    expect(redact("auth failed for weird-token-shape-42 twice: weird-token-shape-42")).toBe(
      "auth failed for *** twice: ***",
    );
  });

  it("removes every occurrence and leaves plain text alone", () => {
    expect(redact(`${classic} and ${classic}`)).toBe("*** and ***");
    const plain = "error: failed to push some refs to 'https://github.com/acme/widgets.git'";
    expect(redact(plain)).toBe(plain);
    expect(redact("git@github.com:acme/widgets.git")).toBe("git@github.com:acme/widgets.git");
    expect(redact("ghp_short")).toBe("ghp_short");
  });

  it("copes with empty input", () => {
    expect(redact("")).toBe("");
    expect(redact(undefined)).toBe("");
    expect(redact(null)).toBe("");
  });
});
