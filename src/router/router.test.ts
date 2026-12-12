import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { startFakeLlm, type FakeLlm } from "../../test/support/fake-llm.js";
import { makeRouter } from "../../test/support/router-fixture.js";
import { NoModelAvailable, SchemaError } from "./router.js";

let llm: FakeLlm;
beforeEach(async () => {
  llm = await startFakeLlm();
});
afterEach(async () => {
  await llm.stop();
});

const messages = [{ role: "user" as const, content: "hello" }];
const base = { pool: "think-M", station: "build" as const, cardId: "C1", messages };

describe("call with fallback", () => {
  it("answers from the first model and reports model, family and usage", async () => {
    const { router } = makeRouter(llm);
    llm.script("a1", { content: "hi", usage: { prompt_tokens: 12, completion_tokens: 4 } });
    const result = await router.call(base);
    expect(result).toMatchObject({ output: "hi", model: "a1@pa", family: "fam1" });
    expect(result.usage).toMatchObject({ tokensIn: 12, tokensOut: 4 });
    expect(result.usage.ms).toBeGreaterThanOrEqual(0);
    expect(llm.requestsFor("a1")[0]?.headers["authorization"]).toBe("Bearer key-a-secret-value");
  });

  it("emits model.start before each call, naming the model and the pool", async () => {
    const { router, log } = makeRouter(llm);
    llm.script("a1", { fault: "429" }).script("b1", { content: "from b" });
    await router.call(base);
    expect(log.starts.map((e) => e.data)).toEqual([
      { model: "a1@pa", provider: "pa", pool: "think-M" },
      { model: "b1@pb", provider: "pb", pool: "think-M" },
    ]);
    expect(log.starts[0]).toMatchObject({ type: "model.start", station: "build", cardId: "C1" });
  });

  it("M02.T10: a 429 falls through to the next model with model.429 and model.fallback events", async () => {
    const { router, log } = makeRouter(llm);
    llm.script("a1", { fault: "429" }).script("b1", { content: "from b" });
    const result = await router.call(base);
    expect(result.model).toBe("b1@pb");
    expect(log.types()).toEqual(["model.429", "model.fallback"]);
    expect(log.events[1]?.data).toMatchObject({ from: "a1@pa", to: "b1@pb", reason: "rate" });
    expect(log.calls.map((c) => c.status)).toEqual(["rate", "ok"]);
  });

  it("holds a provider that answered 429 back for later calls", async () => {
    const { router } = makeRouter(llm);
    llm.script("a1", { fault: "429" });
    await router.call(base);
    await router.call(base);
    expect(llm.requestsFor("a1")).toHaveLength(1);
  });

  it("M02.T11: a 5xx and a timeout each fall through, without sleeping", async () => {
    const { router, log } = makeRouter(llm, { timeoutMs: 300 });
    llm.script("a1", { fault: "500" }).script("b1", { fault: "timeout" }).script("c1", { content: "from c" });
    const started = Date.now();
    const result = await router.call(base);
    expect(result.model).toBe("c1@pc");
    expect(Date.now() - started).toBeLessThan(300 + 500);
    expect(log.calls.map((c) => c.status)).toEqual(["server", "timeout", "ok"]);
    expect(log.types()).toEqual(["model.down", "model.fallback", "model.down", "model.fallback"]);
  });

  it("treats a malformed provider reply as a server error and moves on", async () => {
    const { router } = makeRouter(llm);
    llm.script("a1", { fault: "malformed" }).script("b1", { content: "ok b" });
    expect((await router.call(base)).model).toBe("b1@pb");
  });

  it("M02.T14: throws NoModelAvailable when every model fails", async () => {
    const { router } = makeRouter(llm);
    llm.script("a1", { fault: "500" }).script("b1", { fault: "429" }).script("c1", { fault: "500" });
    const error = await router.call(base).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NoModelAvailable);
    expect((error as NoModelAvailable).failures).toHaveLength(3);
  });

  it("M02.T14: throws NoModelAvailable when every provider is out of budget", async () => {
    const { router, budgets } = makeRouter(llm);
    for (const provider of ["pa", "pb", "pc"]) budgets.cooldown(provider, 60_000);
    await expect(router.call(base)).rejects.toBeInstanceOf(NoModelAvailable);
    expect(llm.requests).toHaveLength(0);
  });

  it("skips models whose provider has no key", async () => {
    const { router } = makeRouter(llm, { env: { NVIDIA_API_KEY: "k-b-value" } });
    expect((await router.call(base)).model).toBe("b1@pb");
    expect(llm.requestsFor("a1")).toHaveLength(0);
  });

  it("never picks the banned family", async () => {
    const { router } = makeRouter(llm);
    expect((await router.call({ ...base, notFamily: "fam1" })).family).toBe("fam2");
  });

  it("strips parameters the model's caps lack, and keeps the rest", async () => {
    const { router } = makeRouter(llm);
    await router.call({ ...base, params: { temperature: 0.1, tools: [{ type: "function" }] } });
    const body = llm.requestsFor("a1")[0]?.body;
    expect(body?.["temperature"]).toBe(0.1);
    expect(body?.["tools"]).toBeDefined(); // a1 has tools
  });

  it("returns tool calls", async () => {
    const { router } = makeRouter(llm);
    llm.script("a1", { toolCalls: [{ name: "ping", arguments: { ok: true } }] });
    const result = await router.call(base);
    expect(result.toolCalls).toEqual([{ name: "ping", arguments: '{"ok":true}' }]);
  });

  it("picks a vision model when a message carries an image", async () => {
    const { router } = makeRouter(llm);
    const image = [
      {
        role: "user" as const,
        content: [
          { type: "text", text: "look" },
          { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
        ],
      },
    ];
    expect((await router.call({ ...base, messages: image })).model).toBe("a1@pa");
  });
});

