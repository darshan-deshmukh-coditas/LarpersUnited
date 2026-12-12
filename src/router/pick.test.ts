import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { Budgets, type Limits } from "./budgets.js";
import { DEFAULT_MODELS_FILE, parseModels, type ModelRegistry } from "./models.js";
import { pick } from "./pick.js";

function setup(): { registry: ModelRegistry; budgets: Budgets; spendAll: (provider: string) => void } {
  const registry = parseModels(parse(readFileSync(DEFAULT_MODELS_FILE, "utf8")));
  const limits = new Map<string, Limits>([...registry.providers].map(([name, p]) => [name, p]));
  const budgets = new Budgets(limits);
  const spendAll = (provider: string): void => {
    const rpm = registry.provider(provider).rpm;
    for (let i = 0; i < rpm; i++) budgets.spend(provider, 0);
  };
  return { registry, budgets, spendAll };
}

describe("pick", () => {
  it("returns the first model with budget left, and skips an exhausted provider (M02.T05)", () => {
    const { registry, budgets, spendAll } = setup();
    expect(pick(registry, budgets, "think-M")?.ref).toBe("moonshotai/kimi-k3.1-pro@nvidia");
    spendAll("nvidia");
    expect(pick(registry, budgets, "think-M")?.ref).toBe("gemini-3.8-flash@google");
    spendAll("google");
    expect(pick(registry, budgets, "think-M")?.ref).toBe("nvidia/nemotron-3-ultra-550b-a55b:free@openrouter");
    spendAll("openrouter");
    expect(pick(registry, budgets, "think-M")).toBeNull();
  });

  it("never returns a banned family, and returns null when only that family has budget (M02.T06)", () => {
    const { registry, budgets, spendAll } = setup();
    expect(pick(registry, budgets, "think-M", { notFamily: "kimi" })?.ref).toBe("z-ai/glm-5.3-flash@nvidia");
    expect(pick(registry, budgets, "think-M", { notFamily: ["kimi", "glm"] })?.ref).toBe(
      "gemini-3.8-flash@google",
    );
    // the author's fallbacks, in order, none from a banned family; null once every other provider is spent
    spendAll("google");
    expect(pick(registry, budgets, "think-M", { notFamily: ["kimi", "glm"] })?.ref).toBe(
      "mistralai/mistral-large-4-1t-a52b@nvidia",
    );
    spendAll("nvidia");
    expect(pick(registry, budgets, "think-M", { notFamily: ["kimi", "glm"] })?.ref).toBe(
      "nvidia/nemotron-3-ultra-550b-a55b:free@openrouter",
    );
    spendAll("openrouter");
    expect(pick(registry, budgets, "think-M", { notFamily: ["kimi", "glm"] })).toBeNull();
    // review-M: ban the coder's family and the rest of the pool is chosen
    expect(pick(registry, budgets, "review-M", { notFamily: "mistral" })?.family).not.toBe("mistral");
  });

  it("returns only models whose caps include every need (M02.T07)", () => {
    const { registry, budgets } = setup();
    expect(pick(registry, budgets, "fast", { needs: ["tools"] })?.ref).toBe("openai/gpt-oss-20b@groq");
    expect(pick(registry, budgets, "think-L", { needs: ["vision"] })?.ref).toBe("gemini-4-hydrogen@google");
    expect(pick(registry, budgets, "code-S", { needs: ["vision"] })).toBeNull();
  });

  it("skips a model when the prompt is over the provider's maxPromptTokens or remaining TPM (M02.T08)", () => {
    const { registry, budgets } = setup();
    // Groq has an 8K TPM cap: a 7K prompt skips it, a 3K one fits.
    expect(pick(registry, budgets, "review-M", { notFamily: "mistral", estTokens: 3000 })?.provider).toBe(
      "groq",
    );
    expect(pick(registry, budgets, "review-M", { notFamily: "mistral", estTokens: 7000 })?.provider).toBe(
      "openrouter",
    );
    // remaining TPM: spend most of Groq's minute, then a 3K prompt no longer fits
    budgets.spend("groq", 6000);
    expect(pick(registry, budgets, "review-M", { notFamily: "mistral", estTokens: 3000 })?.provider).toBe(
      "openrouter",
    );
  });

  it("skips excluded refs", () => {
    const { registry, budgets } = setup();
    const first = pick(registry, budgets, "fast");
    const next = pick(registry, budgets, "fast", { exclude: new Set([first?.ref ?? ""]) });
    expect(next?.ref).not.toBe(first?.ref);
  });
});
