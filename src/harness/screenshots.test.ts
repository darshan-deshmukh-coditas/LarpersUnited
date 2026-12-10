import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer, type FixtureServer } from "../../test/fixtures/harness-site/server.js";
import { launchBrowser } from "./browser.js";
import { runCheckOnPage } from "./context.js";
import { screenshotsCheck, type ScreenshotRecord } from "./screenshots.js";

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

function shoot(pagePath: string, width: number) {
  const shotsDir = mkdtempSync(path.join(os.tmpdir(), "harness-shots-"));
  return runCheckOnPage(browser, screenshotsCheck, { baseUrl: site.url, pagePath, width, shotsDir }).then(
    (result) => ({ result, shotsDir }),
  );
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe("screenshots check (M04.T04)", () => {
  it.each([375, 1440])("writes a full-page PNG at %i px", async (width) => {
    const { result, shotsDir } = await shoot("/clean.html", width);
    const record = result.data as ScreenshotRecord;
    expect(record).toMatchObject({ page: "/clean.html", width, horizontalScroll: false });
    expect(path.basename(record.path)).toBe(`clean-${String(width)}.png`);
    expect(path.dirname(record.path)).toBe(shotsDir);
    expect(existsSync(record.path)).toBe(true);
    expect(readFileSync(record.path).subarray(0, 4)).toEqual(PNG_MAGIC);
    expect(result.ok).toBe(true);
    expect(result.findings).toEqual([]);
  });

  it("flags horizontal scroll on wide.html at 375 px", async () => {
    const { result } = await shoot("/wide.html", 375);
    expect((result.data as ScreenshotRecord).horizontalScroll).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([expect.objectContaining({ rule: "horizontal-scroll", width: 375 })]);
  });

  it("does not flag wide.html at 1440 px", async () => {
    const { result } = await shoot("/wide.html", 1440);
    expect((result.data as ScreenshotRecord).horizontalScroll).toBe(false);
    expect(result.ok).toBe(true);
  });

  it("points the finding at its screenshot", async () => {
    const { result } = await shoot("/wide.html", 375);
    const evidence = result.findings[0]?.evidence;
    expect(evidence?.screenshot).toBe((result.data as ScreenshotRecord).path);
  });
});
