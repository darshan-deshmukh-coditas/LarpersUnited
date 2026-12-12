// M01.T13, M01.T14: the CLI has exactly five commands (four + dashboard), and a no-op run finishes.
import { readFileSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tmpRepo, type TmpRepo } from "../test/support/tmp-repo.js";
import { buildProgram, main, type CliDeps } from "./cli.js";
import { setConfig } from "./core/config.js";
import { RunIndex } from "./core/run-index.js";
import { RunStore } from "./core/run-store.js";
import { STATION_NAMES } from "./core/schemas.js";
import { openReadOnly } from "./status/events.js";

let repo: TmpRepo;
let scratch: string;
let problem: string;

function deps(): CliDeps & { output: () => string; errors: () => string } {
  let out = "";
  let err = "";
  return {
    indexFile: path.join(scratch, "runs.json"),
    out: (text) => (out += text),
    err: (text) => (err += text),
    output: () => out,
    errors: () => err,
  };
}

function runIdFrom(output: string): string {
  const match = /run (\S+)/.exec(output);
  if (!match?.[1]) throw new Error(`no run id in: ${output}`);
  return match[1];
}

beforeAll(async () => {
  repo = await tmpRepo("sample-app", { deps: "none" });
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), "factory-cli-"));
  problem = path.join(scratch, "p.md");
  await fs.writeFile(problem, "# Problem\n\nAdd a filter to the items page.\n");
});

afterAll(async () => {
  setConfig(undefined);
  await repo.cleanup();
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe("M01.T13 exactly six commands", () => {
  it("exposes run, status, answer, resume, dashboard and push-main and nothing else", () => {
    const names = buildProgram(deps())
      .commands.map((command) => command.name())
      .sort();
    expect(names).toEqual(["answer", "dashboard", "push-main", "resume", "run", "status"]);
  });

  for (const other of ["deploy", "edit", "help", "exec"]) {
    it(`exits non-zero for \`${other}\``, async () => {
      const d = deps();
      expect(await main([other], d)).not.toBe(0);
    });
  }

  it("exits non-zero with no command", async () => {
    expect(await main([], deps())).not.toBe(0);
  });
});

describe("M01.T14 factory run with no-op stations", () => {
  it("exits 0 and leaves state.json with station: done", async () => {
    const d = deps();
    const code = await main(["run", repo.dir, "--problem", problem], d);
    expect(d.errors()).toBe("");
    expect(code).toBe(0);

    const runId = runIdFrom(d.output());
    const store = RunStore.open(repo.dir, runId);
    const state = store.loadState();
    expect(state.station).toBe("done");
    expect(state.completed).toEqual([...STATION_NAMES]);
    expect(readFileSync(path.join(store.dir, "PROBLEM.md"), "utf8")).toContain("Add a filter");

    const reader = openReadOnly(store.eventsFile);
    try {
      expect(reader.countBy("type")).toMatchObject({ "run.start": 1, "station.end": 8, "run.done": 1 });
    } finally {
      reader.close();
    }

    expect(new RunIndex(d.indexFile).find(runId)?.target).toBe(realpathSync.native(repo.dir));
  });

  it("fails clearly for a missing problem file or target", async () => {
    const d = deps();
    expect(await main(["run", repo.dir, "--problem", path.join(scratch, "nope.md")], d)).not.toBe(0);
    expect(d.errors()).toMatch(/nope\.md/);

    const d2 = deps();
    expect(await main(["run", path.join(scratch, "no-target"), "--problem", problem], d2)).not.toBe(0);
    expect(d2.errors()).toMatch(/no-target/);
  });
});

describe("status, answer and resume", () => {
  async function startRun(): Promise<string> {
    const d = deps();
    expect(await main(["run", repo.dir, "--problem", problem], d)).toBe(0);
    return runIdFrom(d.output());
  }

  // M13 replaced the raw state.json dump with the status block; M13.T11 checks the exact text.
  it("status prints the status block of a run, and of the latest run with no id", async () => {
    const runId = await startRun();
    const d = deps();
    expect(await main(["status", runId], d)).toBe(0);
    expect(d.output()).toMatch(/^# status · team .+ · \d\d:\d\d\ntask: /);

    const latestId = await startRun();
    const d2 = deps();
    expect(await main(["status"], d2)).toBe(0);
    expect(latestId).not.toBe(runId);
    expect(d2.output()).toMatch(/^# status · team /);

    const d3 = deps();
    expect(
      await main(["status", runId, "--target", repo.dir], {
        ...d3,
        indexFile: path.join(scratch, "empty.json"),
      }),
    ).toBe(0);
    expect(d3.output()).toMatch(/stuck on: /);

    const d4 = deps();
    expect(await main(["status", "no-such-run"], d4)).not.toBe(0);
    expect(d4.errors()).toMatch(/no-such-run/);
  });

  it("answer records the answer and emits question.answered", async () => {
    const runId = await startRun();
    const store = RunStore.open(repo.dir, runId);
    store.updateState((state) => ({
      ...state,
      questions: [
        {
          id: "Q1",
          station: "specify",
          reason: "spec-conflict",
          text: "Should the filter be case-sensitive?",
          askedAt: new Date().toISOString(),
        },
      ],
    }));

    const d = deps();
    expect(await main(["answer", "Q1", "No, case-insensitive.", "--no-resume"], d)).toBe(0);
    const question = store.loadState().questions[0];
    expect(question?.answer).toBe("No, case-insensitive.");
    expect(question?.answeredAt).toBeDefined();

    const reader = openReadOnly(store.eventsFile);
    try {
      expect(reader.tail(1)[0]).toMatchObject({ type: "question.answered", data: { questionId: "Q1" } });
    } finally {
      reader.close();
    }

    const d2 = deps();
    expect(await main(["answer", "Q404", "x"], d2)).not.toBe(0);
    expect(d2.errors()).toMatch(/Q404/);
  });

  it("resume finishes a run from its persisted station", async () => {
    const runId = await startRun();
    const store = RunStore.open(repo.dir, runId);
    store.updateState((state) => ({
      ...state,
      station: "build",
      completed: ["understand", "specify", "plan"],
    }));

    const d = deps();
    expect(await main(["resume", runId], d)).toBe(0);
    expect(store.loadState().station).toBe("done");

    const reader = openReadOnly(store.eventsFile);
    try {
      const starts = reader
        .tail(100)
        .filter((e) => e.type === "station.start")
        .map((e) => e.station);
      // 8 from the first run, then build..watch from the resume.
      expect(starts.slice(8)).toEqual(["build", "test", "review", "deploy", "watch"]);
    } finally {
      reader.close();
    }
  });
});
