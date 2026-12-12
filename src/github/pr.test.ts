import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ghAvailable, openPullRequest } from "./pr.js";
import type { RunResult, Runner } from "./run.js";

interface Call {
  command: string;
  args: string[];
  cwd?: string;
  body?: string;
}

/** A fake gh: answers by subcommand, records calls and the body file content. */
function fakeGh(answers: Record<string, RunResult | (() => RunResult)>): { runner: Runner; calls: Call[] } {
  const calls: Call[] = [];
  const runner: Runner = (command, args, options) => {
    const call: Call = { command, args: [...args], ...(options?.cwd ? { cwd: options.cwd } : {}) };
    const i = args.indexOf("--body-file");
    if (i >= 0) call.body = readFileSync(args[i + 1] ?? "", "utf8");
    calls.push(call);
    const key = args.slice(0, 2).join(" ");
    const answer = answers[key] ?? answers[args[0] ?? ""] ?? { code: 1, stdout: "", stderr: "unexpected" };
    return Promise.resolve(typeof answer === "function" ? answer() : answer);
  };
  return { runner, calls };
}

const input = {
  branch: "factory/task-1",
  base: "main",
  title: "Add login",
  body: '## Why\nBecause `$HOME` & "quotes"\n',
};

describe("openPullRequest", () => {
  it("creates a PR with the body in a temp file, not argv", async () => {
    const { runner, calls } = fakeGh({
      "pr create": { code: 0, stdout: "https://github.com/acme/widgets/pull/7\n", stderr: "" },
    });
    const result = await openPullRequest("C:/some dir/repo", input, { runner });
    expect(result).toEqual({ ok: true, url: "https://github.com/acme/widgets/pull/7" });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (!call) throw new Error("no call");
    expect(call.command).toBe("gh");
    expect(call.cwd).toBe("C:/some dir/repo");
    expect(call.args).toEqual(
      expect.arrayContaining([
        "pr",
        "create",
        "--head",
        "factory/task-1",
        "--base",
        "main",
        "--title",
        "Add login",
        "--body-file",
      ]),
    );
    expect(call.args.join(" ")).not.toContain("Because");
    expect(call.body).toBe(input.body);
    // temp file removed afterwards
    expect(existsSync(call.args[call.args.indexOf("--body-file") + 1] ?? "")).toBe(false);
  });

  it("returns the existing PR's URL when one is already open for the branch", async () => {
    const { runner, calls } = fakeGh({
      "pr create": {
        code: 1,
        stdout: "",
        stderr:
          'a pull request for branch "factory/task-1" into branch "main" already exists:\nhttps://github.com/acme/widgets/pull/3\n',
      },
      "pr view": { code: 0, stdout: "https://github.com/acme/widgets/pull/3\n", stderr: "" },
    });
    const result = await openPullRequest("/repo", input, { runner });
    expect(result).toEqual({ ok: true, url: "https://github.com/acme/widgets/pull/3", existing: true });
    expect(calls[1]?.args).toEqual(["pr", "view", "factory/task-1", "--json", "url", "--jq", ".url"]);
  });

  it("falls back to the URL in gh's message when pr view fails", async () => {
    const { runner } = fakeGh({
      "pr create": { code: 1, stdout: "", stderr: "already exists:\nhttps://github.com/acme/widgets/pull/9" },
      "pr view": { code: 1, stdout: "", stderr: "no pull requests found" },
    });
    expect(await openPullRequest("/repo", input, { runner })).toEqual({
      ok: true,
      url: "https://github.com/acme/widgets/pull/9",
      existing: true,
    });
  });

  it("fails soft with a redacted error", async () => {
    const token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
    const { runner } = fakeGh({
      "pr create": { code: 1, stdout: "", stderr: `HTTP 401: Bad credentials (token ${token})` },
    });
    const result = await openPullRequest("/repo", input, { runner });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("gh pr create failed");
    expect(result.error).not.toContain(token);
  });

  it("fails soft when gh is missing or the runner throws", async () => {
    const missing: Runner = () => Promise.resolve({ code: -1, stdout: "", stderr: "spawn gh ENOENT" });
    expect(await openPullRequest("/repo", input, { runner: missing })).toEqual({
      ok: false,
      error: "gh pr create failed: spawn gh ENOENT",
    });
    const throws: Runner = () => Promise.reject(new Error("boom"));
    expect(await openPullRequest("/repo", input, { runner: throws })).toEqual({ ok: false, error: "boom" });
  });
});

describe("ghAvailable", () => {
  it("is true when gh runs and is logged in", async () => {
    const { runner } = fakeGh({
      "--version": { code: 0, stdout: "gh version 2", stderr: "" },
      "auth status": { code: 0, stdout: "", stderr: "" },
    });
    expect(await ghAvailable({ runner })).toBe(true);
  });

  it("is false when gh is missing, logged out or broken", async () => {
    expect(
      await ghAvailable({
        runner: fakeGh({ "--version": { code: -1, stdout: "", stderr: "ENOENT" } }).runner,
      }),
    ).toBe(false);
    const loggedOut = fakeGh({
      "--version": { code: 0, stdout: "", stderr: "" },
      "auth status": { code: 1, stdout: "", stderr: "not logged in" },
    });
    expect(await ghAvailable({ runner: loggedOut.runner })).toBe(false);
    expect(await ghAvailable({ runner: async () => Promise.reject(new Error("x")) })).toBe(false);
  });
});
