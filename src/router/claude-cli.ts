/**
 * TEST-ONLY: Claude through the local `claude` CLI (the user's own plan), to check a full run
 * while the free providers are flaky. Off unless `FACTORY_TEST_CLAUDE=1`; the demo keeps the
 * "no Claude at run time" rule. Haiku first, Sonnet only as a think-L fallback, never Opus.
 *
 * Spend is capped: `FACTORY_TEST_CLAUDE_MAX_USD` (default 1.00, list-price estimate from the CLI)
 * is tracked across resumes in `var/claude-test-spend.json`. Once the cap is hit, or the CLI
 * reports a usage limit, every later call fails as `rate` and the router falls back to the free
 * models; the run never waits on Claude.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import type { ChatRequest } from "./capabilities.js";
import { type ChatResult, ModelCallError } from "./client.js";
import type { ModelEntry, ModelRegistry, Provider } from "./models.js";

export const CLAUDE_CLI_BASE = "cli://claude";
const SPEND_FILE = path.join(FACTORY_ROOT, "var", "claude-test-spend.json");

interface Spend {
  usd: number;
  calls: number;
  exhausted?: string;
}

function readSpend(): Spend {
  try {
    return JSON.parse(readFileSync(SPEND_FILE, "utf8")) as Spend;
  } catch {
    return { usd: 0, calls: 0 };
  }
}

function writeSpend(spend: Spend): void {
  mkdirSync(path.dirname(SPEND_FILE), { recursive: true });
  writeFileSync(SPEND_FILE, JSON.stringify(spend, null, 2));
}

const caps = { tools: false, vision: false, toolChoice: false, jsonMode: true };
const HAIKU: ModelEntry = {
  ref: "claude-haiku-5-5@claude-cli",
  id: "claude-haiku-5-5",
  provider: "claude-cli",
  family: "claude",
  context: 1_000_000,
  caps,
};
const CODER: ModelEntry = {
  ...HAIKU,
  ref: "claude-haiku-5-5@claude-coder",
  provider: "claude-coder",
  family: "claude-coder",
};
/** A second Haiku coder in another family, so a retry (which must switch family) stays on Haiku. */
const CODER_B: ModelEntry = {
  ...HAIKU,
  ref: "claude-haiku-5-5@claude-coder-b",
  provider: "claude-coder-b",
  family: "claude-coder-b",
};
const SONNET: ModelEntry = { ...HAIKU, ref: "claude-sonnet-5-5@claude-cli", id: "claude-sonnet-5-5" };

/** Put Haiku first in every non-coder pool, and Sonnet second in think-L. Mutates `registry`. */
export function addClaudeTestModels(registry: ModelRegistry): void {
  process.env["FACTORY_TEST_CLAUDE"] = "1"; // read by the reviewers (only blockers block)
  const provider: Provider = {
    name: "claude-cli",
    baseUrl: CLAUDE_CLI_BASE,
    keyEnv: "FACTORY_TEST_CLAUDE",
    rpm: 30,
    rpd: 2000,
    tpm: 2_000_000,
    maxPromptTokens: 900_000,
  };
  (registry.providers as Map<string, Provider>).set(provider.name, provider);
  (registry.providers as Map<string, Provider>).set("claude-coder", { ...provider, name: "claude-coder" });
  (registry.providers as Map<string, Provider>).set("claude-coder-b", {
    ...provider,
    name: "claude-coder-b",
  });
  const models = registry.models as Map<string, ModelEntry>;
  models.set(HAIKU.ref, HAIKU);
  models.set(SONNET.ref, SONNET);
  models.set(CODER.ref, CODER);
  models.set(CODER_B.ref, CODER_B);
  const pools = registry.pools as Map<string, readonly ModelEntry[]>;
  for (const [name, entries] of pools) {
    // The Haiku coder gets its own family so the Haiku reviewer and test author may still run
    // (a test-only shortcut around the family rule; the happy path is what we are checking).
    if (name === "code-S") pools.set(name, [CODER, CODER_B, ...entries]);
    else pools.set(name, name === "think-L" ? [HAIKU, SONNET, ...entries] : [HAIKU, ...entries]);
  }
}

function render(request: ChatRequest): { system: string; prompt: string } {
  const messages = (request as { messages: { role: string; content: unknown }[] }).messages;
  const text = (content: unknown): string =>
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((part: { text?: string }) => part.text ?? "").join("\n")
        : JSON.stringify(content);
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => text(m.content))
    .join("\n\n");
  const rest = messages.filter((m) => m.role !== "system");
  const prompt =
    rest.length === 1 && rest[0]
      ? text(rest[0].content)
      : rest.map((m) => `${m.role.toUpperCase()}:\n${text(m.content)}`).join("\n\n");
  const wantsJson = (request as { response_format?: unknown }).response_format !== undefined;
  return {
    system: wantsJson ? `${system}\n\nReply with only the JSON value: no prose, no code fences.` : system,
    prompt,
  };
}

function stripFences(text: string): string {
  const match = /^\s*```(?:json)?\s*\n([\s\S]*?)\n```\s*$/.exec(text);
  return match?.[1] ?? text;
}

