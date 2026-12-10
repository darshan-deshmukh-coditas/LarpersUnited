// M01.T08, M01.T09: truncation with a handle to the full text, and secret masking.
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expand, mask, truncate } from "./truncate.js";

let dir: string;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "factory-truncate-"));
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${String(i + 1)}`);

describe("M01.T08 truncate", () => {
  it("keeps the head and the last 40 lines, with a marker for the rest", () => {
    const text = lines(200).join("\n");
    const result = truncate(text, { head: 10, dir, secrets: [] });
    const out = result.text.split("\n");

    expect(out.slice(0, 10)).toEqual(lines(10));
    expect(out[10]).toBe("[… 150 lines …]");
    expect(out.slice(11)).toEqual(lines(200).slice(160));
    expect(out).toHaveLength(10 + 1 + 40);
  });

  it("returns a handle that expand() resolves to the full text", () => {
    const text = lines(120).join("\n");
    const { handle } = truncate(text, { dir, secrets: [] });
    expect(handle).toBeDefined();
    expect(existsSync(path.join(dir, "full", `${handle ?? ""}.txt`))).toBe(true);
    expect(expand(handle ?? "", { dir })).toBe(text);
  });

  it("leaves short text as it is, with no handle", () => {
    const text = lines(30).join("\n");
    expect(truncate(text, { dir, secrets: [] })).toEqual({ text });
  });

  it("masks secrets in both the truncated and the stored text", () => {
    const text = ["token hunter2-secret", ...lines(100), "end hunter2-secret"].join("\n");
    const result = truncate(text, { dir, secrets: ["hunter2-secret"] });
    expect(result.text).not.toContain("hunter2-secret");
    expect(expand(result.handle ?? "", { dir })).not.toContain("hunter2-secret");
  });

  it("refuses a handle that isn't one it made", () => {
    expect(() => expand("../../etc/passwd", { dir })).toThrow(/handle/);
  });
});

describe("M01.T09 mask", () => {
  it("replaces every .env value", () => {
    const out = mask("user ci-bot logged in with s3cret-pass and s3cret-pass", ["ci-bot", "s3cret-pass"]);
    expect(out).toBe("user *** logged in with *** and ***");
  });

  it("masks a bearer token", () => {
    expect(mask("Authorization: Bearer eyJhbGciOi.abc-def_123", [])).toBe("Authorization: Bearer ***");
  });

  it("masks refresh_token=…", () => {
    expect(mask("grant_type=refresh_token&refresh_token=r-123.abc&x=1", [])).toBe(
      "grant_type=refresh_token&refresh_token=***&x=1",
    );
  });

  it('masks "client_secret": "…"', () => {
    expect(mask('{"client_id": "app", "client_secret": "cs-987"}', [])).toBe(
      '{"client_id": "app", "client_secret": "***"}',
    );
  });

  it("masks an npm _authToken", () => {
    expect(mask("//npm.therixai.com/:_authToken=npm_AbC123xyz\nother=1", [])).toBe(
      "//npm.therixai.com/:_authToken=***\nother=1",
    );
  });

  it("masks a longer secret before a shorter one it contains", () => {
    expect(mask("key abcd-efgh", ["abcd", "abcd-efgh"])).toBe("key ***");
  });
});