describe("pool helpers", () => {
  it("family() and poolContext() use the smallest context among healthy models", () => {
    const { router } = makeRouter(llm);
    expect(router.family("b1")).toBe("fam2");
    expect(router.poolContext("think-M")).toBe(64_000);
    router.markUnhealthy("b1@pb");
    expect(router.poolContext("think-M")).toBe(100_000);
    expect(router.isHealthy("b1@pb")).toBe(false);
  });

  it("an unhealthy model is never picked", () => {
    const { router } = makeRouter(llm);
    router.markUnhealthy("a1@pa");
    expect(router.pick("think-M")?.ref).toBe("b1@pb");
  });
});

describe("call with a schema", () => {
  const Schema = z.object({ name: z.string(), n: z.number() });

  it("M02.T12: valid JSON returns typed output, code fences stripped", async () => {
    const { router } = makeRouter(llm);
    llm.script("a1", { content: '```json\n{"name":"x","n":3}\n```' });
    const result = await router.call({ ...base, schema: Schema });
    expect(result.output).toEqual({ name: "x", n: 3 });
    expect(llm.requestsFor("f1")).toHaveLength(0);
  });

  it("M02.T12: malformed JSON gets exactly one repair call on the fast pool", async () => {
    const { router, log } = makeRouter(llm);
    llm.script("a1", { content: '{"name": "x", "n": ' }).script("f1", { content: '{"name":"x","n":3}' });
    const result = await router.call({ ...base, schema: Schema });
    expect(result.output).toEqual({ name: "x", n: 3 });
    expect(result.model).toBe("a1@pa");
    expect(llm.requestsFor("f1")).toHaveLength(1);
    const repair = JSON.stringify(llm.requestsFor("f1")[0]?.body["messages"]);
    expect(repair).toContain('{\\"name\\": \\"x\\", \\"n\\": ');
    expect(log.calls.map((c) => c.model)).toEqual(["a1@pa", "f1@pf"]);
    expect(result.usage.tokensIn).toBe(20);
  });

  it("M02.T12: wrong types are repaired too", async () => {
    const { router } = makeRouter(llm);
    llm.script("a1", { content: '{"name":"x","n":"three"}' }).script("f1", { content: '{"name":"x","n":3}' });
    expect((await router.call({ ...base, schema: Schema })).output).toEqual({ name: "x", n: 3 });
    expect(JSON.stringify(llm.requestsFor("f1")[0]?.body["messages"])).toContain("n:");
  });

  it("M02.T13: still invalid after the repair throws SchemaError with the raw output", async () => {
    const { router } = makeRouter(llm, { schemaModels: 1 });
    llm.script("a1", { content: "not json" }).script("f1", { content: "still {not json" });
    const error = await router.call({ ...base, schema: Schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaError);
    expect((error as SchemaError).raw).toBe("still {not json");
    expect(llm.requestsFor("f1")).toHaveLength(1);
  });

  it("throws SchemaError when the fast pool is unavailable", async () => {
    const { router, budgets } = makeRouter(llm, { schemaModels: 1 });
    budgets.cooldown("pf", 60_000);
    llm.script("a1", { content: "nope" });
    const error = await router.call({ ...base, schema: Schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaError);
    expect((error as SchemaError).raw).toBe("nope");
  });
});

describe("fast failover (hackathon)", () => {
  const Schema = z.object({ name: z.string(), n: z.number() });

  it("a model that answered 5xx is skipped by the next calls, then tried again after downMs", async () => {
    let clock = 1_000_000;
    const { router, log } = makeRouter(llm, { downMs: 60_000, now: () => clock });
    llm.script("a1", { fault: "500" });
    expect((await router.call(base)).model).toBe("b1@pb");
    expect(router.downModels()).toEqual(["a1@pa"]);
    expect((await router.call(base)).model).toBe("b1@pb");
    expect(llm.requestsFor("a1")).toHaveLength(1);
    expect(log.types()).toContain("model.down");
    clock += 61_000;
    expect(router.downModels()).toEqual([]);
    expect((await router.call(base)).model).toBe("a1@pa");
  });

  it("a down model is still used when nothing else is left", async () => {
    const { router, budgets } = makeRouter(llm);
    llm.script("a1", { fault: "500" });
    await router.call(base);
    budgets.cooldown("pb", 60_000);
    budgets.cooldown("pc", 60_000);
    expect((await router.call(base)).model).toBe("a1@pa");
  });

  it("waits only failoverTimeoutMs while another model is left, the full timeout on the last one", async () => {
    const { router, log } = makeRouter(llm, { timeoutMs: 2000, failoverTimeoutMs: 150 });
    llm.script("a1", { delayMs: 600, content: "late a" }).script("b1", { delayMs: 600, content: "late b" });
    llm.script("c1", { delayMs: 400, content: "slow but fine" });
    const started = Date.now();
    const result = await router.call(base);
    expect(result.model).toBe("c1@pc");
    expect(result.output).toBe("slow but fine");
    expect(log.calls.map((c) => c.status)).toEqual(["timeout", "timeout", "ok"]);
    expect(Date.now() - started).toBeLessThan(150 * 2 + 400 + 800);
  });

  it("output still invalid after the repair goes to the next model; the bad reply is kept", async () => {
    const { router, log } = makeRouter(llm);
    llm
      .script("a1", { content: "not json" })
      .script("f1", { content: "still not json" }, { content: '{"name":"b","n":2}' });
    llm.script("b1", { content: '{"name":"b","n":2' });
    const result = await router.call({ ...base, schema: Schema });
    expect(result.output).toEqual({ name: "b", n: 2 });
    expect(result.model).toBe("b1@pb");
    expect(log.types()).toContain("model.next_after_invalid");
    expect(log.raws.map((r) => r.text)).toEqual(["not json", '{"name":"b","n":2']);
  });

  it("gives up with SchemaError after schemaModels models", async () => {
    const { router } = makeRouter(llm, { schemaModels: 2 });
    llm
      .script("a1", { content: "x" })
      .script("b1", { content: "y" })
      .script("f1", { content: "z" }, { content: "w" });
    const error = await router.call({ ...base, schema: Schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaError);
    expect(llm.requestsFor("c1")).toHaveLength(0);
  });
});
