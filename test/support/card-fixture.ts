/**
 * Everything a build-loop test needs: a temp copy of a fixture repo, a run store and event log,
 * a router on the fake LLM server, and the scripted fake OpenCode shim.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { RunStore } from "../../src/core/run-store.js";
import { UsageLog } from "../../src/router/usage.js";
import { EventLog } from "../../src/status/events.js";
import { FakeLlm } from "./fake-llm.js";
import { REPO_ROOT } from "./paths.js";
import { makeRouter, type Fixture } from "./router-fixture.js";
import { tmpRepo, type TmpRepo, type TmpRepoOptions } from "./tmp-repo.js";

export const SHIM = path.join(REPO_ROOT, "test", "support", "fake-opencode.js");

export interface OpenCodeStep {
  edits?: Record<string, string | null>;
  reply?: string;
  exit?: number;
  hang?: boolean;
}

/** A coder's closing JSON line. */
export function reply(status: "done" | "failed" | "blocked", why: string, files: string[] = []): string {
  return JSON.stringify({ status, why, evidence: { files } });
}

export interface CardFixture extends Fixture {
  repo: TmpRepo;
  store: RunStore;
  events: EventLog;
  usage: UsageLog;
  llm: FakeLlm;
  /** Worktrees go here instead of `var/worktrees`. */
  worktreesRoot: string;
  /** Script the fake OpenCode for the next sessions; returns the options to pass to the coder step. */
  script(steps: OpenCodeStep[]): { bin: string; binArgs: string[]; env: Record<string, string> };
  /** Prompts the shim received since the last `script` call. */
  prompts(): { n: number; model: string; prompt: string }[];
  cleanup(): Promise<void>;
}

export async function cardFixture(
  fixture = "sample-app",
  options: TmpRepoOptions = { deps: "none" },
): Promise<CardFixture> {
  const repo = await tmpRepo(fixture, options);
  const scratch = mkdtempSync(path.join(os.tmpdir(), "factory-card-"));
  const store = RunStore.create(repo.dir);
  const events = EventLog.open(store.eventsFile);
  const usage = new UsageLog(store, events);
  const llm = await new FakeLlm().start();
  const routerFixture = makeRouter(llm, { log: usage });
  let scriptFile = "";
  let scripts = 0;

  return {
    ...routerFixture,
    log: routerFixture.log,
    repo,
    store,
    events,
    usage,
    llm,
    worktreesRoot: path.join(scratch, "wt"),
    script(steps) {
      scriptFile = path.join(scratch, `script-${String(++scripts)}.json`);
      writeFileSync(scriptFile, JSON.stringify({ steps }));
      return { bin: process.execPath, binArgs: [SHIM], env: { FAKE_OPENCODE_SCRIPT: scriptFile } };
    },
    prompts() {
      try {
        return readFileSync(`${scriptFile}.prompts.jsonl`, "utf8")
          .split("\n")
          .filter((line) => line.trim() !== "")
          .map((line) => JSON.parse(line) as { n: number; model: string; prompt: string });
      } catch {
        return [];
      }
    },
    async cleanup() {
      events.close();
      await llm.stop();
      rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      await repo.cleanup();
    },
  };
}
