/**
 * Test helpers for the Sunset fixtures (M06.01).
 *
 * `sunset-app` is the target app. Its lockfile leaves out `@coditas-ai/sunset-ui` (a private
 * package), so the cached `node_modules` is installed without it and the test double in
 * `test/fixtures/fake-sunset/` is copied in on top. `sunsetAppRepo()` gives a temp git repo of the
 * app with that `node_modules` linked in.
 */
import { createHash } from "node:crypto";
import type { Browser } from "playwright";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { gateFixture, type GateFixture } from "./gate-fixture.js";
import { fixturePath, REPO_ROOT } from "./paths.js";
import { run } from "./run.js";
import { tmpRepo, type TmpRepo } from "./tmp-repo.js";

const SUNSET = "@coditas-ai/sunset-ui";
export const FAKE_SUNSET_DIR = fixturePath("fake-sunset");
export const SUNSET_APP_DIR = fixturePath("sunset-app");

let modules: Promise<string> | undefined;

/** `node_modules` for `sunset-app`, installed once into `var/cache/fixture-deps/`. */
export function sunsetAppModules(): Promise<string> {
  modules ??= install();
  return modules;
}

async function install(): Promise<string> {
  const lock = await fs.readFile(path.join(SUNSET_APP_DIR, "package-lock.json"));
  const hash = createHash("sha256").update(lock).digest("hex").slice(0, 16);
  const cacheRoot = path.join(REPO_ROOT, "var", "cache", "fixture-deps");
  const target = path.join(cacheRoot, `sunset-app-${hash}`);
  const nodeModules = path.join(target, "node_modules");

  if (!existsSync(nodeModules)) {
    await fs.mkdir(cacheRoot, { recursive: true });
    const staging = await fs.mkdtemp(path.join(cacheRoot, ".staging-"));
    try {
      const pkg = JSON.parse(readFileSync(path.join(SUNSET_APP_DIR, "package.json"), "utf8")) as {
        dependencies: Record<string, string>;
      };
      Reflect.deleteProperty(pkg.dependencies, SUNSET);
      await fs.writeFile(path.join(staging, "package.json"), JSON.stringify(pkg, null, 2));
      await fs.writeFile(path.join(staging, "package-lock.json"), lock);
      const result = await run("npm", ["ci", "--no-audit", "--no-fund"], {
        cwd: staging,
        shell: process.platform === "win32",
      });
      if (result.code !== 0)
        throw new Error(`npm ci failed for sunset-app:\n${result.stdout}${result.stderr}`);
      try {
        await fs.rename(staging, target);
      } catch (error) {
        if (!existsSync(nodeModules)) throw error; // another test file won the race
      }
    } finally {
      await fs.rm(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }

  // Always refresh the double, so an edit to it shows up without clearing the cache.
  const installed = path.join(nodeModules, ...SUNSET.split("/"));
  await fs.mkdir(installed, { recursive: true });
  await fs.cp(FAKE_SUNSET_DIR, installed, { recursive: true, force: true });
  return nodeModules;
}

/** A temp git repo of `sunset-app` (committed as "baseline") with `node_modules` linked in. */
export async function sunsetAppRepo(): Promise<TmpRepo> {
  const repo = await tmpRepo("sunset-app", { deps: "none" });
  try {
    await fs.symlink(
      await sunsetAppModules(),
      path.join(repo.dir, "node_modules"),
      process.platform === "win32" ? "junction" : "dir",
    );
  } catch (error) {
    await repo.cleanup();
    throw error;
  }
  return repo;
}

/** A gate fixture over `sunset-app`: worktrees link the cached `node_modules` (with the double in it). */
export async function sunsetGateFixture(): Promise<GateFixture> {
  const fx = await gateFixture("sunset-app", { deps: "none" });
  try {
    await fs.symlink(
      await sunsetAppModules(),
      path.join(fx.repo.dir, "node_modules"),
      process.platform === "win32" ? "junction" : "dir",
    );
  } catch (error) {
    await fx.cleanup();
    throw error;
  }
  return fx;
}

/**
 * Load the app until its first heading shows. A fresh Vite dev server optimises its dependencies
 * on the first request and then reloads the page; tests that start measuring before that finish
 * see a half-loaded page.
 */
export async function warmUp(browser: Browser, baseUrl: string): Promise<void> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.goto(baseUrl, { waitUntil: "load" });
      if (
        await page
          .locator("main h1")
          .first()
          .waitFor({ timeout: 20_000 })
          .then(
            () => true,
            () => false,
          )
      )
        break;
    }
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
  } finally {
    await context.close();
  }
}
