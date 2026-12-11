// The limits probe (M09.08): 413 on a big body, 400 on limit=10000, 429 on repeated auth tries.
import { afterEach, describe, expect, it } from "vitest";
import { probeLimits } from "./limits.js";
import { hardenedServer, sloppyServer, type Running } from "./fixture-server.js";

let server: Running | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const paths = { listPath: "/risks", bodyPath: "/risks/new", authPath: "/login", authTries: 20 };

describe("limits probe", () => {
  it("passes when the app limits page size, body size and auth tries", async () => {
    server = await hardenedServer();
    expect(await probeLimits({ baseUrl: server.url, ...paths })).toEqual({
      ok: true,
      message: "Limits hold (limit, body size, auth rate limit).",
    });
  });

  it("reports each limit an app lacks", async () => {
    server = await sloppyServer();
    const result = await probeLimits({ baseUrl: server.url, ...paths });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/limit=10000 on \/risks got 200, expected 400/);
    expect(result.message).toMatch(/body on \/risks\/new got 201, expected 413/);
    expect(result.message).toMatch(/\/login never answered 429 in 20 tries/);
  });

  it("skips what it is not given", async () => {
    server = await hardenedServer();
    expect(await probeLimits({ baseUrl: server.url })).toEqual({
      ok: true,
      message: "Limits: nothing to probe.",
    });
    expect(await probeLimits({ baseUrl: server.url, listPath: "/risks" })).toMatchObject({ ok: true });
  });
});
