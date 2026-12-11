// M07.T25 (live): with real think-L / think-M models, items-filter.md gives a valid SPEC.md and a card set that
// passes planChecker. Needs provider keys in .env; skipped with fewer than 2 providers that have a key.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createPlanStation } from "../../src/agents/plan.js";
import { checkPlan } from "../../src/agents/plan-checker.js";
import { repoSummary } from "../../src/agents/repo-view.js";
import { checkVerbatim, parseSpecMd, uncoveredSentences } from "../../src/agents/spec-doc.js";
import { createSpecStation } from "../../src/agents/spec.js";
import { loadConfig, type Config } from "../../src/core/config.js";
import { RunStore } from "../../src/core/run-store.js";
import { CardSchema, type Card } from "../../src/core/schemas.js";
import { resolveServices } from "../../src/core/services.js";
import { systemClock } from "../../src/core/station.js";
import { Budgets, DEFAULT_BUDGETS_FILE } from "../../src/router/budgets.js";
import { loadModels } from "../../src/router/models.js";
import { Router } from "../../src/router/router.js";
import { UsageLog } from "../../src/router/usage.js";
import { EventLog } from "../../src/status/events.js";
import { loadFactoryEnv } from "../support/env.js";
import { problemText } from "../support/manager-fixture.js";
import { tmpRepo } from "../support/tmp-repo.js";

loadFactoryEnv();
const registry = loadModels();
const base = loadConfig();
const env = base.env as Record<string, string | undefined>;
const providersWithKeys = [...registry.providers.values()].filter((p) => env[p.keyEnv]);

describe.skipIf(providersWithKeys.length < 2)("live manager agents (M07.T25)", () => {
  const cleanups: (() => Promise<void> | void)[] = [];
  afterAll(async () => {
    for (const fn of cleanups.reverse()) await fn();
  });

  it("items-filter.md gives a valid SPEC.md and cards that pass planChecker", async () => {
    const repo = await tmpRepo("sample-app", { deps: "none" });
    cleanups.push(() => repo.cleanup());
    const store = RunStore.create(repo.dir);
    const events = EventLog.open(store.eventsFile);
    cleanups.push(() => {
      events.close();
    });
    const problem = problemText("items-filter");
    store.writeText("PROBLEM.md", problem);

    const router = new Router({
      registry,
      budgets: new Budgets(new Map([...registry.providers].map(([name, p]) => [name, p])), {
        file: DEFAULT_BUDGETS_FILE,
      }),
      log: new UsageLog(store, events),
      env,
      timeoutMs: 120_000,
    });
    // Sunset and Potato off: the sample app has neither.
    const config: Config = {
      ...base,
      factory: { ...base.factory, services: { potato: "off", sunset: "off" } },
    };
    const ctx = { store, events, config, clock: systemClock };

    const spec = await createSpecStation({ router, repoSummary }).run(ctx);
    expect(spec.ok, spec.note).toBe(true);
    const specDoc = parseSpecMd(readFileSync(path.join(store.dir, "SPEC.md"), "utf8"));
    expect(checkVerbatim(problem, specDoc.criteria)).toEqual([]);
    expect(uncoveredSentences(problem, specDoc.criteria)).toEqual([]);
    expect(specDoc.assumptions.join("\n")).toMatch(/Change type/);

    const plan = await createPlanStation({ router }).run(ctx);
    expect(plan.ok, plan.note).toBe(true);

    const dir = path.join(store.dir, "cards");
    const { readdirSync } = await import("node:fs");
    const cards = readdirSync(dir).map(
      (name) => JSON.parse(readFileSync(path.join(dir, name), "utf8")) as Card,
    );
    for (const card of cards) expect(CardSchema.safeParse(card).success).toBe(true);
    expect(
      checkPlan(cards, specDoc, {
        budgetTokens: Math.floor(router.poolContext("code-S") * 0.6),
        services: resolveServices(config),
      }),
    ).toEqual([]);
  }, 600_000);
});
