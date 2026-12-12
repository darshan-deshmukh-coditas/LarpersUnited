/** Process runner for git and gh: no shell, never throws, never prompts. */
import { execFile } from "node:child_process";
import { redact } from "./redact.js";

export interface RunResult {
  /** Exit code; -1 when the program could not start (missing, timed out). */
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
}

export type Runner = (command: string, args: readonly string[], options?: RunOptions) => Promise<RunResult>;

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

/** Never wait on a terminal prompt for credentials or an editor. */
const QUIET_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "never",
  GIT_EDITOR: "true",
  GIT_MERGE_AUTOEDIT: "no",
  GH_PROMPT_DISABLED: "1",
  GH_NO_UPDATE_NOTIFIER: "1",
  NO_COLOR: "1",
};

export const defaultRunner: Runner = (command, args, options = {}) =>
  new Promise((resolve) => {
    try {
      execFile(
        command,
        [...args],
        {
          ...(options.cwd ? { cwd: options.cwd } : {}),
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
          windowsHide: true,
          timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          env: { ...process.env, ...QUIET_ENV },
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolve({ code: 0, stdout, stderr });
            return;
          }
          const code =
            typeof (error as { code?: unknown }).code === "number" ? (error as { code: number }).code : -1;
          resolve({ code, stdout, stderr: stderr || error.message });
        },
      );
    } catch (error) {
      resolve({ code: -1, stdout: "", stderr: (error as Error).message });
    }
  });

const IDENTITY = ["-c", "user.name=software-factory", "-c", "user.email=factory@localhost"];

/** git in `cwd` with a fallback identity (for merge commits) and no credential prompts. */
export function runGit(
  runner: Runner,
  cwd: string | undefined,
  args: readonly string[],
  timeoutMs?: number,
): Promise<RunResult> {
  return runner(
    "git",
    [...IDENTITY, "-c", "credential.interactive=never", "-c", "maintenance.auto=false", ...args],
    {
      ...(cwd ? { cwd } : {}),
      ...(timeoutMs ? { timeoutMs } : {}),
    },
  );
}

/** A short, redacted error line from a failed run. */
export function errorOf(result: RunResult, what: string): string {
  const detail = (result.stderr || result.stdout).trim().split(/\r?\n/).filter(Boolean).slice(-6).join(" | ");
  return redact(`${what} failed${detail ? `: ${detail}` : ""}`);
}
