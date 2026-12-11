/**
 * Shapes the release stations share (M12, spec §2 stations 8–10, §8 Deploy).
 */
import type { FactoryConfig } from "../core/config.js";

/** Where "deploy" goes (open question 4). Config, so only the adapter changes on the day. */
export type ReleaseTarget = FactoryConfig["release"]["target"];

export interface SmokeCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface SmokeResult {
  ok: boolean;
  checks: SmokeCheck[];
}

/** `<run>/release/preview.json`: the preview the factory started, read by rollback and watch. */
export interface PreviewRecord {
  url: string;
  port: number;
  /** The release worktree the preview was built from. */
  dir: string;
  /** The commit it serves. */
  commit: string;
  /** The `factory/good/...` tag it serves, once promoted. */
  tag?: string;
  /** The pid file of the process the factory started. */
  pidFile: string;
  /** The app's output, tailed by the watch window. */
  logFile: string;
}

/** `factory/good/<runId>/<n>` */
export const goodTag = (runId: string, n: number): string => `factory/good/${runId}/${String(n)}`;
export const GOOD_TAG_PREFIX = (runId: string): string => `factory/good/${runId}/`;
