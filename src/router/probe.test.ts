import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RunStore } from "../core/run-store.js";
import { startFakeLlm, type FakeLlm } from "../../test/support/fake-llm.js";
import { makeRouter } from "../../test/support/router-fixture.js";
import { ForbiddenProvider, parseModels } from "./models.js";
import { probeModels } from "./probe.js";
import { Router } from "./router.js";
import { Budgets } from "./budgets.js";
import { MemoryLog } from "../../test/support/router-fixture.js";

let llm: FakeLlm;
beforeEach(async () => {
  llm = await startFakeLlm();
});
afterEach(async () => {
  await llm.stop();
});

const ping = { toolCalls: [{ name: "ping", arguments: { ok: true } }] };

describe("probeModels (M02.T16)", () => {
  it("marks a model healthy only if it calls ping with {ok: true}", async () => {
    const { router } = makeRouter(llm);
    llm
      .script("a1", ping)
      .script("b1", { content: "pong" }) // text only
      .script("c1", { toolCalls: [{ name: "ping", arguments: { ok: false } }] })
      .script("f1", { fault: "500" });
    const rows = await probeModels(router);
    const status = Object.fromEntries(rows.map((row) => [row.model, row.status]));
    expect(status).toEqual({
      "a1@pa": "healthy",
      "b1@pb": "no tool-calling",
      "c1@pc": "no tool-calling",
      "f1@pf": "down",
    });
    expect(rows.find((row) => row.model === "b1@pb")?.detail).toBe("answered in text");
    const sent = llm.requestsFor("a1")[0]?.body;
    expect(JSON.stringify(sent?.["tools"])).toContain("ping");
    expect(sent?.["tool_choice"]).toBeDefined();
  });

  it("drops unhealthy models from their pools for the run", async () => {
    const { router } = makeRouter(llm);
    llm.script("a1", { content: "text only" }).script("b1", ping).script("c1", ping).script("f1", ping);
    await probeModels(router);
    expect(router.isHealthy("a1@pa")).toBe(false);
    expect(router.pick("think-M")?.ref).toBe("b1@pb");
  });

  it("writes logs/probe.json", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "probe-"));
    try {
      const store = RunStore.create(dir);
      const { router } = makeRouter(llm);
      llm.script("a1", ping).script("b1", ping).script("c1", ping).script("f1", ping);
      await probeModels(router, { store });
      const table = JSON.parse(readFileSync(path.join(store.dir, "logs", "probe.json"), "utf8")) as {
        status: string;
      }[];
      expect(table).toHaveLength(4);
      expect(table.every((row) => row.status === "healthy")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("marks a model with no API key as down without calling it", async () => {
    const { router } = makeRouter(llm, {
      env: { NVIDIA_API_KEY: "k-b-value", GROQ_API_KEY: "k-f-value", OPENROUTER_API_KEY: "k-c-value" },
    });
    const rows = await probeModels(router);
    expect(rows.find((row) => row.model === "a1@pa")).toMatchObject({
      status: "down",
      detail: "no API key set",
    });
    expect(llm.requestsFor("a1")).toHaveLength(0);
  });

  it("probes a model whose caps say no tools with a plain text probe", async () => {
    const registry = parseModels({
      providers: {
        p: {
          baseUrl: llm.baseUrl,
          keyEnv: "GROQ_API_KEY",
          rpm: 100,
          rpd: 100,
          tpm: 100000,
          maxPromptTokens: 100000,
        },
      },
      models: [{ id: "plain", provider: "p", family: "f", context: 8000 }],
      pools: Object.fromEntries(
        ["think-L", "think-M", "code-S", "review-M", "vision", "fast"].map((n) => [n, ["plain@p"]]),
      ),
    });
    const router = new Router({
      registry,
      budgets: new Budgets(new Map([["p", registry.provider("p")]])),
      log: new MemoryLog(),
      env: { GROQ_API_KEY: "k-value" },
    });
    llm.script("plain", { content: "ok" });
    const rows = await probeModels(router);
    expect(rows[0]).toMatchObject({ status: "healthy", toolCall: null });
    expect(llm.requestsFor("plain")[0]?.body["tools"]).toBeUndefined();
  });
});

describe("anonymous providers (OpenCode Zen's free models)", () => {
  const anonymousA = (router: ReturnType<typeof makeRouter>["router"]): void => {
    (router.registry.providers.get("pa") as { anonymous?: boolean }).anonymous = true;
  };

  it("counts as keyed without a key, can be picked, and is not probed over HTTP", async () => {
    const { router } = makeRouter(llm, { env: { NVIDIA_API_KEY: "k-b-value" } });
    anonymousA(router);
    expect(router.hasKey("a1@pa")).toBe(true);
    expect(router.hasEnvKey("a1@pa")).toBe(false);
    expect(router.hasKey("c1@pc")).toBe(false); // an ordinary provider still needs its key
    expect(router.pick("code-S")?.ref).toBe("a1@pa");

    const rows = await probeModels(router);
    expect(rows.find((row) => row.model === "a1@pa")).toMatchObject({
      status: "healthy",
      toolCall: null,
      ms: 0,
      detail: expect.stringContaining("anonymous") as string,
    });
    expect(llm.requestsFor("a1")).toHaveLength(0);
  });

  it("is probed normally once a real key is set", async () => {
    const { router } = makeRouter(llm);
    anonymousA(router);
    llm.script("a1", ping);
    const rows = await probeModels(router);
    expect(rows.find((row) => row.model === "a1@pa")?.status).toBe("healthy");
    expect(llm.requestsFor("a1")).toHaveLength(1);
  });
});

describe("Anthropic assertion (M02.T17)", () => {
  it("fails the run if any configured endpoint is Anthropic", async () => {
    const { router } = makeRouter(llm);
    // A registry that was built unchecked (as a bug or a hand edit might) is caught by the probe.
    (router.registry.providers.get("pa") as { baseUrl: string }).baseUrl = "https://api.anthropic.com/v1";
    await expect(probeModels(router)).rejects.toBeInstanceOf(ForbiddenProvider);
    expect(llm.requests).toHaveLength(0);
  });
});
