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
export {
  loginCheck,
  loginFindings,
  registerLoginCheck,
  stripSource,
  toLoginFailures,
  type LoginFailure,
} from "./login-report.js";
export { LOGIN_TESTS, runLoginTests, type LoginOutcome } from "./login.spec.js";
export { LOGIN_DEFAULTS, resolveLoginTarget, startLoginStub, type LoginTarget } from "./login-target.js";
export { startPotatoStub, type PotatoStub } from "./potato-stub/index.js";
export { bundleSecretCheck, checkBundleSecret, registerBundleSecretCheck } from "./bundle-secret.js";
export { checkPotatoCredentials, potatoEnvironment, type PotatoCheckResult } from "./potato-check.js";
export {
  attachSunsetConsole,
  registerSunsetConsole,
  SUNSET_MARKER,
  type ConsoleHit,
} from "./sunset-console.js";
export {
  createSunsetScreens,
  registerSunsetScreens,
  screenEntries,
  sunsetScreens,
  type ScreenResult,
  type ScreensData,
  type SunsetScreensOptions,
} from "./sunset-screens.js";
export { registerSunset, type RegisterSunsetOptions } from "./sunset.js";
