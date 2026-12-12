/**
 * `runOpenCode`: wraps `opencode run` as a child process in a worktree (M02, spec §8).
 *
 * The prompt goes on stdin. The process is killed on timeout. The transcript parser is the only
 * place that knows OpenCode's output format, so a CLI change touches `parseTranscript` alone.
 * The version is pinned in package.json (`opencode-ai`).
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import type { StationName } from "../core/schemas.js";
import type { RouterLog } from "./usage.js";
import { logCommand } from "../telemetry/index.js";

export interface OpenCodeOptions {
  /** The git worktree the agent works in (the process `cwd`). */
  worktree: string;
  /** `<provider>/<model>` as OpenCode names it, e.g. `opencode/deepseek-v4.1-flash-free`. */
  model: string;
  agent: string;
  prompt: string;
  timeoutMs: number;
  /** Executable. Default: the pinned local `opencode`, else `opencode` on PATH. */
  bin?: string;
  /** Arguments placed before `run` (a test shim passes its script path here). */
  binArgs?: readonly string[];
  /** Extra environment for the child (API keys). */
  env?: Record<string, string | undefined>;
  /** Log the call to `cost.jsonl`. */
  usage?: { log: RouterLog; station: StationName; cardId?: string; provider: string };
}

export interface OpenCodeResult {
  exitCode: number | null;
  transcript: string;
  toolCalls: number;
  timedOut: boolean;
  ms: number;
}

const TOOL_NAMES = "read|write|edit|bash|grep|glob|list|patch|webfetch|task|todowrite|todoread|multiedit";
/** `| Edit  file.ts`, `● bash ...`, `→ Read file` and the like (plain terminal output). */
const TOOL_LINE = new RegExp(`^\\s*(?:[|│●•→⚙*>-]\\s*)?(?:${TOOL_NAMES})\\b`, "i");

/** Count tool calls in a transcript: JSON events of type `tool_use` / `tool`, or tool-name lines. */
export function parseTranscript(transcript: string): {
  toolCalls: number;
  tokensIn?: number;
  tokensOut?: number;
} {
  let toolCalls = 0;
  let tokensIn: number | undefined;
  let tokensOut: number | undefined;
  for (const raw of transcript.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("{")) {
      try {
        const event = JSON.parse(line) as { type?: unknown; tokens?: { input?: unknown; output?: unknown } };
        if (event.type === "tool_use" || event.type === "tool") toolCalls += 1;
        if (typeof event.tokens?.input === "number") tokensIn = (tokensIn ?? 0) + event.tokens.input;
        if (typeof event.tokens?.output === "number") tokensOut = (tokensOut ?? 0) + event.tokens.output;
        continue;
      } catch {
        /* not JSON: fall through to the plain-text rule */
      }
    }
    if (TOOL_LINE.test(raw)) toolCalls += 1;
  }
  return {
    toolCalls,
    ...(tokensIn === undefined ? {} : { tokensIn }),
    ...(tokensOut === undefined ? {} : { tokensOut }),
  };
}

/** `opencode` is a .cmd shim on Windows, which only a shell can start. */
export function needsShell(bin: string, platform: string = process.platform): boolean {
  return platform === "win32" && /\.(?:cmd|bat)$/i.test(bin);
}

/**
 * A shell splits an unquoted path at its first space, so `C:\...\software factory\...\opencode.cmd` stops with
 * "'C:\...\software' is not recognized" and OpenCode never starts. Quote a path that has a space.
 */
export function shellQuote(command: string): string {
  return /\s/.test(command) && !/^".*"$/.test(command) ? `"${command}"` : command;
}

export async function runOpenCode(options: OpenCodeOptions): Promise<OpenCodeResult> {
  const bin = options.bin ?? defaultBin();
  const args = [...(options.binArgs ?? []), "run", "--model", options.model, "--agent", options.agent];
  const started = Date.now();
  if (options.usage) {
    const { log, station, cardId, provider } = options.usage;
    log.event({
      type: "model.start",
      station,
      ...(cardId === undefined ? {} : { cardId }),
      data: { model: options.model, provider },
    });
  }

  const viaShell = needsShell(bin);
  const child = spawn(viaShell ? shellQuote(bin) : bin, args, {
    cwd: options.worktree,
    // `opencode run` takes its project dir from `process.env.PWD ?? process.cwd()`. A factory started from
    // a POSIX shell (Git Bash) carries PWD=<factory repo>, so the coder wrote the card's files into the
    // factory repo instead of the worktree. PWD must name the worktree.
    env: { ...process.env, ...options.env, PWD: options.worktree },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    shell: viaShell,
  });

  let transcript = "";
  child.stdout.on("data", (chunk: Buffer) => (transcript += chunk.toString("utf8")));
  child.stderr.on("data", (chunk: Buffer) => (transcript += chunk.toString("utf8")));
  child.stdin.on("error", () => undefined); // the child may exit before reading the prompt
  child.stdin.end(options.prompt);

  let timedOut = false as boolean;
  const timer = setTimeout(() => {
    timedOut = true;
    killTree(child.pid);
  }, options.timeoutMs);

  const exitCode = await new Promise<number | null>((resolve) => {
    child.on("error", (error) => {
      transcript += `\n[spawn error] ${error.message}\n`;
      resolve(null);
    });
    child.on("close", (code) => {
      resolve(code);
    });
  });
  clearTimeout(timer);

  const ms = Date.now() - started;
  const parsed = parseTranscript(transcript);
  // telemetry hook: the coder's prompt and full stdout/stderr transcript into logs/verbose.jsonl
  logCommand("coder.opencode", {
    command: [bin, ...args].join(" "),
    cwd: options.worktree,
    code: timedOut ? null : exitCode,
    ms,
    timedOut,
    stdin: options.prompt,
    output: transcript,
    model: options.model,
    agent: options.agent,
    station: options.usage?.station,
    cardId: options.usage?.cardId,
  });
  if (options.usage) {
    const { log, station, cardId, provider } = options.usage;
    log.call({
      ts: new Date().toISOString(),
      station,
      ...(cardId === undefined ? {} : { cardId }),
      model: options.model,
      provider,
      tokensIn: parsed.tokensIn ?? Math.ceil(options.prompt.length / 4),
      tokensOut: parsed.tokensOut ?? Math.ceil(transcript.length / 4),
      ms,
      status: exitCode === 0 ? "ok" : timedOut ? "timeout" : "server",
      cost: 0,
    });
  }
  return { exitCode: timedOut ? null : exitCode, transcript, toolCalls: parsed.toolCalls, timedOut, ms };
}

function defaultBin(): string {
  const local = path.join(
    FACTORY_ROOT,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "opencode.cmd" : "opencode",
  );
  return existsSync(local) ? local : "opencode";
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
  } else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
}
