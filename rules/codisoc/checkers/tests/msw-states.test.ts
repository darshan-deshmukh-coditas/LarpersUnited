// M09.09 (cut-7): the states check passes on a page with all three states and fails on one missing the empty state.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchBrowser } from "../../../../src/harness/browser.js";
import { serve, send, type Running } from "./fixture-server.js";
import { probeStates } from "./msw-states.js";

const SITE = path.join(import.meta.dirname, "..", "..", "..", "..", "test", "fixtures", "states-site");

let browser: Browser;
let server: Running;

beforeAll(async () => {
  browser = await launchBrowser();
  server = await serve((req, res) => {
    const name = new URL(req.url ?? "/", "http://x").pathname.replace(/^\//, "");
    if (/^[a-z-]+\.html$/.test(name)) {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(readFileSync(path.join(SITE, name)));
      return;
    }
    send(res, 404, { error: "not found" });
  });
});
afterAll(async () => {
  await browser.close();
  await server.close();
});

const target = (pagePath: string) => ({ baseUrl: server.url, pagePath, api: "**/api/items" });

describe("M09.09 states check", () => {
  it("passes a page with loading, empty and error states built from Sunset components", async () => {
    const result = await probeStates(browser, target("/good.html"));
    expect(result.message).toMatch(
      /loading, empty and error each show a Sunset component and text of their own/,
    );
    expect(result.ok).toBe(true);
    expect(result.seen.loading.lines).toContain("Loading items…");
    expect(result.seen.empty.lines).toContain("No items yet. Create your first item.");
    expect(result.seen.error.lines).toContain("Could not load items. Try again.");
  });

  it("fails a page that forgot the empty state, and says which one", async () => {
    const result = await probeStates(browser, target("/no-empty.html"));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/empty: shows no text of its own/);
    expect(result.message).not.toMatch(/loading:|error:/);
  });

  it("fails a page with text but no Sunset component in any state", async () => {
    const result = await probeStates(browser, target("/plain.html"));
    expect(result.ok).toBe(false);
    for (const state of ["loading", "empty", "error"]) {
      expect(result.message).toContain(`${state}: no Sunset component on the page`);
    }
  });
});
