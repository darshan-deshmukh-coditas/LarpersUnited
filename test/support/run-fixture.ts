/**
 * A seeded run folder for M13 tests: `test/fixtures/runs/sample/` copied into a temp git repo, with
 * `events.db` seeded from `events.json` (kept as JSON so no binary lives in git) and three commits
 * on the run branch `factory/<runId>`.
 */
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RunStore } from "../../src/core/run-store.js";
import type { StationName } from "../../src/core/schemas.js";
import { EventLog } from "../../src/status/events.js";
import { fixturePath } from "./paths.js";

export const SAMPLE_RUN_ID = "20261211-100000-abc123";
/** The fixture's minute 0. */
export const T0 = Date.parse("2026-12-11T10:00:00.000Z");
export const at = (minute: number): Date => new Date(T0 + minute * 60_000);

interface SeedEvent {
  minute: number;
  station: StationName;
  cardId?: string;
  type: string;
  data?: unknown;
}

export interface SampleRun {
  target: string;
  runId: string;
  store: RunStore;
  /** Commits on `factory/<runId>` past the base. */
  commits: number;
  cleanup: () => Promise<void>;
}

const GIT = [
  "-c",
  "user.name=factory-test",
  "-c",
  "user.email=factory-test@localhost",
  "-c",
  "commit.gpgsign=false",
];

export async function sampleRun(): Promise<SampleRun> {
  const target = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "factory-m13-")));
  const git = (...args: string[]): void => {
    execFileSync("git", [...GIT, ...args], { cwd: target, stdio: "ignore" });
  };
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(target, "README.md"), "# sample\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "baseline");
  git("checkout", "-q", "-b", `factory/${SAMPLE_RUN_ID}`);
  for (const n of [1, 2, 3]) git("commit", "-q", "--allow-empty", "-m", `card ${String(n)}`);
  git("checkout", "-q", "main");

  const source = fixturePath(path.join("runs", "sample"));
  const dir = path.join(target, ".factory", "runs", SAMPLE_RUN_ID);
  cpSync(source, dir, { recursive: true });
  rmSync(path.join(dir, "events.json"));
  const stateFile = path.join(dir, "state.json");
  writeFileSync(
    stateFile,
    readFileSync(stateFile, "utf8").replace("__TARGET__", target.replace(/\\/g, "\\\\")),
  );

  const seed = JSON.parse(readFileSync(path.join(source, "events.json"), "utf8")) as SeedEvent[];
  const log = EventLog.open(path.join(dir, "events.db"));
  try {
    for (const e of seed) {
      log.append({
        runId: SAMPLE_RUN_ID,
        station: e.station,
        ...(e.cardId === undefined ? {} : { cardId: e.cardId }),
        type: e.type,
        data: e.data ?? null,
        ts: at(e.minute).toISOString(),
      });
    }
  } finally {
    log.close();
  }

  return {
    target,
    runId: SAMPLE_RUN_ID,
    store: RunStore.open(target, SAMPLE_RUN_ID),
    commits: 3,
    cleanup: () => fs.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
  };
}
