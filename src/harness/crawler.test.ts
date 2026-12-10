import path from "node:path";
import os from "node:os";
import { mkdtempSync } from "node:fs";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startFixtureServer, type FixtureServer } from "../../test/fixtures/harness-site/server.js";
import { launchBrowser } from "./browser.js";
import { runCheckOnPage } from "./context.js";
import { crawlerCheck, type CrawlerData } from "./crawler.js";

let site: FixtureServer;
let browser: Browser;
beforeAll(async () => {
  site = await startFixtureServer();
  browser = await launchBrowser();
});
afterAll(async () => {
  await browser.close();
  await site.close();
});

function crawl(pagePath: string) {
  return runCheckOnPage(browser, crawlerCheck, {
    baseUrl: site.url,
    pagePath,
    width: 1440,
    shotsDir: mkdtempSync(path.join(os.tmpdir(), "harness-crawl-")),
  });
}

describe("click-crawler (M04.T05)", () => {
  it("finds the dead button on dead-button.html", async () => {
    const result = await crawl("/dead-button.html");
    expect(result.ok).toBe(false);
    expect(result.findings.map((f) => f.rule)).toEqual(["dead-click"]);
    expect(result.findings[0]?.selector).toContain("button");
  });

  it("reports the console error on console-error.html, and not also a dead click", async () => {
    const result = await crawl("/console-error.html");
    expect(result.findings.map((f) => f.rule)).toEqual(["console-error"]);
    expect(result.findings[0]?.message).toContain("boom from button");
  });

  it("reports the 5xx on server-error.html", async () => {
    const result = await crawl("/server-error.html");
    expect(result.findings.map((f) => f.rule)).toEqual(["http-5xx"]);
    expect(result.findings[0]?.message).toContain("/api/boom");
  });

  it("has no findings on clean.html", async () => {
    const result = await crawl("/clean.html");
    expect(result.findings).toEqual([]);
    expect(result.ok).toBe(true);
  });
});

describe("click-crawler skips and isolation (M04.T06)", () => {
  it("skips external links and data-harness-skip elements", async () => {
    const result = await crawl("/clean.html");
    const data = result.data as CrawlerData;
    expect(data.skipped.map((s) => s.reason).sort()).toEqual(["data-harness-skip", "external-link"]);
    // The skipped "Delete everything" button would log an error if it were clicked.
    expect(result.findings).toEqual([]);
    expect(data.clicked).toBe(2);
  });

  it("uses a fresh browser context for every click", async () => {
    const spy = vi.spyOn(browser, "newContext");
    try {
      await crawl("/clean.html");
      // One context for the page itself and one for each of the two clicks.
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
    }
    expect(browser.contexts()).toHaveLength(0);
  });

  it("clicks nothing on a page with no controls", async () => {
    const result = await crawl("/low-contrast.html");
    expect((result.data as CrawlerData).clicked).toBe(0);
    expect(result.ok).toBe(true);
  });
});
