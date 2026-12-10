// M00.T07 (live): with the real CI account, npm-login.sh && npm ci installs the pinned Sunset
// version into a scratch project with no user token, and agents/rules.md exists.
// Skips until NPM_THERIXAI_USERNAME/PASSWORD are in .env and templates/sunset-version.txt exists (M00.09).
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bashPath } from "../support/bash.js";
import { loadFactoryEnv, missingEnv } from "../support/env.js";
import { REPO_ROOT } from "../support/paths.js";
import { envWith, run } from "../support/run.js";

loadFactoryEnv();
const VERSION_FILE = path.join(REPO_ROOT, "templates", "sunset-version.txt");
const missing = missingEnv(["NPM_THERIXAI_USERNAME", "NPM_THERIXAI_PASSWORD"]);
const ready = missing.length === 0 && existsSync(VERSION_FILE);

describe.skipIf(!ready)("M00.T07 Sunset install (live)", () => {
  it("installs the pinned @coditas-ai/sunset-ui and ships agents/rules.md", async () => {
    const version = readFileSync(VERSION_FILE, "utf8").trim();
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);

    const work = await fs.mkdtemp(path.join(os.tmpdir(), "factory-sunset-"));
    try {
      const project = path.join(work, "project");
      await fs.mkdir(project);
      await fs.writeFile(path.join(project, ".npmrc"), "@coditas-ai:registry=https://npm.therixai.com/\n");
      await fs.writeFile(
        path.join(project, "package.json"),
        JSON.stringify(
          { name: "sunset-scratch", private: true, dependencies: { "@coditas-ai/sunset-ui": version } },
          null,
          2,
        ),
      );
      // A fresh user config, so no personal token from ~/.npmrc can help.
      const env = envWith({ npm_config_userconfig: path.join(work, "user.npmrc") });
      const npm = (args: string[]) =>
        run("npm", args, { cwd: project, env, shell: process.platform === "win32" });

      const login = await run(bashPath(), [path.join(REPO_ROOT, "scripts", "npm-login.sh")], {
        cwd: project,
        env,
      });
      expect(login.code, login.stderr).toBe(0);

      const lock = await npm(["install", "--package-lock-only", "--no-audit", "--no-fund"]);
      expect(lock.code, lock.stderr).toBe(0);
      const ci = await npm(["ci", "--no-audit", "--no-fund"]);
      expect(ci.code, ci.stderr).toBe(0);

      const pkgDir = path.join(project, "node_modules", "@coditas-ai", "sunset-ui");
      const installed = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")) as {
        version: string;
      };
      expect(installed.version).toBe(version);
      expect(existsSync(path.join(pkgDir, "agents", "rules.md"))).toBe(true);
      expect(readFileSync(path.join(project, ".npmrc"), "utf8")).not.toContain("_authToken");
    } finally {
      await fs.rm(work, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});
