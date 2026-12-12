import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Budgets } from "./budgets.js";
import { ModelsConfigError, parseModels, POOL_NAMES, singleModelSettings } from "./models.js";
import { openCodeConfig } from "./opencode-config.js";
import { pick } from "./pick.js";
import { Router } from "./router.js";
import type { RouterEvent } from "./usage.js";

const limits = { rpm: 1000, rpd: 100000, tpm: 10_000_000, maxPromptTokens: 128_000 };
const caps = { tools: true, vision: false, toolChoice: true, jsonMode: true };
const roster = {
  providers: {
    pa: { baseUrl: "https://a.example/v1", keyEnv: "GEMINI_API_KEY", ...limits },
    org: {
      baseUrl: "https://org.example",
      keyEnv: "ORGANISER_API_KEY",
      ...limits,
      api: { path: "/generate", response: { content: "output.text" } },
    },
  },
  models: [
    { id: "a1", provider: "pa", family: "fam1", context: 100_000, caps },
    { id: "a2", provider: "pa", family: "fam2", context: 100_000, caps },
  ],
  pools: Object.fromEntries(POOL_NAMES.map((name) => [name, ["a1@pa", "a2@pa"]])),
};
const singleEnv = {
  FACTORY_MODEL_MODE: "single",
  FACTORY_SINGLE_MODEL: "big-model-1@organiser",
  FACTORY_SINGLE_BASE_URL: "https://llm.organiser.example/v1",
};

describe("single-model mode: settings", () => {
  it("is off by default and with FACTORY_MODEL_MODE=multi", () => {
    expect(singleModelSettings({})).toBeUndefined();
    expect(singleModelSettings({ ...singleEnv, FACTORY_MODEL_MODE: "multi" })).toBeUndefined();
    expect(parseModels(roster, {}).single).toBeUndefined();
  });

  it("needs a model ref and refuses a bad mode or format", () => {
    expect(() => singleModelSettings({ FACTORY_MODEL_MODE: "single" })).toThrow(ModelsConfigError);
    expect(() => singleModelSettings({ FACTORY_MODEL_MODE: "solo" })).toThrow(ModelsConfigError);
    expect(() => singleModelSettings({ ...singleEnv, FACTORY_SINGLE_FORMAT: "xml" })).toThrow(
      ModelsConfigError,
    );
    expect(() => singleModelSettings({ ...singleEnv, FACTORY_SINGLE_MODEL: "no-provider" })).toThrow(
      ModelsConfigError,
    );
  });

  it("defaults: ORGANISER_API_KEY, same-family review on, mark-down off; FACTORY_SINGLE_API_KEY wins", () => {
    expect(singleModelSettings(singleEnv)).toMatchObject({
      keyEnv: "ORGANISER_API_KEY",
      format: "openai",
      allowSameFamilyReview: true,
      noMarkdown: true,
    });
    expect(
      singleModelSettings({ ...singleEnv, FACTORY_SINGLE_API_KEY: "x", FACTORY_SINGLE_NO_MARKDOWN: "0" }),
    ).toMatchObject({ keyEnv: "FACTORY_SINGLE_API_KEY", noMarkdown: false });
  });

  it("refuses an Anthropic model or endpoint", () => {
    expect(() => parseModels(roster, { ...singleEnv, FACTORY_SINGLE_MODEL: "claude-x@org" })).toThrow();
    expect(() =>
      parseModels(roster, { ...singleEnv, FACTORY_SINGLE_BASE_URL: "https://api.anthropic.com/v1" }),
    ).toThrow();
  });
});

