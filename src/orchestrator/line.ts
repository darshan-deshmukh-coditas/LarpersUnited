/**
 * The production wiring of the line (M14.09): real M02, M03, M07 and M08 code, and the stubs for
 * the modules not merged yet (STUB(M10) context, STUB(M11) reviewers, STUB(M12) release,
 * STUB(M13) status). `factory run` and `factory resume` use it; tests build their own `LineDeps`.
 */
import { createFixer } from "../agents/fixer.js";
import { createPlanStation } from "../agents/plan.js";
import { repoSummary } from "../agents/repo-view.js";
import { createSpecStation } from "../agents/spec.js";
import { createTestAuthorStation } from "../agents/test-author/station.js";
import type { Config } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import { resolveServices } from "../core/services.js";
import type { Station } from "../core/station.js";
import { Budgets } from "../router/budgets.js";
import { loadModels } from "../router/models.js";
import { Router } from "../router/router.js";
import { UsageLog } from "../router/usage.js";
import type { EventLog } from "../status/events.js";
import { attemptShare } from "./ceilings.js";
import { runCard } from "./card-loop.js";
import { readBaseline } from "./line-baseline.js";
import { createIntegrationStation } from "./integration.js";
import { createPreflightStation } from "./preflight.js";
import { buildStationList, type LineStation } from "./stations.js";
import { createAcceptanceStation, installReviewer } from "./stubs/m11-reviewers.js";
import { createDeployStation, createMergeGate, createWatchStation } from "./stubs/m12-release.js";
import { writeRunReport } from "./stubs/m13-status.js";

export function makeRouter(store: RunStore, events: EventLog, config: Config): Router {
  const registry = loadModels();
  const budgets = new Budgets(new Map([...registry.providers].map(([name, p]) => [name, p])));
  return new Router({ registry, budgets, log: new UsageLog(store, events), env: config.env });
}

/** The real station list for one run. */
export function defaultLine(store: RunStore, events: EventLog, config: Config): LineStation[] {
  const cfg = config.factory;
  let router: Router | undefined;
  const getRouter = () => (router ??= makeRouter(store, events, config));
  const lazy = <T extends Station>(make: () => T, name: T["name"]): Station => {
    let made: T | undefined;
    return { name, run: (ctx) => (made ??= make()).run(ctx) };
  };
  const fixer = () => createFixer({ router: getRouter(), store, budgetTokens: cfg.card.maxTokens });
  const services = resolveServices(config);
  return buildStationList(cfg, {
    preflight: createPreflightStation({ router: getRouter }),
    spec: lazy(() => createSpecStation({ router: getRouter(), repoSummary }), "specify"),
    sealedTests: lazy(() => createTestAuthorStation({ router: getRouter() }), "test"),
    plan: lazy(() => createPlanStation({ router: getRouter() }), "plan"),
    runCard: (card) =>
      runCard(
        {
          store,
          events,
          usage: new UsageLog(store, events),
          router: getRouter(),
          baseline: readBaseline(store),
          sunset: services.sunset,
          limits: cfg.card,
          // Per-rung time share: a slow attempt ends and the ladder moves up (ceilings.ts).
          sessionTimeoutMs: attemptShare(cfg.card).minutes * 60_000,
        },
        card,
      ),
    integration: { run: (ctx) => createIntegrationStation({ fixer: fixer() }).run(ctx) },
    acceptance: createAcceptanceStation({ fixer: { fromFailures: (f, s) => fixer().fromFailures(f, s) } }),
    mergeGate: createMergeGate({ required: ["integration", "acceptance"] }),
    deploy: createDeployStation(),
    watch: createWatchStation(),
    fixer: { fromFailures: (f, s) => fixer().fromFailures(f, s) },
    report: writeRunReport,
    installReviewers: ({ ui }) => installReviewer({ ui }),
  });
}
