import { describe, expect, it } from "vitest";
import { loadModels } from "./models.js";
import { openCodeConfig } from "./opencode-config.js";

const registry = loadModels();
const parse = (text: string | undefined) =>
  JSON.parse(text ?? "null") as {
    provider: Record<string, { options: { apiKey: string }; models: Record<string, unknown> }>;
  };

describe("openCodeConfig", () => {
  it("declares each keyed coder provider with its coder models, and names the key by reference", () => {
    const text = openCodeConfig(registry, { NVIDIA_API_KEY: "nvapi-secret-value" });
    const config = parse(text);
    expect(Object.keys(config.provider)).toEqual(["nvidia"]);
    expect(Object.keys(config.provider["nvidia"]?.models ?? {})).toEqual(
      expect.arrayContaining(["z-ai/glm-5.3-flash", "moonshotai/kimi-k3.1-pro"]),
    );
    expect(config.provider["nvidia"]?.options.apiKey).toBe("{env:NVIDIA_API_KEY}");
    expect(text).not.toContain("nvapi-secret-value");
  });

  it("leaves out providers without a key, and OpenCode's own provider", () => {
    const config = parse(openCodeConfig(registry, { NVIDIA_API_KEY: "k", OPENCODE_API_KEY: "z" }));
    expect(Object.keys(config.provider)).toEqual(["nvidia"]); // no groq or zai key, and Zen is built in
  });

  it("pins OpenCode's hidden title helper to the Zen free model, so a session does not hang on a slow provider", () => {
    const config = JSON.parse(openCodeConfig(registry, { NVIDIA_API_KEY: "k" }) ?? "null") as {
      small_model?: string;
    };
    expect(config.small_model).toBe("opencode/deepseek-v4.1-flash-free");
  });

  it("falls back to the first declared coder model when no built-in model can run", () => {
    const noZen = loadModels();
    (noZen.provider("opencode-zen") as { anonymous?: boolean }).anonymous = false;
    const config = JSON.parse(openCodeConfig(noZen, { NVIDIA_API_KEY: "k" }) ?? "null") as {
      small_model?: string;
    };
    expect(config.small_model).toMatch(/^nvidia\//);
  });

  it("leaves out a provider with a custom request format, which OpenCode cannot speak", () => {
    const custom = loadModels();
    (custom.provider("nvidia") as { api?: unknown }).api = { path: "/generate" };
    expect(openCodeConfig(custom, { NVIDIA_API_KEY: "k" })).toBeUndefined();
  });

  it("returns nothing when no coder model needs a config", () => {
    expect(openCodeConfig(registry, {})).toBeUndefined();
    expect(openCodeConfig(registry, { OPENCODE_API_KEY: "z" })).toBeUndefined();
  });
});
