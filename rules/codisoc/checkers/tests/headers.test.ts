// The headers probe (M09.08): helmet headers, no x-powered-by, no stack traces.
import { afterEach, describe, expect, it } from "vitest";
import { probeHeaders } from "./headers.js";
import { hardenedServer, sloppyServer, type Running } from "./fixture-server.js";

let server: Running | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe("headers probe", () => {
  it("passes on a hardened app", async () => {
    server = await hardenedServer();
    expect(await probeHeaders({ baseUrl: server.url, path: "/health" })).toMatchObject({ ok: true });
  });

  it("names every problem of a sloppy app", async () => {
    server = await sloppyServer();
    const result = await probeHeaders({ baseUrl: server.url, path: "/health" });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/x-powered-by/);
    expect(result.message).toMatch(/x-content-type-options/);
    expect(result.message).toMatch(/500 answer holds a stack trace/);
  });
});
