// M01.T16: optional Coditas services resolve from the config and the env.
import { describe, expect, it } from "vitest";
import { FactoryConfigSchema, type Config, type EnvVar } from "./config.js";
import { resolveServices } from "./services.js";

const POTATO: Partial<Record<EnvVar, string>> = {
  POTATO_CLIENT_ID: "id",
  POTATO_CLIENT_SECRET: "secret-value",
  POTATO_REDIRECT_URI: "http://localhost/cb",
  POTATO_BASE_URL: "https://potato.example",
};
const SUNSET: Partial<Record<EnvVar, string>> = {
  NPM_THERIXAI_USERNAME: "ci",
  NPM_THERIXAI_PASSWORD: "pw-value",
};

function config(env: Partial<Record<EnvVar, string>>, services: unknown = {}): Config {
  return {
    env: env as Config["env"],
    factory: FactoryConfigSchema.parse({ services }),
    secretValues: () => [],
  };
}

describe("resolveServices", () => {
  it("auto with no credentials turns both services off, and nothing is missing", () => {
    const result = resolveServices(config({}));
    expect(result).toMatchObject({ potato: "off", sunset: "off", missing: [] });
    expect(result.notes.join(" ")).toContain("POTATO_CLIENT_ID");
    expect(result.notes.join(" ")).toContain("NPM_THERIXAI_PASSWORD");
  });

  it("auto with credentials turns them on", () => {
    expect(resolveServices(config({ ...POTATO, ...SUNSET }))).toMatchObject({
      potato: "full",
      sunset: "on",
      missing: [],
    });
  });

  it("a half-set Potato app is not enough", () => {
    expect(resolveServices(config({ POTATO_CLIENT_ID: "id" })).potato).toBe("off");
  });

  it("potato: stub keeps the login rule without credentials, and is full with them", () => {
    expect(resolveServices(config({}, { potato: "stub" })).potato).toBe("stub");
    expect(resolveServices(config(POTATO, { potato: "stub" })).potato).toBe("full");
  });

  it("off wins over credentials", () => {
    expect(resolveServices(config({ ...POTATO, ...SUNSET }, { potato: "off", sunset: "off" }))).toMatchObject(
      {
        potato: "off",
        sunset: "off",
      },
    );
  });

  it("sunset: on without the account reports what is missing, so preflight can stop", () => {
    const result = resolveServices(config({}, { sunset: "on" }), () => false);
    expect(result.sunset).toBe("on");
    expect(result.missing).toEqual(["NPM_THERIXAI_USERNAME", "NPM_THERIXAI_PASSWORD"]);
  });

  it("sunset: on accepts a registry token already in ~/.npmrc", () => {
    const result = resolveServices(config({}, { sunset: "on" }), () => true);
    expect(result).toMatchObject({ sunset: "on", missing: [] });
  });

  it("rejects an unknown mode", () => {
    expect(() => FactoryConfigSchema.parse({ services: { sunset: "maybe" } })).toThrow();
  });
});