describe("single-model mode: pool resolution", () => {
  it("puts the one model, with a provider built from env, in every pool", () => {
    const registry = parseModels(roster, singleEnv);
    for (const name of POOL_NAMES)
      expect(registry.pool(name).map((m) => m.ref)).toEqual(["big-model-1@organiser"]);
    expect([...registry.providers.keys()]).toEqual(["organiser"]);
    expect(registry.provider("organiser")).toMatchObject({
      baseUrl: "https://llm.organiser.example/v1",
      keyEnv: "ORGANISER_API_KEY",
    });
    expect(registry.provider("organiser").api).toBeUndefined();
    expect(registry.model("big-model-1@organiser").caps.tools).toBe(true);
  });

  it("reuses a provider and model already in models.yaml when no base URL is given", () => {
    const registry = parseModels(roster, { FACTORY_MODEL_MODE: "single", FACTORY_SINGLE_MODEL: "a2@pa" });
    expect(registry.pool("review-M").map((m) => m.ref)).toEqual(["a2@pa"]);
    expect(registry.model("a2@pa").family).toBe("fam2");
    expect(() =>
      parseModels(roster, { FACTORY_MODEL_MODE: "single", FACTORY_SINGLE_MODEL: "x@nope" }),
    ).toThrow(ModelsConfigError);
  });

  it("custom format keeps the provider's api block; it must exist", () => {
    const registry = parseModels(roster, {
      FACTORY_MODEL_MODE: "single",
      FACTORY_SINGLE_MODEL: "m1@org",
      FACTORY_SINGLE_FORMAT: "custom",
    });
    expect(registry.provider("org").api).toMatchObject({ path: "/generate" });
    expect(() =>
      parseModels(roster, {
        FACTORY_MODEL_MODE: "single",
        FACTORY_SINGLE_MODEL: "a1@pa",
        FACTORY_SINGLE_FORMAT: "custom",
      }),
    ).toThrow(ModelsConfigError);
  });

  it("takes defaults from a `single:` block in models.yaml, activated only by the env mode", () => {
    const withBlock = { ...roster, single: { model: "a1@pa" } };
    expect(parseModels(withBlock, {}).single).toBeUndefined();
    expect(
      parseModels(withBlock, { FACTORY_MODEL_MODE: "single" })
        .pool("fast")
        .map((m) => m.ref),
    ).toEqual(["a1@pa"]);
  });

  it("declares the env-built provider for the OpenCode coder", () => {
    const registry = parseModels(roster, singleEnv);
    const config = JSON.parse(openCodeConfig(registry, { ORGANISER_API_KEY: "k" }) ?? "{}") as {
      provider: Record<string, { options: { baseURL: string; apiKey: string } }>;
    };
    expect(config.provider["organiser"]?.options).toEqual({
      baseURL: "https://llm.organiser.example/v1",
      apiKey: "{env:ORGANISER_API_KEY}",
    });
  });
});

describe("single-model mode: family rule", () => {
  it("a reviewer may share the coder's family in single mode, not otherwise", () => {
    const single = parseModels(roster, singleEnv);
    const family = single.family("big-model-1@organiser");
    const budgets = new Budgets(new Map([...single.providers]));
    expect(pick(single, budgets, "review-M", { notFamily: family })?.ref).toBe("big-model-1@organiser");

    const strict = parseModels(roster, { ...singleEnv, FACTORY_SINGLE_ALLOW_SAME_FAMILY_REVIEW: "0" });
    expect(
      pick(strict, new Budgets(new Map([...strict.providers])), "review-M", { notFamily: family }),
    ).toBeNull();

    const multi = parseModels(roster, {});
    expect(
      pick(multi, new Budgets(new Map([...multi.providers])), "review-M", { notFamily: "fam1" })?.ref,
    ).toBe("a2@pa");
  });
});

describe("single-model mode: retries instead of mark-down", () => {
  function fakeRouter(replies: (number | string)[]) {
    const registry = parseModels(roster, singleEnv);
    const events: RouterEvent[] = [];
    const waits: number[] = [];
    let n = 0;
    const fetchImpl = (() => {
      const reply = replies[Math.min(n++, replies.length - 1)];
      if (typeof reply === "number") return Promise.resolve(new Response("busy", { status: reply }));
      return Promise.resolve(
        new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: reply } }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }) as typeof fetch;
    const router = new Router({
      registry,
      budgets: new Budgets(new Map([...registry.providers])),
      env: { ORGANISER_API_KEY: "k" },
      log: { call: () => undefined, event: (e) => events.push(e) },
      fetch: fetchImpl,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });
    return { router, events, waits, calls: () => n };
  }
  const base = {
    pool: "think-M",
    station: "build" as const,
    messages: [{ role: "user" as const, content: "hi" }],
  };

  it("retries the one model with backoff after a 5xx and a 429, and never marks it down", async () => {
    const { router, events, waits } = fakeRouter([500, 429, "done"]);
    const result = await router.call(base);
    expect(result.output).toBe("done");
    expect(waits).toEqual([2_000, 10_000]);
    expect(events.map((e) => e.type)).toEqual([
      "model.start",
      "model.retry",
      "model.start",
      "model.retry",
      "model.start",
    ]);
    expect(router.downModels()).toEqual([]);
  });

  it("keeps the JSON repair retry on the same model", async () => {
    const { router, calls } = fakeRouter(["not json", '{"ok":true}']);
    const result = await router.call({ ...base, schema: z.object({ ok: z.boolean() }) });
    expect(result.output).toEqual({ ok: true });
    expect(calls()).toBe(2);
  });
});
