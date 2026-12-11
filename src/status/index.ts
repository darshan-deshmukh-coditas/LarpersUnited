/**
 * Status reporter, run report, dashboard API and SQLite event log (M01, M13, spec §6).
 */
export const MODULE_NAME = "status" as const;

export { renderStatus, DEFAULT_TEMPLATE_FILE } from "./render.js";
export { buildSnapshot, readSnapshot, STALE_MINUTES, type StatusSnapshot } from "./snapshot.js";
export { spawnReporter, startReporter, tick, STATUS_FILE } from "./reporter.js";
export { writeRunReport, renderRunReport, RUN_REPORT_FILE } from "./run-report.js";
export { startDashboard, maybeStartDashboard, type DashboardSnapshot, type ModelRow } from "./server.js";
