// M14.T18, M14.T19: the whole line, end to end, on the sample app with the fake LLM replaying
// test/fixtures/e2e/script.json: `factory run` → SPEC.md → sealed tests red → card → review → commit
// → sealed tests green → acceptance → merge gate → deploy → promote → watch → RUN_REPORT.md, with
// status.md.
//
// Real, every module connected: CLI, state machine, queue, preflight (probes on the fake LLM, real
// baseline), M07 spec and plan stations, M08 test author (red check) and integration (green), M03
// runCard with its gates, M10 packer (builds the coder prompt), M11 card reviewers and acceptance
// reviewer (answered by the fake LLM), M12 merge gate, deploy (builds and starts the sample app as a
// local preview, smokes it, promotes and tags it) and watch window, M13 run report, reporter process
// and dashboard.
// Fakes: the LLM (fake server), OpenCode (scripted shim). Services are pinned off (Potato, Sunset).
// gitleaks isn't installed on dev boxes: the build loop's gitleaks gate is left out, the merge gate
// gets a passing one, and preflight's tool check is faked for the same reason. Real runs keep all.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { createFixer } from "../../src/agents/fixer.js";
import { createPlanStation } from "../../src/agents/plan.js";
import { createAcceptanceStation } from "../../src/agents/reviewers/acceptance.js";
import { installReviewer } from "../../src/agents/reviewers/review-card.js";
import { parseSpecMd } from "../../src/agents/spec-doc.js";
import { createSpecStation } from "../../src/agents/spec.js";
import { createTestAuthorStation } from "../../src/agents/test-author/station.js";
import { main } from "../../src/cli.js";
import { installPacker } from "../../src/context/index.js";
import { config, loadConfig, setConfig, type Config } from "../../src/core/config.js";
import { RunStore } from "../../src/core/run-store.js";
import { systemClock } from "../../src/core/station.js";
import { capture } from "../../src/gates/baseline.js";
import type { Gate } from "../../src/gates/gate.js";
import { BUILTIN_GATES } from "../../src/gates/index.js";
import { pickFreePort } from "../../src/harness/app-runner.js";
import { runCard } from "../../src/orchestrator/card-loop.js";
import { git } from "../../src/orchestrator/git.js";
import { resetHooks } from "../../src/orchestrator/hooks.js";
import { createIntegrationStation } from "../../src/orchestrator/integration.js";
import { CODER_POOL } from "../../src/orchestrator/ladder.js";
import { readBaseline } from "../../src/orchestrator/line-baseline.js";
import { createPreflightStation } from "../../src/orchestrator/preflight.js";
import { buildStationList } from "../../src/orchestrator/stations.js";
import {
  createDeployStation,
  createMergeGate,
  createWatchStation,
  readPreview,
  stopPreview,
} from "../../src/release/index.js";
import { Budgets } from "../../src/router/budgets.js";
import { Router } from "../../src/router/router.js";
import { UsageLog } from "../../src/router/usage.js";
import { EventLog, openReadOnly } from "../../src/status/events.js";
import { spawnReporter } from "../../src/status/reporter.js";
import { writeRunReport } from "../../src/status/run-report.js";
import { maybeStartDashboard } from "../../src/status/server.js";
import { SHIM } from "../support/card-fixture.js";
import { FakeLlm, type FakeReply } from "../support/fake-llm.js";
import { REPO_ROOT } from "../support/paths.js";
import { applyFixturePatch, fixtureSpecText } from "../support/problem-fixture.js";
import { distinctAuthorRegistry, KEYS } from "../support/router-fixture.js";
import { tmpRepo, type TmpRepo } from "../support/tmp-repo.js";

