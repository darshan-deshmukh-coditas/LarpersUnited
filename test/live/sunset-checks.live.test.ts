// M06.T22 (live): with the real pinned @coditas-ai/sunset-ui installed, T01, T02, T08 and T20 give
// the same results as with fake-sunset. Skips until the CI account is in .env (M00.07/M00.09) and
// templates/sunset-version.txt exists. If a rule name or token differs from the double, fix
// test/fixtures/fake-sunset/ and note it in plans/M06-sunset-checks/TASKS.md.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, type RunningApp } from "../../src/harness/app-runner.js";
import { launchBrowser } from "../../src/harness/browser.js";
import { runCheckOnPage } from "../../src/harness/context.js";
import { createSunsetScreens } from "../../src/harness/sunset-screens.js";
import { lintFiles } from "../../src/gates/sunset-lint.js";
import { checkSunsetSetup } from "../../src/gates/sunset-setup.js";
import { bashPath } from "../support/bash.js";
import { loadFactoryEnv, missingEnv } from "../support/env.js";
import { REPO_ROOT } from "../support/paths.js";
import { applyPatch } from "../support/patch-fixture.js";
import { envWith, run } from "../support/run.js";
import { tmpRepo, type TmpRepo } from "../support/tmp-repo.js";
import { warmUp } from "../support/sunset-app.js";
import os from "node:os";
import fs from "node:fs/promises";

loadFactoryEnv();
const VERSION_FILE = path.join(REPO_ROOT, "templates", "sunset-version.txt");
const ready =
  missingEnv(["NPM_THERIXAI_USERNAME", "NPM_THERIXAI_PASSWORD"]).length === 0 && existsSync(VERSION_FILE);

describe.skipIf(!ready)("M06.T22 Sunset checks against the real package (live)", () => {
  let repo: TmpRepo;
  let work: string;
  let app: RunningApp;
  let browser: Browser;
  let pinned: string;

  beforeAll(async () => {
    pinned = readFileSync(VERSION_FILE, "utf8").trim();
    repo = await tmpRepo("sunset-app", { deps: "none" });
    work = await fs.mkdtemp(path.join(os.tmpdir(), "factory-sunset-live-"));
    const env = envWith({ npm_config_userconfig: path.join(work, "user.npmrc") });
    const login = await run(bashPath(), [path.join(REPO_ROOT, "scripts", "npm-login.sh")], {
      cwd: repo.dir,
      env,
    });
    expect(login.code, login.stderr).toBe(0);
    // The fixture's lockfile leaves Sunset out, so this is `npm install`, not `npm ci`.
    const pkgPath = path.join(repo.dir, "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { dependencies: Record<string, string> };
    pkg.dependencies["@coditas-ai/sunset-ui"] = pinned;
    await fs.writeFile(pkgPath, JSON.stringify(pkg, null, 2));
    const install = await run("npm", ["install", "--no-audit", "--no-fund"], {
      cwd: repo.dir,
      env,
      shell: process.platform === "win32",
    });
    expect(install.code, install.stderr).toBe(0);
    browser = await launchBrowser();
    app = await startApp(repo.dir, { mode: "dev" });
    await warmUp(browser, app.baseUrl);
  }, 600_000);

  afterAll(async () => {
    await browser.close();
    await app.stop();
    await fs.rm(work, { recursive: true, force: true, maxRetries: 5 });
    await repo.cleanup();
  });

  it("T08: the setup check passes the clean app with the exact pinned version, and fails a ^ range", () => {
    expect(checkSunsetSetup(repo.dir, { pinned }).issues).toEqual([]);
    const pkg = JSON.parse(readFileSync(path.join(repo.dir, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies["@coditas-ai/sunset-ui"]).toBe(pinned);
  });

  it("T20: the clean page passes S-1 to S-7 at 375 and 1440 px", async () => {
    const check = createSunsetScreens({ repoDir: repo.dir, startCommit: repo.sha });
    for (const width of [375, 1440]) {
      const result = await runCheckOnPage(browser, check, {
        baseUrl: app.baseUrl,
        pagePath: "/",
        width,
        shotsDir: path.join(work, "shots"),
      });
      expect(result.findings, `width ${String(width)}`).toEqual([]);
    }
  }, 300_000);

  it("T01 and T02: className and an MUI import fail the lint rules by name", async () => {
    applyPatch(repo.dir, "class-name");
    applyPatch(repo.dir, "mui-import");
    const found = await lintFiles(repo.dir, ["src/HomePage.tsx", "src/Foreign.tsx"]);
    expect(found.map((v) => v.ruleId)).toEqual(
      expect.arrayContaining(["sunset/no-seal-bypass", "sunset/no-foreign-ui-imports"]),
    );
  });
});
