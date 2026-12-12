/**
 * Release (M12, spec §2 stations 8–10): the merge gate, deploy with smoke and promotion, rollback
 * by git tag, and the watch window. M14 wires the three stations in after acceptance. A failure in
 * any of them returns `{ ok: false }` and queues a fix card; it never commits [S11].
 */
export const MODULE_NAME = "release" as const;

export { createMergeGate, mergeGate, runMergeGate, requiredChecks, TRAIL_FILES } from "./merge-gate.js";
export type { MergeGateDeps, MergeGateResult, MergeProblem } from "./merge-gate.js";
export { createDeployStation, JOURNEYS_MD, type DeployDeps, type DeployResult } from "./deploy.js";
export { createWatchStation, triage, type WatchDeps, type WatchResult } from "./watch.js";
export { rollback, queueFixCards, type RollbackDeps, type RollbackResult } from "./rollback.js";
export { smoke, keyJourneys, type SmokeOptions } from "./smoke.js";
export { recordCheck, recordGateRun, INTEGRATION_CHECK, TEST_CHECKS, type CheckRecord } from "./checks.js";
export { readPreview, stopPreview, previewEnv, type PotatoStubSettings } from "./preview.js";
export { dockerBuildArgs, dockerBuildEnv } from "./docker.js";
export type { ReleaseTarget, SmokeResult, SmokeCheck, PreviewRecord } from "./types.js";