const E2E = path.join(REPO_ROOT, "test", "fixtures", "e2e");
interface Script {
  stations: Record<
    string,
    { systemStartsWith?: string[]; answer?: unknown; edits?: Record<string, string>; reply?: unknown }
  >;
}
const script = JSON.parse(readFileSync(path.join(E2E, "script.json"), "utf8")) as Script;
/** Script entries matched by system prompt (the spec writer and judge are answered from the fixture spec). */
const SCRIPTED = ["planner", "plan-checker", "test-author", "card-reviewers", "acceptance", "watch-triage"];
/** Lets the reporter child run `src/status/reporter.ts`, as M13's reporter test does. */
const TS_HOOKS = pathToFileURL(path.join(REPO_ROOT, "test", "support", "ts-hooks.mjs")).href;
const REPORTER_TS = path.join(REPO_ROOT, "src", "status", "reporter.ts");
/** gitleaks isn't installed on dev boxes; the merge gate's branch scan gets this passing one. */
const PASSING_GITLEAKS: Gate = {
  name: "gitleaks",
  run: () =>
    Promise.resolve({ ok: true, log: "gitleaks: not installed here (test)", evidence: { files: [] } }),
};

function systemOf(body: Record<string, unknown>): string {
  const messages = (body["messages"] ?? []) as { role: string; content: unknown }[];
  const first = messages.find((m) => m.role === "system");
  return typeof first?.content === "string" ? first.content : "";
}

/** Replay script.json by station. */
function responder(request: { body: Record<string, unknown> }): FakeReply | undefined {
  if (Array.isArray(request.body["tools"])) return { toolCalls: [{ name: "ping", arguments: { ok: true } }] };
  const system = systemOf(request.body);
  const spec = parseSpecMd(fixtureSpecText());
  if (system.startsWith("You are the spec judge"))
    return { content: JSON.stringify({ spec, disagreements: [] }) };
  if (system.startsWith("You are a spec writer")) return { content: JSON.stringify(spec) };
  for (const name of SCRIPTED) {
    const station = script.stations[name];
    if (station?.systemStartsWith?.some((s) => system.startsWith(s))) {
      const answer = station.answer;
      return { content: typeof answer === "string" ? answer : JSON.stringify(answer) };
    }
  }
  return undefined;
}

/** The coder's edits: the fixture patch applied to a scratch copy, plus the script's test edit. */
async function coderEdits(): Promise<Record<string, string>> {
  const copy = await tmpRepo("sample-app", { deps: "none" });
  try {
    await applyFixturePatch(copy.dir);
    const edits: Record<string, string> = {};
    for (const file of ["server/app.ts", "src/ItemsPage.tsx"]) {
      edits[file] = readFileSync(path.join(copy.dir, ...file.split("/")), "utf8");
    }
    return { ...edits, ...script.stations["coder"]?.edits };
  } finally {
    await copy.cleanup();
  }
}

