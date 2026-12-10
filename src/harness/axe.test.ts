import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer, type FixtureServer } from "../../test/fixtures/harness-site/server.js";
import { axeCheck, AXE_TAGS } from "./axe.js";
import { launchBrowser } from "./browser.js";
import { runCheckOnPage } from "./context.js";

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

function scan(pagePath: string, width: number) {
  return runCheckOnPage(browser, axeCheck, {
    baseUrl: site.url,
    pagePath,
    width,
    shotsDir: mkdtempSync(path.join(os.tmpdir(), "harness-axe-")),
  });
}

describe("axe check (M04.T08)", () => {
  it("uses the WCAG 2.2 AA tag set", () => {
    expect(AXE_TAGS).toEqual(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
  });

  it.each([375, 1440])("finds color-contrast on low-contrast.html at %i px", async (width) => {
    const result = await scan("/low-contrast.html", width);
    expect(result.ok).toBe(false);
    const contrast = result.findings.filter((f) => f.rule === "color-contrast");
    expect(contrast).toHaveLength(1);
    expect(contrast[0]?.selector).toBe("p");
    expect(contrast[0]?.width).toBe(width);
  });

  it.each([375, 1440])("finds no violations on clean.html at %i px", async (width) => {
    const result = await scan("/clean.html", width);
    expect(result.findings).toEqual([]);
    expect(result.ok).toBe(true);
  });
});
