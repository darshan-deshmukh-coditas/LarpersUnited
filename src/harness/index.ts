/**
 * Test harness (M04): screenshots, click-crawler, keyboard check, axe, speed checks and one JSON
 * report. M05 and M06 plug their own checks in through `harness.register`.
 */
export const MODULE_NAME = "harness" as const;

export { startApp, type AppMode, type RunningApp, type StartAppOptions } from "./app-runner.js";
export { budgetsFromConfig, DEFAULT_BUDGETS, resolveBudgets, type Budgets } from "./budgets.js";
export { harness, type Check, type CheckContext, type CheckFinding, type CheckResult } from "./registry.js";
export {
  findingKey,
  readBaseline,
  HarnessReportSchema,
  type BaselineFile,
  type Finding,
  type HarnessReport,
  type Section,
} from "./report.js";
export {
  runHarness,
  type HarnessPage,
  type HarnessResult,
  type Journey,
  type JourneyContext,
  type RunHarnessOptions,
} from "./run-harness.js";
