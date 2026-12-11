/**
 * Process control for the preview (M12.03): start a server with a pid file, stop only that pid.
 *
 * The plan named `execa`; the factory already starts processes with `node:child_process` (M03, M04),
 * so this does too and adds no dependency. The pid file lives under `<run>/release/`, and `stop`
 * kills the process tree of the recorded pid and nothing else.
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { mask } from "../context/truncate.js";
import { killTree } from "../gates/exec.js";

/** True when nothing listens on `port` (on IPv4 or IPv6 localhost). */
export async function portFree(port: number): Promise<boolean> {
  const answers = (host: string): Promise<boolean> =>
    new Promise((resolve) => {
      const socket = net.connect({ port, host });
      socket.setTimeout(1_000);
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("timeout", () => {
        socket.destroy();
        resolve(false);
      });
      socket.once("error", () => {
        resolve(false);
      });
    });
  const [v4, v6] = await Promise.all([answers("127.0.0.1"), answers("::1")]);
  return !v4 && !v6;
}

export interface StartOptions {
  /** Shell command, run in `cwd` (`npm run start`). */
  command: string;
  cwd: string;
  port: number;
  /** Extra env; `PORT` is always set to `port`. */
  env?: Record<string, string>;
  pidFile: string;
  logFile: string;
  /** Polled until it answers 200. Default `http://localhost:<port>/`. */
  readyUrl?: string;
  /** Default 60 s. */
  timeoutMs?: number;
}

export interface StartedProcess {
  pid: number;
  url: string;
  pidFile: string;
  logFile: string;
}

export class PortInUse extends Error {
  constructor(readonly port: number) {
    super(`Port ${String(port)} is already in use; set release.previewPort to a free port.`);
    this.name = "PortInUse";
  }
}

/** Start `command`, record its pid, and wait until it answers. Throws (after stopping it) if it never does. */
export async function startProcess(options: StartOptions): Promise<StartedProcess> {
  if (!(await portFree(options.port))) throw new PortInUse(options.port);
  mkdirSync(path.dirname(options.pidFile), { recursive: true });
  mkdirSync(path.dirname(options.logFile), { recursive: true });
  appendFileSync(options.logFile, `[release] ${options.command} on port ${String(options.port)}\n`);

  const child = spawn(options.command, {
    cwd: options.cwd,
    shell: true,
    windowsHide: true,
    detached: process.platform !== "win32",
    env: {
      ...process.env,
      CI: "1",
      FORCE_COLOR: "0",
      NO_COLOR: "1",
      ...options.env,
      PORT: String(options.port),
    },
  });
  const write = (chunk: Buffer): void => {
    appendFileSync(options.logFile, mask(chunk.toString("utf8")));
  };
  child.stdout.on("data", write);
  child.stderr.on("data", write);
  let exited: number | undefined;
  child.once("exit", (code) => {
    exited = code ?? -1;
  });
  child.once("error", () => {
    exited = -1;
  });
  if (child.pid === undefined) throw new Error(`Could not start: ${options.command}`);
  child.unref();
  writeFileSync(options.pidFile, `${String(child.pid)}\n`);

  const url = `http://localhost:${String(options.port)}`;
  const readyUrl = options.readyUrl ?? `${url}/`;
  const deadline = Date.now() + (options.timeoutMs ?? 60_000);
  while (Date.now() < deadline) {
    if (exited !== undefined) {
      await stopProcess(options.pidFile, options.port);
      throw new Error(
        `The preview exited (code ${String(exited)}) before it answered.\n${logTail(options.logFile)}`,
      );
    }
    if (await answersAtAll(readyUrl))
      return { pid: child.pid, url, pidFile: options.pidFile, logFile: options.logFile };
    await sleep(200);
  }
  await stopProcess(options.pidFile, options.port);
  throw new Error(`The preview did not answer on ${readyUrl} in time.\n${logTail(options.logFile)}`);
}

/** Kill the process tree of the pid in `pidFile`, remove the file, and wait for `port` to close. */
export async function stopProcess(pidFile: string, port?: number): Promise<boolean> {
  if (!existsSync(pidFile)) return false;
  const pid = Number(readFileSync(pidFile, "utf8").trim());
  if (Number.isInteger(pid) && pid > 0) killTree(pid);
  rmSync(pidFile, { force: true });
  if (port !== undefined) {
    const until = Date.now() + 10_000;
    while (Date.now() < until && !(await portFree(port))) await sleep(100);
  }
  return true;
}

/** The last `lines` lines of a log file. */
export function logTail(file: string, lines = 30): string {
  if (!existsSync(file)) return "";
  return mask(readFileSync(file, "utf8").split("\n").slice(-lines).join("\n").trim());
}

/** Any HTTP answer counts as up: a broken build that answers 500 is up, and the smoke test judges it. */
async function answersAtAll(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    await res.arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