/** One headless `claude -p` call. Throws `ModelCallError` like the HTTP client. */
export async function claudeCliChat(
  model: string,
  request: ChatRequest,
  timeoutMs: number,
  env: Readonly<Record<string, string | undefined>>,
): Promise<ChatResult> {
  const cap = Number(env["FACTORY_TEST_CLAUDE_MAX_USD"] ?? "1");
  const spend = readSpend();
  if (spend.exhausted) throw new ModelCallError("rate", `Claude test off: ${spend.exhausted}`);
  if (spend.usd >= cap) {
    writeSpend({ ...spend, exhausted: `spend cap $${cap} reached` });
    throw new ModelCallError("rate", `Claude test spend cap $${cap} reached`);
  }
  const { system, prompt } = render(request);
  const dir = mkdtempSync(path.join(os.tmpdir(), "factory-claude-"));
  const systemFile = path.join(dir, "system.txt");
  writeFileSync(systemFile, system || "You are a careful assistant.");
  const args = [
    "-p",
    "--model",
    model,
    "--output-format",
    "json",
    "--tools",
    "",
    "--no-session-persistence",
    "--setting-sources",
    "",
    "--system-prompt-file",
    systemFile,
    "--max-budget-usd",
    String(Math.max(0.01, cap - spend.usd).toFixed(2)),
  ];
  try {
    const raw = await new Promise<string>((resolve, reject) => {
      const child = spawn("claude", args, { cwd: dir, windowsHide: true });
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new ModelCallError("timeout", `No answer within ${timeoutMs} ms`));
      }, timeoutMs);
      child.stdout.on("data", (d: Buffer) => (out += d.toString()));
      child.stderr.on("data", (d: Buffer) => (err += d.toString()));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(new ModelCallError("server", `claude CLI failed to start: ${e.message}`));
      });
      child.on("close", () => {
        clearTimeout(timer);
        resolve(out || err);
      });
      child.stdin.end(prompt);
    });
    let parsed: {
      is_error?: boolean;
      result?: string;
      total_cost_usd?: number;
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_creation_input_tokens?: number;
        cache_read_input_tokens?: number;
      };
    };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      if (/limit|quota|credit|usage/i.test(raw)) {
        writeSpend({ ...spend, exhausted: raw.slice(0, 200) });
        throw new ModelCallError("rate", `Claude usage limit: ${raw.slice(0, 200)}`);
      }
      throw new ModelCallError("server", `claude CLI gave no JSON: ${raw.slice(0, 200)}`);
    }
    const now = readSpend();
    writeSpend({ ...now, usd: now.usd + (parsed.total_cost_usd ?? 0), calls: now.calls + 1 });
    if (parsed.is_error === true) {
      const detail = (parsed.result ?? "error").slice(0, 200);
      if (/limit|quota|credit|budget|usage/i.test(detail)) {
        writeSpend({ ...readSpend(), exhausted: detail });
        throw new ModelCallError("rate", `Claude usage limit: ${detail}`);
      }
      throw new ModelCallError("server", `Claude error: ${detail}`);
    }
    const u = parsed.usage ?? {};
    return {
      content: stripFences(parsed.result ?? ""),
      toolCalls: [],
      usage: {
        tokensIn:
          (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        tokensOut: u.output_tokens ?? 0,
      },
    };
  } finally {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
}

/** TEST-ONLY coder: Haiku via `claude -p` with file and npm tools, working in the card's worktree. */
export async function runClaudeCoder(options: {
  worktree: string;
  model: string;
  prompt: string;
  timeoutMs: number;
  env: Readonly<Record<string, string | undefined>>;
}): Promise<{
  exitCode: number | null;
  transcript: string;
  toolCalls: number;
  timedOut: boolean;
  ms: number;
}> {
  const started = Date.now();
  const cap = Number(options.env["FACTORY_TEST_CLAUDE_MAX_USD"] ?? "1");
  const spend = readSpend();
  if (spend.exhausted !== undefined || spend.usd >= cap) {
    return {
      exitCode: 1,
      transcript: `Claude test off: ${spend.exhausted ?? "cap reached"}`,
      toolCalls: 0,
      timedOut: false,
      ms: 0,
    };
  }
  const args = [
    "-p",
    "--model",
    options.model,
    "--output-format",
    "json",
    "--no-session-persistence",
    "--setting-sources",
    "",
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    "Read,Edit,Write,Glob,Grep,Bash(npm *),Bash(npx *),Bash(node *),Bash(git status),Bash(git diff *)",
    "--max-budget-usd",
    Math.max(0.01, cap - spend.usd).toFixed(2),
  ];
  let timedOut = false;
  const { code, out } = await new Promise<{ code: number | null; out: string }>((resolve) => {
    const child = spawn("claude", args, { cwd: options.worktree, windowsHide: true });
    let buf = "";
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs);
    child.stdout.on("data", (d: Buffer) => (buf += d.toString()));
    child.stderr.on("data", (d: Buffer) => (buf += d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: 1, out: `[spawn error] ${e.message}` });
    });
    child.on("close", (c) => {
      clearTimeout(timer);
      resolve({ code: c, out: buf });
    });
    child.stdin.end(options.prompt);
  });
  let transcript = out;
  let toolCalls = 0;
  let exitCode = code;
  try {
    const parsed = JSON.parse(out) as {
      result?: string;
      is_error?: boolean;
      total_cost_usd?: number;
      num_turns?: number;
    };
    const now = readSpend();
    writeSpend({ ...now, usd: now.usd + (parsed.total_cost_usd ?? 0), calls: now.calls + 1 });
    transcript = parsed.result ?? "";
    toolCalls = Math.max(0, (parsed.num_turns ?? 1) - 1);
    if (parsed.is_error === true) {
      exitCode = 1;
      if (/limit|quota|credit|budget|usage/i.test(transcript))
        writeSpend({ ...readSpend(), exhausted: transcript.slice(0, 200) });
    } else exitCode = 0;
  } catch {
    // keep the raw output as the transcript
  }
  return { exitCode, transcript, toolCalls, timedOut, ms: Date.now() - started };
}
