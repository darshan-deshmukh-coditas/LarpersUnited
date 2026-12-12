// M02.T15: every call leaves one cost.jsonl line and one model.call event, and no key.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, setConfig } from "../core/config.js";
import { RunStore } from "../core/run-store.js";
import { EventLog } from "../status/events.js";
import { startFakeLlm, type FakeLlm } from "../../test/support/fake-llm.js";
import { KEYS, makeRouter } from "../../test/support/router-fixture.js";
import { UsageLog, type UsageRecord } from "./usage.js";

let llm: FakeLlm;
let dir: string;
let store: RunStore;
let events: EventLog;
let usage: UsageLog;

beforeEach(async () => {
  llm = await startFakeLlm();
  dir = mkdtempSync(path.join(os.tmpdir(), "usage-"));
  store = RunStore.create(dir);
  events = EventLog.open(store.eventsFile);
  usage = new UsageLog(store, events);
  setConfig(
    loadConfig({
      envFile: path.join(dir, "none.env"),
      configFile: path.join(dir, "none.yaml"),
      env: { GEMINI_API_KEY: KEYS.GEMINI_API_KEY },
    }),
  );
});

afterEach(async () => {
  setConfig(undefined);
  events.close();
  await llm.stop();
  rmSync(dir, { recursive: true, force: true });
});

const lines = (): UsageRecord[] =>
  readFileSync(path.join(store.dir, "cost.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as UsageRecord);

describe("usage log (M02.T15)", () => {
  it("appends one cost.jsonl line and one model.call event per attempt, with tokens and ms", async () => {
    const { router } = makeRouter(llm, { log: usage });
    llm
      .script("a1", { fault: "429" })
      .script("b1", { content: "hi", usage: { prompt_tokens: 30, completion_tokens: 6 } });
    await router.call({
      pool: "think-M",
      station: "build",
      cardId: "C1",
      messages: [{ role: "user", content: "x" }],
    });

    const rows = lines();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      station: "build",
      cardId: "C1",
      model: "a1@pa",
      provider: "pa",
      status: "rate",
      cost: 0,
    });
    expect(rows[1]).toMatchObject({ model: "b1@pb", tokensIn: 30, tokensOut: 6, status: "ok", cost: 0 });
    expect(typeof rows[1]?.ms).toBe("number");

    const stored = events.tail(10);
    expect(stored.map((e) => e.type)).toEqual([
      "model.start",
      "model.call",
      "model.429",
      "model.fallback",
      "model.start",
      "model.call",
    ]);
    const last = stored.at(-1);
    expect(last).toMatchObject({ station: "build", cardId: "C1" });
    expect(last?.data).toMatchObject({ model: "b1@pb", provider: "pb", tokensIn: 30, tokensOut: 6 });
    expect((last?.data as { ms: number }).ms).toBeGreaterThanOrEqual(0);
  });

  it("never writes an API key to either place", async () => {
    const { router } = makeRouter(llm, { log: usage });
    await router.call({ pool: "think-M", station: "build", messages: [{ role: "user", content: "x" }] });
    // a record that tries to carry a key is masked on the way out
    usage.call({
      ts: new Date().toISOString(),
      station: "build",
      model: `leaky-${KEYS.GEMINI_API_KEY}`,
      provider: "pa",
      tokensIn: 1,
      tokensOut: 1,
      ms: 1,
      status: "ok",
      cost: 0,
    });
    const text = readFileSync(path.join(store.dir, "cost.jsonl"), "utf8");
    expect(text).not.toContain(KEYS.GEMINI_API_KEY);
    expect(text).toContain("***");
    expect(JSON.stringify(events.tail(10))).not.toContain(KEYS.GEMINI_API_KEY);
  });

  it("totals by model and by station", async () => {
    const { router } = makeRouter(llm, { log: usage });
    llm.script(
      "a1",
      { usage: { prompt_tokens: 10, completion_tokens: 5 } },
      { usage: { prompt_tokens: 20, completion_tokens: 5 } },
    );
    await router.call({ pool: "think-M", station: "specify", messages: [{ role: "user", content: "x" }] });
    await router.call({ pool: "think-M", station: "build", messages: [{ role: "user", content: "x" }] });
    const totals = usage.totals();
    expect(totals.total).toMatchObject({ calls: 2, tokensIn: 30, tokensOut: 10 });
    expect(totals.byModel["a1@pa"]).toMatchObject({ calls: 2, tokensIn: 30 });
    expect(totals.byStation["specify"]).toMatchObject({ calls: 1, tokensIn: 10 });
    expect(totals.byStation["build"]).toMatchObject({ calls: 1, tokensIn: 20 });
  });

  it("totals of a run with no calls is empty", () => {
    expect(usage.totals().total).toEqual({ calls: 0, tokensIn: 0, tokensOut: 0, ms: 0 });
  });
});
