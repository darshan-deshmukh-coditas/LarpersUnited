// M14.T20 (live): preflight's `probeModels()` passes on the organizer's model list (the day's
// models.yaml): every pool keeps at least one healthy tool-calling model. Needs the provider keys in
// .env; skipped when none is set. Prints the models that failed the probe, for M14.10's notes.
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/core/config.js";
import { unhealthyPools } from "../../src/orchestrator/preflight.js";
import { Budgets } from "../../src/router/budgets.js";
import { loadModels } from "../../src/router/models.js";
import { probeModels } from "../../src/router/probe.js";
import { Router } from "../../src/router/router.js";
import { loadFactoryEnv } from "../support/env.js";
import { MemoryLog } from "../support/router-fixture.js";

loadFactoryEnv();
const registry = loadModels(); // also the Anthropic assert: throws on a forbidden endpoint
const env = loadConfig().env as Record<string, string | undefined>;
const withKeys = [...registry.providers.values()].filter((p) => env[p.keyEnv]);

describe.skipIf(withKeys.length === 0)("live preflight probe (M14.T20)", () => {
  it("every pool keeps a healthy tool-calling model", async () => {
    const router = new Router({
      registry,
      budgets: new Budgets(new Map([...registry.providers].map(([name, p]) => [name, p]))),
      log: new MemoryLog(),
      env,
      timeoutMs: 60_000,
    });
    const rows = await probeModels(router, { timeoutMs: 60_000 });
    const dropped = rows.filter((r) => r.status !== "healthy");
    console.table(dropped.map(({ model, status, detail }) => ({ model, status, detail })));
    expect(unhealthyPools(registry, rows)).toEqual([]);
  });
});
