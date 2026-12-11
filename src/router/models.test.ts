import { describe, expect, it } from "vitest";
import { ForbiddenProvider, loadModels, parseModels, POOL_NAMES } from "./models.js";
import { parse } from "yaml";
import { readFileSync } from "node:fs";
import { DEFAULT_MODELS_FILE } from "./models.js";

function sample(): Record<string, unknown> {
  return parse(readFileSync(DEFAULT_MODELS_FILE, "utf8")) as Record<string, unknown>;
}

describe("loadModels (M02.T01)", () => {
  const registry = loadModels();

  it("exposes the six pools in order", () => {
    expect([...registry.pools.keys()].sort()).toEqual([...POOL_NAMES].sort());
    expect(registry.pool("code-S").map((m) => m.ref)[0]).toBe("deepseek-v4.1-flash-free@opencode-zen");
  });

  it("exposes providers, families and caps", () => {
    expect(registry.provider("groq").tpm).toBe(8000);
    expect(registry.provider("google").keyEnv).toBe("GEMINI_API_KEY");
    expect(registry.family("openai/gpt-oss-120b")).toBe("gpt-oss");
    expect(registry.family("moonshotai/kimi-k3.1-pro@nvidia")).toBe("kimi");
    expect(registry.model("gemini-3.8-flash").caps.vision).toBe(true);
    expect(registry.model("gemma-4-31b-it@google").caps.tools).toBe(false);
    expect(registry.rules.on_429).toBe("next-in-pool");
  });

  it("rejects an unknown model reference and an ambiguous bare id", () => {
    expect(() => registry.family("nope")).toThrow(/Unknown model/);
  });

  it("rejects a pool that lists an unlisted model", () => {
    const raw = sample();
    (raw["pools"] as Record<string, string[]>)["fast"] = ["ghost@groq"];
    expect(() => parseModels(raw)).toThrow(/not under models/);
  });

  it("rejects a model naming an unknown provider", () => {
    const raw = sample();
    (raw["models"] as Record<string, unknown>[]).push({
      id: "x",
      provider: "nowhere",
      family: "x",
      context: 1000,
    });
    expect(() => parseModels(raw)).toThrow(/unknown provider/);
  });
});

describe("Anthropic guard (M02.T02)", () => {
  it("refuses a provider whose base URL is api.anthropic.com", () => {
    const raw = sample();
    (raw["providers"] as Record<string, unknown>)["sneaky"] = {
      baseUrl: "https://api.anthropic.com/v1",
      keyEnv: "ZAI_API_KEY",
      rpm: 1,
      rpd: 1,
      tpm: 1,
      maxPromptTokens: 1,
    };
    expect(() => parseModels(raw)).toThrow(ForbiddenProvider);
  });

  it.each(["claude-3-5", "some-opus-model", "Sonnet-9", "haiku"])("refuses model id %s", (id) => {
    const raw = sample();
    (raw["models"] as Record<string, unknown>[]).push({
      id,
      provider: "groq",
      family: "other",
      context: 1000,
    });
    expect(() => parseModels(raw)).toThrow(ForbiddenProvider);
  });

  it("refuses an Anthropic pool entry", () => {
    const raw = sample();
    (raw["pools"] as Record<string, string[]>)["fast"] = ["claude-x@groq"];
    expect(() => parseModels(raw)).toThrow(ForbiddenProvider);
  });
});
