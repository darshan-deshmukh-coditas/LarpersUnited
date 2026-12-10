// M02.T20 (live): the tool-call probe against the real roster passes on 3+ providers (spec §9).
// Needs the provider keys in .env. Skipped with a note when fewer than 3 providers have a key.
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/core/config.js";
import { Budgets } from "../../src/router/budgets.js";
import { loadModels } from "../../src/router/models.js";
import { probeModels } from "../../src/router/probe.js";
import { Router } from "../../src/router/router.js";
import { MemoryLog } from "../support/router-fixture.js";
import { loadFactoryEnv } from "../support/env.js";

loadFactoryEnv();
const registry = loadModels();
const env = loadConfig().env as Record<string, string | undefined>;
const providersWithKeys = [...registry.providers.values()].filter((p) => env[p.keyEnv]);

describe.skipIf(providersWithKeys.length < 3)("live probe (M02.T20)", () => {
  it("passes the tool-call probe on 3+ providers", async () => {
    const router = new Router({
      registry,
      budgets: new Budgets(new Map([...registry.providers].map(([name, p]) => [name, p]))),
      log: new MemoryLog(),
      env,
      timeoutMs: 60_000,
    });
    const rows = await probeModels(router, { timeoutMs: 60_000 });
    console.table(rows.map(({ model, status, ms, detail }) => ({ model, status, ms, detail })));
    const healthyProviders = new Set(
      rows.filter((row) => row.status === "healthy").map((row) => row.provider),
    );
    expect(healthyProviders.size).toBeGreaterThanOrEqual(3);
  });
});
