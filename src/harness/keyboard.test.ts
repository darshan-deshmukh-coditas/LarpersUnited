import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer, type FixtureServer } from "../../test/fixtures/harness-site/server.js";
import { launchBrowser } from "./browser.js";
import { runCheckOnPage } from "./context.js";
import { keyboardCheck, type KeyboardData } from "./keyboard.js";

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

function tab(pagePath: string, width = 1440) {
  return runCheckOnPage(browser, keyboardCheck, {
    baseUrl: site.url,
    pagePath,
    width,
    shotsDir: mkdtempSync(path.join(os.tmpdir(), "harness-kb-")),
  });
}

describe("keyboard check (M04.T07)", () => {
  it("finds a control that Tab cannot reach on unreachable.html", async () => {
    const result = await tab("/unreachable.html");
    const finding = result.findings.find((f) => f.rule === "not-reachable");
    expect(finding?.selector).toBe("button#skipped");
  });

  it("finds a control with no visible focus on unreachable.html", async () => {
    const result = await tab("/unreachable.html");
    const finding = result.findings.find((f) => f.rule === "no-visible-focus");
    expect(finding?.selector).toBe("button#ringless");
    expect(result.ok).toBe(false);
  });

  it("does not blame the control that does have a focus ring", async () => {
    const result = await tab("/unreachable.html");
    expect(result.findings.map((f) => f.selector).sort()).toEqual(["button#ringless", "button#skipped"]);
  });

  it("passes clean.html: Tab reaches every control, each shows focus, Enter activates the primary button", async () => {
    const result = await tab("/clean.html");
    expect(result.findings).toEqual([]);
    expect(result.ok).toBe(true);
    const data = result.data as KeyboardData;
    expect(data.interactive).toBe(5);
    expect(data.reached).toBe(5);
    expect(data.primary).toEqual({ selector: "button#primary", enter: "network-request" });
  });

  it("works at 375 px too", async () => {
    expect((await tab("/clean.html", 375)).findings).toEqual([]);
  });

  it("does not report Enter when the click is dead too (the crawler reports that)", async () => {
    const result = await tab("/dead-button.html");
    expect(result.findings).toEqual([]);
  });
});
