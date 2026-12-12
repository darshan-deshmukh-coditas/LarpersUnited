import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { at, sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import { ActionError } from "./actions.js";
import { mergeRun } from "./merge.js";

let run: SampleRun;
beforeEach(async () => {
  run = await sampleRun(); // main has one commit; factory/<runId> has three more on top of it
});
afterEach(() => {
  rmSync(run.target, { recursive: true, force: true });
});

const git = (...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: run.target,
    encoding: "utf8",
  }).trim();
const branch = (): string => `factory/${run.runId}`;

describe("mergeRun: the Merge into main action", () => {
  it("fast-forwards main to the run branch, once", () => {
    const tip = git("rev-parse", branch());
    expect(git("rev-parse", "main")).not.toBe(tip);
    const result = mergeRun(run.store);
    expect(result).toMatchObject({ branch: branch(), base: "main", commit: tip, alreadyMerged: false });
    expect(git("rev-parse", "main")).toBe(tip);
    expect(git("branch", "--show-current")).toBe("main");
    expect(mergeRun(run.store)).toMatchObject({ commit: tip, alreadyMerged: true });
  });

  it("refuses while the run's process is alive", () => {
    mkdirSync(path.join(run.store.dir, "logs"), { recursive: true });
    writeFileSync(
      path.join(run.store.dir, "logs", "process.json"),
      JSON.stringify({ pid: 4242, mode: "resume", startedAt: at(0).toISOString(), command: "x" }),
    );
    expect(() => mergeRun(run.store, () => true)).toThrow(/still running/);
  });

  it("refuses when main has moved on, so it would not be a plain fast-forward", () => {
    git("commit", "--allow-empty", "-q", "-m", "someone else's work");
    expect(() => mergeRun(run.store)).toThrow(ActionError);
    expect(() => mergeRun(run.store)).toThrow(/by hand/);
  });

  it("refuses when another branch is checked out or tracked files have uncommitted changes", () => {
    writeFileSync(path.join(run.target, "README.md"), "# edited\n");
    expect(() => mergeRun(run.store)).toThrow(/uncommitted changes/);
    git("checkout", "-q", "--", "README.md");
    git("checkout", "-q", "-b", "scratch");
    expect(() => mergeRun(run.store)).toThrow(/"scratch" checked out/);
  });

  it("refuses when the run produced no branch", () => {
    git("branch", "-D", branch());
    expect(() => mergeRun(run.store)).toThrow(/no branch/);
  });
});
