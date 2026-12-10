import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer, type FixtureServer } from "../../test/fixtures/harness-site/server.js";
import { launchBrowser, openPage } from "./browser.js";
import type { Browser } from "playwright";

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

describe("openPage listeners (M04.T13)", () => {
  it("collects nothing on the clean page", async () => {
    const session = await openPage(browser, { url: `${site.url}/clean.html`, width: 375 });
    expect(session.issues).toEqual([]);
    await session.close();
  });

  it("collects a console error", async () => {
    const session = await openPage(browser, { url: `${site.url}/console-error.html`, width: 375 });
    await session.page.click("#boom");
    expect(session.issues).toEqual([
      expect.objectContaining({ rule: "console-error", message: "boom from button" }),
    ]);
    await session.close();
  });

  it("collects a 5xx response once, without a duplicate console error", async () => {
    const session = await openPage(browser, { url: `${site.url}/server-error.html`, width: 375 });
    await Promise.all([session.page.waitForResponse("**/api/boom"), session.page.click("#call")]);
    await session.page.waitForTimeout(100);
    expect(session.issues.map((i) => i.rule)).toEqual(["http-5xx"]);
    await session.close();
  });

  it("collects an uncaught page error", async () => {
    const session = await openPage(browser, { url: `${site.url}/clean.html`, width: 375 });
    await session.page.evaluate(() => {
      setTimeout(() => {
        throw new Error("late failure");
      }, 0);
    });
    await session.page.waitForTimeout(100);
    expect(session.issues).toEqual([
      expect.objectContaining({
        rule: "page-error",
        message: expect.stringContaining("late failure") as string,
      }),
    ]);
    await session.close();
  });

  it("opens the page at the requested width", async () => {
    const session = await openPage(browser, { url: `${site.url}/clean.html`, width: 375 });
    expect(await session.page.evaluate(() => window.innerWidth)).toBe(375);
    await session.close();
  });

  it("counts mouse clicks but not keyboard activation when tracking is on", async () => {
    const session = await openPage(browser, { url: `${site.url}/clean.html`, width: 1440, trackMouse: true });
    await session.page.focus("#primary");
    await session.page.keyboard.press("Enter");
    expect(session.mouseClicks()).toBe(0);
    await session.page.click("#primary");
    await session.page.waitForTimeout(50);
    expect(session.mouseClicks()).toBe(1);
    await session.close();
  });
});
