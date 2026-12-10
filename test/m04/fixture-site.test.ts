import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer, type FixtureServer } from "../fixtures/harness-site/server.js";

const PAGES = [
  "clean",
  "dead-button",
  "console-error",
  "server-error",
  "low-contrast",
  "unreachable",
  "wide",
  "blocking",
];

describe("harness fixture site (M04.01)", () => {
  let site: FixtureServer;
  beforeAll(async () => {
    site = await startFixtureServer();
  });
  afterAll(async () => {
    await site.close();
  });

  it.each(PAGES)("serves %s.html", async (page) => {
    const res = await fetch(`${site.url}/${page}.html`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("<h1>");
  });

  it("serves the API routes", async () => {
    expect((await fetch(`${site.url}/api/fast`)).status).toBe(200);
    expect((await fetch(`${site.url}/api/boom`)).status).toBe(500);
    const started = Date.now();
    expect((await fetch(`${site.url}/api/slow`)).status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(380);
  });

  it("returns 404 for unknown paths", async () => {
    expect((await fetch(`${site.url}/nope.html`)).status).toBe(404);
    expect((await fetch(`${site.url}/..%2Fserver.ts`)).status).toBe(404);
  });
});
