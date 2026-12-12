/**
 * GitHub switches, all from the environment (`.env` / process env; see `.env.example`).
 * - FACTORY_GITHUB=on|off          default: on when the target has a GitHub remote
 * - FACTORY_GITHUB_PUSH=each-card|end|off   default: end
 * - FACTORY_GITHUB_PR=draft|ready|off       default: draft until final, then ready ("auto")
 * - FACTORY_WORKSPACES=<dir>       clone root (read by `workspaceDir()` in source.ts)
 */
export interface GithubSettings {
  /** undefined = decide from the remote. */
  enabled: boolean | undefined;
  push: "each-card" | "end" | "off";
  pr: "auto" | "draft" | "ready" | "off";
  workspaces: string | undefined;
}

type Env = Record<string, string | undefined>;

function pick<T extends string>(raw: string | undefined, allowed: readonly T[], fallback: T): T {
  const value = raw?.trim().toLowerCase();
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function githubSettings(env: Env = process.env): GithubSettings {
  const flag = env["FACTORY_GITHUB"]?.trim().toLowerCase();
  const enabled = flag === undefined || flag === "" ? undefined : !["off", "0", "false", "no"].includes(flag);
  const workspaces = env["FACTORY_WORKSPACES"]?.trim() || undefined;
  return {
    enabled,
    push: pick(env["FACTORY_GITHUB_PUSH"], ["each-card", "end", "off"] as const, "end"),
    pr: pick(env["FACTORY_GITHUB_PR"], ["draft", "ready", "off"] as const, "auto" as never) as GithubSettings["pr"],
    workspaces,
  };
}
