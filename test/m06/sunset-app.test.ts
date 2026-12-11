// M06.01: the sunset-app fixture starts its dev server and renders its page and Dialog.
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, type RunningApp } from "../../src/harness/app-runner.js";
import { launchBrowser, openPage } from "../../src/harness/browser.js";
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

describe("M06.01 sunset-app fixture", () => {
  it("renders its page and opens its Dialog with no console output", async () => {
    const session = await openPage(browser, { url: app.baseUrl, width: 1440 });
    try {
      const warnings: string[] = [];
      session.page.on("console", (m) => warnings.push(m.text()));
      await expect(
        session.page.getByRole("heading", { name: "Projects", level: 1 }).isVisible(),
      ).resolves.toBe(true);
      await session.page.getByRole("button", { name: "New project" }).click();
      const dialog = session.page.getByRole("dialog", { name: "New project" });
      await expect(dialog.isVisible()).resolves.toBe(true);
      expect(session.issues).toEqual([]);
      expect(warnings.filter((w) => w.includes("[sunset-ui]"))).toEqual([]);
    } finally {
      await session.close();
    }
  });

  it("applyPatch changes one thing in a temp copy and rejects a patch that matches nothing", () => {
    applyPatch(repo.dir, "class-name");
    expect(() => {
      applyPatch(repo.dir, "class-name");
    }).toThrow(/not found/);
  });
});
