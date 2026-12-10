import { spawn } from "node:child_process";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** Run through the platform shell (needed for `npm` on Windows). */
  shell?: boolean;
  timeoutMs?: number;
}

/** Run a command to completion and collect its output. Never rejects on a non-zero exit. */
export function run(command: string, args: readonly string[], options: RunOptions): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    // With a shell, Node wants one command string (passing args is deprecated, DEP0190).
    // Callers only use the shell for fixed, trusted commands like `npm run <script>`.
    const useShell = options.shell ?? false;
    const child = spawn(useShell ? [command, ...args].join(" ") : command, useShell ? [] : args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      shell: useShell,
      windowsHide: true,
      timeout: options.timeoutMs ?? 0,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

/** Run an npm script (`npm run <script>`) in a directory. */
export function npmRun(script: string, cwd: string, env?: NodeJS.ProcessEnv): Promise<RunResult> {
  return run("npm", ["run", script], { cwd, shell: process.platform === "win32", ...(env ? { env } : {}) });
}

/**
 * A copy of `process.env` with `overrides` applied. Names match case-insensitively, because
 * on Windows a child may otherwise get both `NPM_CONFIG_X` and `npm_config_x` and see the old one.
 */
export function envWith(overrides: Record<string, string>): NodeJS.ProcessEnv {
  const lower = new Set(Object.keys(overrides).map((k) => k.toLowerCase()));
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!lower.has(key.toLowerCase())) env[key] = value;
  }
  return { ...env, ...overrides };
}
