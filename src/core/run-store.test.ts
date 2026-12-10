// M01.T05, M01.T06: the run folder and atomic state.json writes.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { tmpRepo, type TmpRepo } from "../../test/support/tmp-repo.js";
import { run } from "../../test/support/run.js";
import { loadConfig, setConfig } from "./config.js";
import { RunStore } from "./run-store.js";
import type { Card, Envelope } from "./schemas.js";

let repo: TmpRepo;

beforeAll(async () => {
  repo = await tmpRepo("sample-app", { deps: "none" });
});

afterAll(async () => {
  await repo.cleanup();
});

afterEach(() => {
  setConfig(undefined);
});

describe("M01.T05 RunStore.create", () => {
  it("makes the run folder with state.json, cards/, envelopes/ and logs/", () => {
    const store = RunStore.create(repo.dir);
    const dir = path.join(repo.dir, ".factory", "runs", store.runId);

    expect(store.dir).toBe(dir);
    expect(existsSync(path.join(dir, "state.json"))).toBe(true);
    for (const sub of ["cards", "envelopes", "logs"]) {
      expect(statSync(path.join(dir, sub)).isDirectory()).toBe(true);
    }

    const state = store.loadState();
    expect(state.runId).toBe(store.runId);
    expect(state.target).toBe(path.resolve(repo.dir));
    expect(state.station).toBe("understand");
    expect(state.completed).toEqual([]);
  });

  it("gives each run its own id and folder", () => {
    const a = RunStore.create(repo.dir);
    const b = RunStore.create(repo.dir);
    expect(a.runId).not.toBe(b.runId);
  });

  it("keeps .factory/ out of git through .git/info/exclude", async () => {
    RunStore.create(repo.dir);
    const exclude = readFileSync(path.join(repo.dir, ".git", "info", "exclude"), "utf8");
    expect(exclude.split(/\r?\n/)).toContain(".factory/");
    expect(exclude.split(/\r?\n/).filter((line) => line === ".factory/")).toHaveLength(1);
    const status = await run("git", ["status", "--porcelain"], { cwd: repo.dir });
    expect(status.stdout.trim()).toBe("");
  });

  it("opens an existing run and rejects an unknown one", () => {
    const store = RunStore.create(repo.dir);
    expect(RunStore.open(repo.dir, store.runId).loadState().runId).toBe(store.runId);
    expect(() => RunStore.open(repo.dir, "no-such-run")).toThrow(/no-such-run/);
  });

  it("writes cards, envelopes and logs with secrets masked", () => {
    setConfig(loadConfig({ envFile: "missing.env", env: { GROQ_API_KEY: "gsk-very-secret" } }));
    const store = RunStore.create(repo.dir);

    const card: Card = {
      id: "C01",
      title: "List items",
      kind: "build",
      criteria: ["AC-1"],
      layers: ["route"],
      allowedFiles: ["server/app.ts"],
      targetSymbols: [],
      ruleIds: [],
      testCommand: "npm test",
      dependsOn: [],
      priority: 1,
      contextTier: "S",
    };
    const cardPath = store.writeCard(card);
    expect(JSON.parse(readFileSync(cardPath, "utf8"))).toEqual(card);

    const envelope: Envelope = {
      agent: "coder",
      model: "m",
      station: "build",
      cardId: "C01",
      status: "done",
      why: "Used key gsk-very-secret to call the model.",
      evidence: { files: [] },
      payload: null,
    };
    const envPath = store.writeEnvelope(envelope);
    expect(path.dirname(envPath)).toBe(path.join(store.dir, "envelopes"));
    expect(readFileSync(envPath, "utf8")).not.toContain("gsk-very-secret");
    expect(path.basename(store.writeEnvelope(envelope))).not.toBe(path.basename(envPath));

    const logPath = store.writeLog("build.log", "Authorization: Bearer abc.def\nkey=gsk-very-secret");
    expect(readFileSync(logPath, "utf8")).toBe("Authorization: Bearer ***\nkey=***");
    expect(() => store.writeLog("../escape.log", "x")).toThrow();
  });

  it("rejects an invalid card", () => {
    const store = RunStore.create(repo.dir);
    expect(() => store.writeCard({ id: "C02" } as unknown as Card)).toThrow();
  });
});

describe("M01.T06 saveState is atomic", () => {
  it("leaves the old state.json readable when a crash hits between temp write and rename", () => {
    const store = RunStore.create(repo.dir);
    const before = store.loadState();

    expect(() => {
      store.saveState(
        { ...before, station: "build", completed: ["understand", "specify", "plan"] },
        {
          beforeRename: () => {
            throw new Error("simulated crash");
          },
        },
      );
    }).toThrow("simulated crash");

    const after = RunStore.open(repo.dir, store.runId).loadState();
    expect(after).toEqual(before);
  });

  it("replaces state.json and leaves no temp files on success", () => {
    const store = RunStore.create(repo.dir);
    const state = store.loadState();
    store.saveState({ ...state, station: "plan", completed: ["understand", "specify"] });
    expect(store.loadState().station).toBe("plan");
    expect(readdirSync(store.dir).filter((name) => name.includes(".tmp"))).toEqual([]);
  });

  it("refuses to save an invalid state", () => {
    const store = RunStore.create(repo.dir);
    const state = store.loadState();
    expect(() => {
      store.saveState({ ...state, station: "nowhere" as never });
    }).toThrow();
    expect(store.loadState().station).toBe("understand");
  });
});
