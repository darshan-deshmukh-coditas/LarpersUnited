/** Speed budgets (M04.08, spec §7b "Fast enough"). The defaults are §7b; config can override them. */
import type { FactoryConfig } from "../core/config.js";

export interface Budgets {
  /** New API routes: p95 latency under this many ms. */
  apiP95Ms: number;
  /** Requests per second sent to each route. */
  apiRps: number;
  /** Seconds the load runs for. */
  apiDurationSeconds: number;
  /** New pages: largest contentful paint under this many ms on the mobile profile. */
  lcpMs: number;
}

export const DEFAULT_BUDGETS: Budgets = {
  apiP95Ms: 300,
  apiRps: 20,
  apiDurationSeconds: 10,
  lcpMs: 2500,
};

export function resolveBudgets(overrides: Partial<Budgets> = {}): Budgets {
  return { ...DEFAULT_BUDGETS, ...overrides };
}

/** The budgets in `factory.config.yaml` (`harness.budgets`). */
export function budgetsFromConfig(config: Pick<FactoryConfig, "harness">): Budgets {
  return resolveBudgets(config.harness.budgets);
}
