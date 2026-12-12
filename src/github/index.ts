/**
 * GitHub on its own: open a repo from a link, branch, pull, sync, push and open PRs with no human.
 * Every operation fails soft (`ok: false` + a redacted `error`) so a run never dies on GitHub.
 */
export { redact } from "./redact.js";
export { parseRepoSource, workspaceDir, cloneDirName, type RepoSource } from "./source.js";
export { defaultRunner, type Runner, type RunResult, type RunOptions } from "./run.js";
export {
  openRepo,
  hasRemote,
  createBranch,
  pull,
  syncFromBase,
  push,
  type GitDeps,
  type GitResult,
  type OpenRepoOptions,
  type OpenRepoResult,
  type PullResult,
  type SyncResult,
} from "./repo.js";
export {
  openPullRequest,
  ghAvailable,
  type GhDeps,
  type PullRequestInput,
  type PullRequestResult,
} from "./pr.js";
