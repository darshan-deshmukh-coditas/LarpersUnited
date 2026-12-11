/** A run context on a temp copy of the sample app with a router on the fake LLM (M07 tests). */
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadConfig, type Config } from "../../src/core/config.js";
import { RunStore } from "../../src/core/run-store.js";
import { systemClock, type RunContext } from "../../src/core/station.js";
import { UsageLog } from "../../src/router/usage.js";
import { EventLog } from "../../src/status/events.js";
import { FakeLlm } from "./fake-llm.js";
import { REPO_ROOT } from "./paths.js";
import { distinctAuthorRegistry, makeRouter, type Fixture } from "./router-fixture.js";
import { tmpRepo, type TmpRepo } from "./tmp-repo.js";

export interface ManagerFixture extends Fixture {
  repo: TmpRepo;
  store: RunStore;
  events: EventLog;
  llm: FakeLlm;
  ctx: RunContext;
  /** Copy `test/fixtures/problems/<name>.md` to `<run>/PROBLEM.md`; returns its text. */
  useProblem(name: string): string;
  cleanup(): Promise<void>;
}

export const problemText = (name: string): string =>
  readFileSync(path.join(REPO_ROOT, "test", "fixtures", "problems", `${name}.md`), "utf8");

export interface ManagerOptions {
  /** `code-S` is one family and `think-M` has another, so the sealed test author can be picked. */
  distinctAuthor?: boolean;
  /** `link` installs the sample app's cached node_modules so tests can run in the repo. Default `none`. */
  deps?: "link" | "none";
  council?: boolean;
  services?: { potato?: "auto" | "stub" | "off"; sunset?: "auto" | "on" | "off" };
}

export async function managerFixture(options: ManagerOptions = {}): Promise<ManagerFixture> {
  const repo = await tmpRepo("sample-app", { deps: options.deps ?? "none" });
  const store = RunStore.create(repo.dir);
  const events = EventLog.open(store.eventsFile);
  const usage = new UsageLog(store, events);
  const llm = await new FakeLlm().start();
  const routerFixture = makeRouter(llm, {
    log: usage,
    ...(options.distinctAuthor ? { registry: distinctAuthorRegistry(llm.baseUrl) } : {}),
  });
  const base = loadConfig({ envFile: "missing.env", configFile: "missing.yaml", env: {} });
  const config: Config = {
    ...base,
    factory: {
      ...base.factory,
      spec: { council: options.council ?? true },
      services: { ...base.factory.services, ...options.services },
    },
  };
  const ctx: RunContext = { store, events, config, clock: systemClock };
  return {
    ...routerFixture,
    log: routerFixture.log,
    repo,
    store,
    events,
    llm,
    ctx,
    useProblem(name) {
      const text = problemText(name);
      store.writeText("PROBLEM.md", text);
      return text;
    },
    async cleanup() {
      events.close();
      await llm.stop();
      await repo.cleanup();
    },
  };
}
