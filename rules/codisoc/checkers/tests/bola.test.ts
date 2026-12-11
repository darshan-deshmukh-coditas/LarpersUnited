// M09.T18: the BOLA probe template, against a route that checks ownership and one that does not.
import { afterEach, describe, expect, it } from "vitest";
import { probeBola } from "./bola.js";
import { risksServer, TOKENS, type Running } from "./fixture-server.js";

let server: Running | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const target = (baseUrl: string, path = "/risks/42") => ({
  baseUrl,
  path,
  ownerToken: TOKENS.a,
  otherToken: TOKENS.b,
});

describe("M09.T18 BOLA probe", () => {
  it("passes when user B gets 403 or 404 on user A's object", async () => {
    server = await risksServer(true);
    const result = await probeBola(target(server.url));
    expect(result).toEqual({ ok: true, message: "/risks/42: another user gets 404." });
  });

  it("fails on a route that does not check ownership, and says what to do", async () => {
    server = await risksServer(false);
    const result = await probeBola(target(server.url));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/BOLA: another user got 200 on \/risks\/42; expected 403 or 404/);
  });

  it("does not call a route safe when the owner cannot read it either", async () => {
    server = await risksServer(true);
    const result = await probeBola(target(server.url, "/risks/999"));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Probe not valid: the owner got 404/);
  });
});
