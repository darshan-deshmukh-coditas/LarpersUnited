// M01.T15: config.load() names a missing required env var; factory config defaults and validation.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config.js";

let dir: string;
let envFile: string;
const missingConfig = () => path.join(dir, "no-such.yaml");

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "factory-config-"));
  envFile = path.join(dir, ".env");
  await fs.writeFile(
    envFile,
    [
      "# comment",
      "NPM_THERIXAI_USERNAME=ci-bot",
      "NPM_THERIXAI_PASSWORD=s3cret-pass",
      "GEMINI_API_KEY=",
    ].join("\n"),
  );
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("M01.T15 required env vars", () => {
  it("fails with a message that names the missing required var", () => {
    const load = () =>
      loadConfig({ envFile, configFile: missingConfig(), env: {}, require: ["POTATO_CLIENT_SECRET"] });
    expect(load).toThrow(ConfigError);
    expect(load).toThrow(/POTATO_CLIENT_SECRET/);
  });

  it("treats an empty value as missing", () => {
    expect(() =>
      loadConfig({ envFile, configFile: missingConfig(), env: {}, require: ["GEMINI_API_KEY"] }),
    ).toThrow(/GEMINI_API_KEY/);
  });

  it("names every missing var at once", () => {
    const load = () =>
      loadConfig({
        envFile,
        configFile: missingConfig(),
        env: {},
        require: ["POTATO_CLIENT_ID", "GROQ_API_KEY", "NPM_THERIXAI_USERNAME"],
      });
    expect(load).toThrow(/POTATO_CLIENT_ID.*GROQ_API_KEY/);
    expect(load).not.toThrow(/NPM_THERIXAI_USERNAME/);
  });

  it("passes when the required vars are present, and requires nothing by default", () => {
    const config = loadConfig({
      envFile,
      configFile: missingConfig(),
      env: {},
      require: ["NPM_THERIXAI_PASSWORD"],
    });
    expect(config.env.NPM_THERIXAI_PASSWORD).toBe("s3cret-pass");
    expect(() =>
      loadConfig({ envFile: path.join(dir, "none.env"), configFile: missingConfig(), env: {} }),
    ).not.toThrow();
  });

  it("lets the process env override the file", () => {
    const config = loadConfig({
      envFile,
      configFile: missingConfig(),
      env: { NPM_THERIXAI_USERNAME: "from-env" },
    });
    expect(config.env.NPM_THERIXAI_USERNAME).toBe("from-env");
  });
});

describe("secretValues", () => {
  it("returns the non-empty values of secret-named vars, not settings", () => {
    const config = loadConfig({ envFile, configFile: missingConfig(), env: { FACTORY_CARD_MINUTES: "60" } });
    expect(config.secretValues()).toContain("s3cret-pass");
    // a username or a setting (minutes, mode, model) is not a secret
    expect(config.secretValues()).not.toContain("ci-bot");
    expect(config.secretValues()).not.toContain("60");
    expect(config.secretValues()).not.toContain("");
  });
});

describe("factory config", () => {
  it("uses defaults when the file is missing", () => {
    const config = loadConfig({ envFile, configFile: missingConfig(), env: {} });
    expect(config.factory.card.maxAttempts).toBe(5);
    expect(config.factory.queue.parallel).toBe(false);
    expect(config.factory.queue.concurrency).toBeGreaterThanOrEqual(1);
  });

  it("waits 60 s for a model call by default and takes the limit from the YAML", async () => {
    expect(
      loadConfig({ envFile, configFile: missingConfig(), env: {} }).factory.models.callTimeoutSeconds,
    ).toBe(60);
    const file = path.join(dir, "timeout.config.yaml");
    await fs.writeFile(file, "models:\n  callTimeoutSeconds: 240\n");
    expect(loadConfig({ envFile, configFile: file, env: {} }).factory.models.callTimeoutSeconds).toBe(240);
  });

  it("reads overrides from YAML and keeps the other defaults", async () => {
    const file = path.join(dir, "factory.config.yaml");
    await fs.writeFile(file, "card:\n  maxAttempts: 3\nspec:\n  council: false\n");
    const config = loadConfig({ envFile, configFile: file, env: {} });
    expect(config.factory.card.maxAttempts).toBe(3);
    expect(config.factory.spec.council).toBe(false);
    expect(config.factory.reviewers.ui.enabled).toBe(true);
  });

  it("rejects an unknown key with a message that names it", async () => {
    const file = path.join(dir, "bad.config.yaml");
    await fs.writeFile(file, "card:\n  maxAtempts: 3\n");
    expect(() => loadConfig({ envFile, configFile: file, env: {} })).toThrow(/maxAtempts/);
  });
});
