/** A run on a temp git copy of the sample app, plus helpers for the M14 line tests. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, type Config, type FactoryConfig } from "../../src/core/config.js";
import { RunStore } from "../../src/core/run-store.js";
import type { Card } from "../../src/core/schemas.js";
import type { Clock, RunContext } from "../../src/core/station.js";
import { git } from "../../src/orchestrator/git.js";
import { EventLog } from "../../src/status/events.js";

export interface TmpRepo {
  dir: string;
  sha: string;
  cleanup(): Promise<void>;
}

/** A tiny git repo (one commit on main): the line tests need git, not the sample app. */
export async function tinyRepo(): Promise<TmpRepo> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "factory-line-"));
  writeFileSync(path.join(dir, "README.md"), "# target\n");
  await git(dir, ["init", "-q", "-b", "main"]);
  await git(dir, ["add", "-A"]);
  await git(dir, [
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "--no-verify",
    "-m",
    "baseline",
  ]);
  const sha = (await git(dir, ["rev-parse", "HEAD"])).trim();
  return {
    dir,
    sha,
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      return Promise.resolve();
    },
  };
}

export interface LineFixture {
  repo: TmpRepo;
  store: RunStore;
  events: EventLog;
  config: Config;
  clock: Clock & { set(ms: number): void; advanceMinutes(m: number): void };
  ctx: RunContext;
  cleanup(): Promise<void>;
}

export type FactoryOverrides = { [K in keyof FactoryConfig]?: Partial<FactoryConfig[K]> };

export function testConfig(over: FactoryOverrides = {}, env: Record<string, string> = {}): Config {
  const base = loadConfig({ envFile: "missing.env", configFile: "missing.yaml", env });
  const factory = { ...base.factory } as Record<string, unknown>;
  for (const [key, value] of Object.entries(over)) {
    factory[key] = { ...(factory[key] as object), ...(value as object) };
  }
  return { ...base, factory: factory as FactoryConfig };
}

export async function lineFixture(
  options: { factory?: FactoryOverrides; env?: Record<string, string>; windowMinutes?: number } = {},
): Promise<LineFixture> {
  const repo = await tinyRepo();
  let nowMs = Date.parse("2026-12-12T09:00:00.000Z");
  const clock = {
    now: () => new Date(nowMs),
    set: (ms: number) => (nowMs = ms),
    advanceMinutes: (m: number) => (nowMs += m * 60_000),
  };
  const store = RunStore.create(repo.dir, {
    now: clock.now(),
    ...(options.windowMinutes === undefined ? {} : { windowMinutes: options.windowMinutes }),
  });
  const events = EventLog.open(store.eventsFile);
  const config = testConfig(options.factory, options.env);
  const ctx: RunContext = { store, events, config, clock };
  return {
    repo,
    store,
    events,
    config,
    clock,
    ctx,
    async cleanup() {
      events.close();
      await repo.cleanup();
    },
  };
}

export function mkCard(id: string, over: Partial<Card> = {}): Card {
  return {
    id,
    title: `card ${id}`,
    kind: "build",
    criteria: ["AC-1"],
    layers: ["service"],
    allowedFiles: [`server/${id}.ts`],
    targetSymbols: [],
    ruleIds: [],
    testCommand: "npm test",
    dependsOn: [],
    priority: 0,
    contextTier: "S",
    ...over,
  };
}

/** Land `card` on the run branch as one commit (a stand-in for M03 `land`; plumbing only, no checkout). */
export async function commitCard(store: RunStore, card: Card): Promise<string> {
  const ref = `refs/heads/factory/${store.runId}`;
  const parent = (
    await git(store.target, ["rev-parse", "--verify", "--quiet", ref]).catch(() =>
      git(store.target, ["rev-parse", "HEAD"]),
    )
  ).trim();
  const sha = (
    await git(store.target, [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit-tree",
      `${parent}^{tree}`,
      "-p",
      parent,
      "-m",
      card.id,
    ])
  ).trim();
  await git(store.target, ["update-ref", ref, sha]);
  return sha;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
