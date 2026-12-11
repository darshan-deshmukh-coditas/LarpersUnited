// M06.T12: S-2, the Sunset console check over a whole journey.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startApp, type RunningApp } from "../../src/harness/app-runner.js";
import { launchBrowser, newSession } from "../../src/harness/browser.js";
import { resetRegistry } from "../../src/harness/registry.js";
import { runHarness } from "../../src/harness/run-harness.js";
import { attachSunsetConsole, registerSunsetConsole } from "../../src/harness/sunset-console.js";
import { applyPatch } from "../support/patch-fixture.js";
import { sunsetAppRepo, warmUp } from "../support/sunset-app.js";
import type { TmpRepo } from "../support/tmp-repo.js";

let repo: TmpRepo;
let app: RunningApp;
let browser: Browser;

beforeAll(async () => {
  repo = await sunsetAppRepo();
  [app, browser] = await Promise.all([startApp(repo.dir, { mode: "dev" }), launchBrowser()]);
  await warmUp(browser, app.baseUrl);
}, 300_000);
afterAll(async () => {
  await browser.close();
  await app.stop();
  await repo.cleanup();
});
afterEach(() => {
  resetRegistry();
});

/** Attach before the page loads, as a journey does, then run `steps`. */
async function journey(steps: (page: import("playwright").Page) => Promise<void>) {
  const session = await newSession(browser, { width: 1440 });
  try {
    const sunsetConsole = attachSunsetConsole(session.page);
    await session.page.goto(app.baseUrl, { waitUntil: "load" });
    await steps(session.page);
    await session.page.waitForTimeout(200);
    return sunsetConsole;
  } finally {
    await session.close();
  }
}

describe("M06.T12 sunset-console (S-2)", () => {
  it("passes a clean journey, and ignores console output without the marker", async () => {
    const result = await journey(async (page) => {
      await page.evaluate(() => {
        console.warn("some other warning");
      });
      await page.getByRole("button", { name: "New project" }).click();
    });
    expect(result.messages()).toEqual([]);
    expect(result.assertClean().ok).toBe(true);
  });

  it("fails a [sunset-ui] warning, whatever the console method", async () => {
    const result = await journey(async (page) => {
      await page.evaluate(() => {
        console.warn("[sunset-ui] className dropped");
        console.log("[sunset-ui] <Button> doesn't accept style; dropped.");
      });
    });
    const clean = result.assertClean();
    expect(clean.ok).toBe(false);
    expect(clean.findings.map((f) => f.rule)).toEqual(["S-2", "S-2"]);
    expect(result.messages().map((m) => m.type)).toEqual(["warning", "log"]);
  });

  it("fails an uncaught page error", async () => {
    const result = await journey(async (page) => {
      await page.evaluate(() => {
        setTimeout(() => {
          throw new Error("boom");
        }, 0);
      });
    });
    expect(result.assertClean().ok).toBe(false);
    expect(result.messages()[0]).toMatchObject({ kind: "page-error", text: "boom" });
  });

  it("catches a warning the app prints while it loads (a patched copy)", async () => {
    const patched = await sunsetAppRepo();
    applyPatch(patched.dir, "sunset-warning"); // before the dev server starts, so Vite never serves the old file
    const running = await startApp(patched.dir, { mode: "dev" });
    try {
      await warmUp(browser, running.baseUrl);
      const session = await newSession(browser, { width: 1440 });
      try {
        const sunsetConsole = attachSunsetConsole(session.page);
        await session.page.goto(running.baseUrl, { waitUntil: "load" });
        expect(sunsetConsole.messages().map((m) => m.kind)).toContain("sunset-ui");
      } finally {
        await session.close();
      }
    } finally {
      await running.stop();
      await patched.cleanup();
    }
  }, 120_000);

  it("is attached to every harness journey once registered", async () => {
    registerSunsetConsole();
    const runDir = mkdtempSync(path.join(tmpdir(), "m06-console-"));
    try {
      const { report } = await runHarness({
        baseUrl: app.baseUrl,
        runDir,
        pages: [],
        journeysOnly: true,
        journeys: [
          {
            name: "warns",
            run: async (page, ctx) => {
              await page.goto(ctx.url("/"));
              await page.evaluate(() => {
                console.warn("[sunset-ui] <Card> doesn't accept className; dropped.");
              });
            },
          },
        ],
      });
      const findings = report.sections.journeys?.findings ?? [];
      expect(findings.map((f) => f.rule)).toContain("S-2");
      expect(report.ok).toBe(false);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  });
});
