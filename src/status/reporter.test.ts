// M13.T09, M13.T10: the two §9 Fri night checks for the status reporter.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "../../test/support/paths.js";
import { sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import { readEvents } from "./trail.js";
import { STATUS_FILE, tick } from "./reporter.js";

const SHAPE =
  /^# status · team .+ · \d\d:\d\d\ntask:      .+\nstation:   (understand|specify|plan|build|test|review|deploy|watch)\ntests:     .+\ncommits:   \d+ so far\ncost:      \$\d+\.\d\d so far\nstuck on:  .+\n/;

const HOOKS = pathToFileURL(path.join(REPO_ROOT, "test", "support", "ts-hooks.mjs")).href;
const children: ChildProcess[] = [];
let run: SampleRun;

beforeAll(async () => {
  run = await sampleRun();
});
afterEach(() => {
  for (const child of children.splice(0)) child.kill();
});
afterAll(async () => {
  await run.cleanup();
});

const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe("M13.T09 a status block in the exact shape, every interval", () => {
  it("the reporter process with a 2 s interval writes status.md 3+ times with increasing timestamps", async () => {
    const child = spawn(
      process.execPath,
      [
        "--experimental-transform-types",
        "--no-warnings",
        "--import",
        HOOKS,
        path.join(REPO_ROOT, "src", "status", "reporter.ts"),
        run.target,
        run.runId,
        "--interval",
        "2",
      ],
      { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    children.push(child);
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));

    const file = path.join(run.store.dir, STATUS_FILE);
    const seen: number[] = [];
    const deadline = Date.now() + 20_000;
    while (seen.length < 3 && Date.now() < deadline) {
      if (existsSync(file)) {
        const mtime = statSync(file).mtimeMs;
        if (seen.at(-1) !== mtime) {
          seen.push(mtime);
          expect(readFileSync(file, "utf8")).toMatch(SHAPE);
        }
      }
      await sleep(100);
    }
    expect(seen.length, stderr).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1] ?? 0);
    expect(existsSync(path.join(run.store.logsDir, "reporter.pid"))).toBe(true);
    const blocks = stdout.split(/(?=^# status · )/m).filter((b) => b.trim() !== "");
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    for (const block of blocks) expect(block).toMatch(SHAPE);
  }, 30_000);
});

describe("M13.T10 a killed orchestrator shows up as no progress", () => {
  it("after the fake orchestrator dies and 4+ minutes pass, status.md says no progress", async () => {
    // A fake orchestrator: appends a build event every 100 ms to the run's events.db.
    const script = `
      const Database = require("better-sqlite3");
      const db = new Database(process.argv[1]);
      db.pragma("busy_timeout = 5000");
      const insert = db.prepare("INSERT INTO events (ts, run_id, station, card_id, type, data) VALUES (?, ?, 'build', 'C02', 'card.attempt', 'null')");
      setInterval(() => insert.run(new Date().toISOString(), process.argv[2]), 100);
    `;
    const child = spawn(process.execPath, ["-e", script, run.store.eventsFile, run.runId], {
      cwd: REPO_ROOT,
      stdio: "ignore",
      windowsHide: true,
    });
    children.push(child);
    const before = readEvents(run.store.dir).length;
    const deadline = Date.now() + 10_000;
    while (readEvents(run.store.dir).length < before + 3 && Date.now() < deadline) await sleep(100);
    expect(readEvents(run.store.dir).length).toBeGreaterThanOrEqual(before + 3);

    const alive = tick(run.target, run.runId, { now: new Date() });
    expect(alive).not.toMatch(/no progress/);

    child.kill();
    await new Promise((resolve) => child.once("exit", resolve));
    const last = readEvents(run.store.dir).at(-1);
    expect(last).toBeDefined();

    // Advance the clock past 4 minutes from the last event.
    const later = new Date(Date.parse(last?.ts ?? "") + 5 * 60_000 + 1_000);
    const text = tick(run.target, run.runId, { now: later });
    expect(text).toMatch(SHAPE);
    expect(text).toContain("stuck on:  no progress for 5 min (last: build)");
    expect(readFileSync(path.join(run.store.dir, STATUS_FILE), "utf8")).toBe(text);
  }, 30_000);
});
