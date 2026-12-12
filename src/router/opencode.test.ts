// M02.T18: runOpenCode against a fake `opencode` shim.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryLog } from "../../test/support/router-fixture.js";
import { REPO_ROOT } from "../../test/support/paths.js";
import { needsShell, parseTranscript, runOpenCode, shellQuote, type OpenCodeOptions } from "./opencode.js";

const SHIM = path.join(REPO_ROOT, "test", "support", "fake-opencode.js");
let worktree: string;
beforeEach(() => {
  worktree = mkdtempSync(path.join(os.tmpdir(), "oc-"));
});
afterEach(() => {
  rmSync(worktree, { recursive: true, force: true });
});

const base = (): OpenCodeOptions => ({
  worktree,
  model: "opencode/deepseek-v4.1-flash-free",
  agent: "build",
  prompt: "do it",
  timeoutMs: 15_000,
  bin: process.execPath,
  binArgs: [SHIM],
});

describe("runOpenCode (M02.T18)", () => {
  it("runs in the worktree, passes --model and --agent, and returns exit code, transcript and tool calls", async () => {
    const result = await runOpenCode(base());
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.transcript).toContain("model=opencode/deepseek-v4.1-flash-free agent=build");
    expect(result.transcript).toContain("args=run --model");
    expect(result.transcript.replace(/\\/g, "/").toLowerCase()).toContain(
      path.basename(worktree).toLowerCase(),
    );
    expect(result.toolCalls).toBe(4);
    expect(existsSync(path.join(worktree, "touched.txt"))).toBe(true);
  });

  it("returns a non-zero exit code", async () => {
    expect((await runOpenCode({ ...base(), prompt: "fail" })).exitCode).toBe(3);
  });

  it("kills the process at timeoutMs", async () => {
    const started = Date.now();
    const result = await runOpenCode({ ...base(), prompt: "hang", timeoutMs: 700 });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("reports a missing binary instead of throwing", async () => {
    const result = await runOpenCode({ ...base(), bin: "definitely-not-a-binary-xyz", binArgs: [] });
    expect(result.exitCode).not.toBe(0);
  });

  it("logs the call to cost.jsonl through the usage log, tokens from the transcript", async () => {
    const log = new MemoryLog();
    await runOpenCode({
      ...base(),
      usage: { log, station: "build", cardId: "C1", provider: "opencode-zen" },
    });
    expect(log.starts).toEqual([
      {
        type: "model.start",
        station: "build",
        cardId: "C1",
        data: { model: base().model, provider: "opencode-zen" },
      },
    ]);
    expect(log.calls).toHaveLength(1);
    expect(log.calls[0]).toMatchObject({
      station: "build",
      cardId: "C1",
      provider: "opencode-zen",
      tokensIn: 120,
      tokensOut: 30,
      status: "ok",
      cost: 0,
    });
  });

  it("estimates tokens when the transcript reports none", async () => {
    const log = new MemoryLog();
    await runOpenCode({
      ...base(),
      bin: process.execPath,
      binArgs: ["-e", "console.log('hello')"],
      usage: { log, station: "build", provider: "p" },
    });
    expect(log.calls[0]?.tokensOut).toBeGreaterThan(0);
  });
});

describe("starting OpenCode from a path with a space", () => {
  it("quotes a command that has a space, once, and leaves other commands alone", () => {
    expect(shellQuote("C:\\software factory\\opencode.cmd")).toBe('"C:\\software factory\\opencode.cmd"');
    expect(shellQuote('"C:\\a b\\opencode.cmd"')).toBe('"C:\\a b\\opencode.cmd"');
    expect(shellQuote("C:\\nospace\\opencode.cmd")).toBe("C:\\nospace\\opencode.cmd");
    expect(shellQuote("opencode")).toBe("opencode");
  });

  it("uses a shell for a .cmd or .bat file on Windows only", () => {
    expect(needsShell("C:\\x\\opencode.cmd", "win32")).toBe(true);
    expect(needsShell("C:\\x\\run.BAT", "win32")).toBe(true);
    expect(needsShell("C:\\x\\node.exe", "win32")).toBe(false);
    expect(needsShell("/usr/bin/opencode.cmd", "linux")).toBe(false);
  });

  it.runIf(process.platform === "win32")(
    "starts a .cmd shim that lives in a folder with a space in its name",
    async () => {
      const dir = path.join(worktree, "software factory", "bin");
      mkdirSync(dir, { recursive: true });
      const shim = path.join(dir, "opencode.cmd");
      writeFileSync(shim, "@echo off\r\necho shim ran %*\r\n");
      const result = await runOpenCode({ ...base(), bin: shim, binArgs: [] });
      expect(result.transcript).not.toContain("is not recognized");
      expect(result.exitCode).toBe(0);
      expect(result.transcript).toContain(
        "shim ran run --model opencode/deepseek-v4.1-flash-free --agent build",
      );
    },
  );
});

describe("parseTranscript", () => {
  it("counts tool lines and tool_use events, and sums reported tokens", () => {
    expect(parseTranscript('thinking...\n| Read a\n● bash ls\n{"type":"tool_use"}\nplain text')).toEqual({
      toolCalls: 3,
    });
    expect(parseTranscript('{"tokens":{"input":5,"output":2}}\n{"tokens":{"input":1,"output":1}}')).toEqual({
      toolCalls: 0,
      tokensIn: 6,
      tokensOut: 3,
    });
  });
});
