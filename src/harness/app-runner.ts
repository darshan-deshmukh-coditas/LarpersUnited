/**
 * Start a target app's dev server or production build and wait until it answers (M04.02).
 *
 * The app comes from the target's own `package.json` scripts: `dev`, or `build` then `start`.
 * The port is picked here and passed in the `PORT` env var. M06's screen check needs dev mode and
 * M12's smoke test needs prod mode.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { mask } from "../context/truncate.js";
import { killTree } from "../gates/exec.js";

export type AppMode = "dev" | "prod";

export interface StartAppOptions {
  mode: AppMode;
  /** How long to wait for the app to answer 200. Default 60 s. */
  timeoutMs?: number;
  /** Where to write `logs/app-<mode>.log`: the run folder. No file is written when unset. */
  runDir?: string;
  /** Use this port instead of picking a free one. */
  port?: number;
  /** Extra environment for the app, such as the `POTATO_*` values of the login stub. */
  env?: Readonly<Record<string, string>>;
  /** Path to poll for readiness. Default `/`. */
  readyPath?: string;
  /** Script names, when the target does not use `dev`, `build` and `start`. */
  scripts?: { dev?: string; build?: string; start?: string };
}

export interface RunningApp {
  baseUrl: string;
  /** Where the API answers. The same origin as `baseUrl`: dev servers proxy `/api`, prod serves both. */
  apiUrl: string;
  port: number;
  /** The last lines of the app's output. */
  logTail(lines?: number): string;
  /** Kill the whole process tree and wait until the port is free. */
  stop(): Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_LOG_CHARS = 200_000;

/** Ask the OS for a free port. */
export function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

export async function startApp(target: string, options: StartAppOptions): Promise<RunningApp> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const port = options.port ?? (await pickFreePort());
  const baseUrl = `http://localhost:${String(port)}`;
  const readyUrl = new URL(options.readyPath ?? "/", baseUrl).toString();
  const scripts = { dev: "dev", build: "build", start: "start", ...options.scripts };
  const deadline = Date.now() + timeoutMs;

  const logFile =
    options.runDir === undefined ? undefined : path.join(options.runDir, "logs", `app-${options.mode}.log`);
  if (logFile !== undefined) {
    mkdirSync(path.dirname(logFile), { recursive: true });
    writeFileSync(logFile, "");
  }
  let log = "";
  const write = (text: string): void => {
    log = (log + text).slice(-MAX_LOG_CHARS);
    if (logFile !== undefined) appendFileSync(logFile, mask(text));
  };
  const tail = (lines = 40): string => mask(log.split("\n").slice(-lines).join("\n").trim());

  const env = {
    ...process.env,
    ...options.env,
    PORT: String(port),
    CI: "1",
    FORCE_COLOR: "0",
    NO_COLOR: "1",
  };
  const launch = (script: string): ChildProcess => {
    const child = spawn(`npm run ${script}`, {
      cwd: target,
      env,
      shell: true,
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    child.stdout.on("data", (chunk: Buffer) => {
      write(chunk.toString("utf8"));
    });
    child.stderr.on("data", (chunk: Buffer) => {
      write(chunk.toString("utf8"));
    });
    return child;
  };

  if (options.mode === "prod") {
    write(`[harness] npm run ${scripts.build}\n`);
    const build = launch(scripts.build);
    const outcome = await waitForExit(build, Math.max(1, deadline - Date.now()));
    if (outcome === "timeout") {
      killTree(build.pid);
      throw new Error(
        `App build did not finish within ${String(timeoutMs)} ms.\n--- app log tail ---\n${tail()}`,
      );
    }
    if (outcome !== 0) {
      throw new Error(`App build failed (exit ${String(outcome)}).\n--- app log tail ---\n${tail()}`);
    }
  }

  const script = options.mode === "prod" ? scripts.start : scripts.dev;
  write(`[harness] npm run ${script} on port ${String(port)}\n`);
  const child = launch(script);
  let exitCode: number | null | undefined;
  child.once("exit", (code) => {
    exitCode = code ?? -1;
  });
  child.once("error", (error) => {
    write(`[spawn error] ${error.message}\n`);
    exitCode = -1;
  });

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    killTree(child.pid);
    // The kill is asynchronous on Windows: wait for the port to close.
    const until = Date.now() + 10_000;
    while (Date.now() < until && (await portInUse(port))) await sleep(100);
  };

  while (Date.now() < deadline) {
    if (exitCode !== undefined) {
      await stop();
      throw new Error(
        `App exited (code ${String(exitCode)}) before it answered on ${readyUrl}.\n--- app log tail ---\n${tail()}`,
      );
    }
    if (await answers(readyUrl)) {
      return { baseUrl, apiUrl: baseUrl, port, logTail: tail, stop };
    }
    await sleep(250);
  }
  await stop();
  throw new Error(
    `App did not answer 200 on ${readyUrl} within ${String(timeoutMs)} ms.\n--- app log tail ---\n${tail()}`,
  );
}

async function answers(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    await res.arrayBuffer();
    return res.status === 200;
  } catch {
    return false;
  }
}

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "localhost" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      resolve(false);
    });
  });
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | "timeout"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve("timeout");
    }, timeoutMs);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code ?? -1);
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolve(-1);
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