describe("end to end with the fake LLM (M14.T18, M14.T19)", () => {
  let repo: TmpRepo | undefined;
  let llm: FakeLlm | undefined;
  let runStore: RunStore | undefined;
  let reporterPid: number | undefined;
  const scratch = mkdtempSync(path.join(os.tmpdir(), "factory-e2e-"));
  const killReporter = (): void => {
    if (reporterPid === undefined) return;
    try {
      process.kill(reporterPid);
    } catch {
      // Already gone.
    }
    reporterPid = undefined;
  };
  afterAll(async () => {
    killReporter();
    if (runStore) {
      // The preview the deploy station started (only its own pid).
      const events = EventLog.open(runStore.eventsFile);
      await stopPreview({ store: runStore, events, config: config(), clock: systemClock }).catch(
        () => undefined,
      );
      events.close();
    }
    setConfig(undefined);
    resetHooks();
    await llm?.stop();
    await repo?.cleanup();
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("factory run takes the small feature from problem to a promoted, tagged, reported branch", async () => {
    repo = await tmpRepo("sample-app", { deps: "link" });
    // The real config, with services pinned off and the release stations on a free preview port.
    const base = loadConfig({ envFile: path.join(scratch, "no.env"), env: {} });
    const testConfig: Config = {
      ...base,
      factory: {
        ...base.factory,
        services: { potato: "off", sunset: "off" },
        dashboard: { ...base.factory.dashboard, enabled: true },
        release: {
          ...base.factory.release,
          target: { kind: "local-preview" },
          previewPort: await pickFreePort(),
          healthPath: "/api/items",
          pages: ["/"],
          journeys: [],
          startTimeoutSeconds: 180,
          watch: { enabled: true, windowSeconds: 3, pollSeconds: 1 },
        },
      },
    };
    setConfig(testConfig);
    llm = await new FakeLlm().start();
    llm.respond = responder;
    const registry = distinctAuthorRegistry(llm.baseUrl);
    const opencodeScript = path.join(scratch, "opencode.json");
    writeFileSync(
      opencodeScript,
      JSON.stringify({
        steps: [{ edits: await coderEdits(), reply: JSON.stringify(script.stations["coder"]?.reply) }],
      }),
    );
    const vault = { root: path.join(scratch, "vault") };
    const worktreesRoot = path.join(scratch, "wt");
    let dashboardPort: number | undefined;

    const line = (store: RunStore, events: EventLog) => {
      const usage = new UsageLog(store, events);
      const router = new Router({
        registry,
        budgets: new Budgets(new Map([...registry.providers])),
        log: usage,
        env: KEYS,
        timeoutMs: 10_000,
      });
      const fixer = createFixer({ router, store, budgetTokens: 200_000 });
      const services = { potato: "off", sunset: "off" } as const;
      const coderModels = (registry.pools.get(CODER_POOL) ?? []).map((m) => m.ref);
      // M10: the real packer builds each coder prompt.
      installPacker({ runDir: store.dir, services });
      return buildStationList(config().factory, {
        preflight: createPreflightStation({
          router: () => router,
          loadRegistry: () => registry,
          missingTools: () => Promise.resolve([]),
          install: () => Promise.resolve({ ok: true, log: "node_modules linked by the fixture" }),
          baseline: (target, s) => capture(target, { store: s, install: "never" }),
        }),
        spec: createSpecStation({ router }),
        sealedTests: createTestAuthorStation({ router, vault, copyRoot: path.join(scratch, "copies") }),
        plan: createPlanStation({ router }),
        runCard: (card) =>
          runCard(
            {
              store,
              events,
              usage,
              router,
              baseline: readBaseline(store),
              worktreesRoot,
              sunset: "off",
              gates: BUILTIN_GATES.filter((g) => g.name !== "gitleaks"),
              opencode: {
                bin: process.execPath,
                binArgs: [SHIM],
                env: { FAKE_OPENCODE_SCRIPT: opencodeScript },
              },
              sessionTimeoutMs: 120_000,
              stallMs: 300_000,
            },
            card,
          ),
        integration: createIntegrationStation({ fixer, vault, root: path.join(scratch, "integration") }),
        acceptance: createAcceptanceStation({ router, fixer, coderModel: coderModels }),
        mergeGate: createMergeGate({ required: ["integration", "acceptance"], gitleaks: PASSING_GITLEAKS }),
        deploy: createDeployStation({
          fixer,
          root: path.join(scratch, "release"),
          journeysMd: path.join(scratch, "no-journeys.md"),
        }),
        watch: createWatchStation({ fixer, router, windowMs: 3000, pollMs: 1000 }),
        fixer,
        report: (s) => writeRunReport(s, new Date(), { team: config().factory.team }),
        installReviewers: ({ ui }) => {
          installReviewer({ router, store, events, services, config: { ui: { enabled: ui } } });
        },
      });
    };

    const out: string[] = [];
    const code = await main(["run", repo.dir, "--problem", path.join(E2E, "small-feature.md")], {
      config: testConfig,
      indexFile: path.join(scratch, "runs.json"),
      out: (t) => out.push(t),
      err: (t) => out.push(t),
      line,
      reporter: (store) => {
        runStore = store;
        reporterPid = spawnReporter(
          { store, config: config() },
          {
            execArgv: ["--experimental-transform-types", "--no-warnings", "--import", TS_HOOKS],
            script: REPORTER_TS,
            intervalSeconds: 1,
          },
        );
        return { stop: killReporter };
      },
      dashboard: async (store) => {
        const server = await maybeStartDashboard({ store, config: config() }, { port: 0 });
        dashboardPort = server?.port;
        return { close: () => server?.close() ?? Promise.resolve() };
      },
    });
    const runId = /run (\S+) in/.exec(out.join(""))?.[1] ?? "";
    const store = RunStore.open(repo.dir, runId);
    if (code !== 0) {
      const reader = openReadOnly(store.eventsFile);
      const tail = reader
        .tail(25)
        .map((e) => `${e.station} ${e.type} ${JSON.stringify(e.data).slice(0, 300)}`);
      reader.close();
      expect.fail(`${out.join("")}\n${tail.join("\n")}`);
    }
    const state = store.loadState();
    const has = (rel: string) => existsSync(path.join(store.dir, ...rel.split("/")));

    // T18: every artefact of the line
    expect(state.station).toBe("done");
    expect(has("SPEC.md")).toBe(true);
    const events = openReadOnly(store.eventsFile);
    const types = events.countBy();
    events.close();
    // Sealed tests: written, red on the base commit (the red check keeps only failing tests), green at the end.
    expect(types["sealed.ready"]).toBe(1);
    expect(types["sealed.discarded"]).toBeUndefined();
    expect(state.cards["C-1"]?.status).toBe("committed");
    expect(state.gates["integration"]?.ok).toBe(true);
    expect(state.gates["acceptance"]?.ok).toBe(true);
    // M10: the coder's prompt came from the packer.
    expect(has("logs/prompts")).toBe(true);
    // M11: the card reviewers approved C-1 and the acceptance reviewer passed, on another family.
    expect(has("review/C-1.standards.json")).toBe(true);
    expect(has("review/acceptance.json")).toBe(true);
    expect(types["acceptance.pass"]).toBe(1);
    // M12: merge gate green; the preview built, smoked, promoted and tagged; the watch window quiet.
    expect(types["merge.passed"]).toBe(1);
    expect(types["merge.failed"]).toBeUndefined();
    expect(types["deploy.promoted"]).toBe(1);
    expect(types["deploy.rolled_back"]).toBeUndefined();
    expect(types["watch.quiet"]).toBe(1);
    const tip = (await git(repo.dir, ["rev-parse", `factory/${runId}`])).trim();
    const preview = readPreview(store);
    expect(preview?.commit).toBe(tip);
    expect(preview?.tag).toBe(`factory/good/${runId}/1`);
    expect((await git(repo.dir, ["tag", "--points-at", tip])).trim()).toBe(preview?.tag);
    // M13: the run report, the reporter process's status.md and the dashboard.
    expect(has("RUN_REPORT.md")).toBe(true);
    expect(readFileSync(path.join(store.dir, "RUN_REPORT.md"), "utf8")).toMatch(/^\| AC-1: [^|]*\| done \|/m);
    expect(has("status.md")).toBe(true);
    expect(dashboardPort).toBeGreaterThan(0);
    const log = (await git(repo.dir, ["log", "--format=%s", `factory/${runId}`])).trim().split("\n");
    expect(log[0]).toMatch(/^C-1:/);

    // T19: no human question; nothing outside the card's allowed paths changed
    expect(state.questions).toEqual([]);
    const changed = (await git(repo.dir, ["diff", "--name-only", repo.sha, `factory/${runId}`]))
      .trim()
      .split("\n");
    expect(changed.sort()).toEqual(["server/app.test.ts", "server/app.ts", "src/ItemsPage.tsx"]);
    const status = (await git(repo.dir, ["status", "--porcelain"]))
      .trim()
      .split("\n")
      .filter((l) => l !== "");
    expect(status).toEqual(["?? AGENTS.md"]);
  }, 900_000);
});
