// M00.T05 + M00.T06: scripts/npm-login.sh against a local fake registry.
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bashPath } from "../support/bash.js";
import { startFakeRegistry, type FakeRegistry } from "../support/fake-registry.js";
import { REPO_ROOT } from "../support/paths.js";
import { envWith, run } from "../support/run.js";

const SCRIPT = path.join(REPO_ROOT, "scripts", "npm-login.sh");
const USER = { name: "ci-readonly", password: 'correct horse "battery" $taple' };
const SCOPE_LINE = "@coditas-ai:registry=https://npm.therixai.com/\n";

describe("scripts/npm-login.sh", () => {
  let registry: FakeRegistry;
  let work: string;
  let project: string;
  let userConfig: string;

  beforeAll(async () => {
    registry = await startFakeRegistry(USER);
  });

  afterAll(async () => {
    await registry.close();
    // The tests must never touch the real user config.
    const real = path.join(os.homedir(), ".npmrc");
    const content = existsSync(real) ? readFileSync(real, "utf8") : "";
    expect(content).not.toContain(registry.url.replace(/^https?:/, ""));
  });

  beforeEach(async () => {
    work = await fs.mkdtemp(path.join(os.tmpdir(), "factory-npm-login-"));
    project = path.join(work, "project");
    userConfig = path.join(work, "user.npmrc");
    await fs.mkdir(project);
    await fs.writeFile(path.join(project, ".npmrc"), SCOPE_LINE);
    await fs.writeFile(path.join(project, "package.json"), '{ "name": "scratch", "private": true }\n');
    return () => fs.rm(work, { recursive: true, force: true, maxRetries: 5 });
  });

  function login(password: string) {
    return run(bashPath(), [SCRIPT], {
      cwd: project,
      env: envWith({
        NPM_THERIXAI_REGISTRY: registry.url,
        NPM_THERIXAI_USERNAME: USER.name,
        NPM_THERIXAI_PASSWORD: password,
        npm_config_userconfig: userConfig,
      }),
      timeoutMs: 60_000,
    });
  }

  it("M00.T05 a wrong password exits non-zero with `registry 401`", async () => {
    const result = await login("wrong-password");
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("registry 401");
    expect(existsSync(userConfig) ? readFileSync(userConfig, "utf8") : "").not.toContain("_authToken");
  });

  it("M00.T06 the token goes to the user-level config, never the project .npmrc", async () => {
    const result = await login(USER.password);
    expect(result.code, result.stdout + result.stderr).toBe(0);

    const projectNpmrc = readFileSync(path.join(project, ".npmrc"), "utf8");
    expect(projectNpmrc).toBe(SCOPE_LINE);
    expect(projectNpmrc).not.toContain("_authToken");

    const host = registry.url.replace(/^https?:/, "");
    expect(readFileSync(userConfig, "utf8")).toContain(`${host}/:_authToken=${registry.token}`);
  });

  it("does not print the password or the token", async () => {
    const result = await login(USER.password);
    expect(result.stdout + result.stderr).not.toContain(USER.password);
    expect(result.stdout + result.stderr).not.toContain(registry.token);
  });

  it("an unreachable registry exits non-zero with a clear message", async () => {
    const result = await run(bashPath(), [SCRIPT], {
      cwd: project,
      env: envWith({
        NPM_THERIXAI_REGISTRY: "http://127.0.0.1:9",
        NPM_THERIXAI_USERNAME: USER.name,
        NPM_THERIXAI_PASSWORD: USER.password,
        npm_config_userconfig: userConfig,
      }),
      timeoutMs: 60_000,
    });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("registry unreachable");
  });
});
