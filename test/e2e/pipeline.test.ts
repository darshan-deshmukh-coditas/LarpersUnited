// M14.T18, M14.T19: the whole line, end to end, on the sample app with the fake LLM replaying
// test/fixtures/e2e/script.json: `factory run` → SPEC.md → sealed tests red → card → commit →
// sealed tests green → acceptance → merge gate → deploy → promote → RUN_REPORT.md, with status.md.
//
// Real: CLI, state machine, queue, preflight (probes on the fake LLM, real baseline), M07 spec and
// plan stations, M08 test author (red check) and integration (green), M03 runCard with its gates.
// Fakes: the LLM (fake server), OpenCode (scripted shim). Stubs: M10, M11, M12, M13 (STUBS.md).
// The gitleaks gate is left out: the binary isn't installed on dev boxes, and preflight's tool check
// is faked for the same reason. Real runs keep both.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createFixer } from "../../src/agents/fixer.js";
import { createPlanStation } from "../../src/agents/plan.js";
import { parseSpecMd } from "../../src/agents/spec-doc.js";
import { createSpecStation } from "../../src/agents/spec.js";
import { createTestAuthorStation } from "../../src/agents/test-author/station.js";
import { main } from "../../src/cli.js";
import { config, setConfig } from "../../src/core/config.js";
import { RunStore } from "../../src/core/run-store.js";
import { capture } from "../../src/gates/baseline.js";
import { BUILTIN_GATES } from "../../src/gates/index.js";
import { runCard } from "../../src/orchestrator/card-loop.js";
import { git } from "../../src/orchestrator/git.js";
import { resetHooks } from "../../src/orchestrator/hooks.js";
import { createIntegrationStation } from "../../src/orchestrator/integration.js";
import { readBaseline } from "../../src/orchestrator/line-baseline.js";
import { createPreflightStation } from "../../src/orchestrator/preflight.js";
import { buildStationList } from "../../src/orchestrator/stations.js";
import { createAcceptanceStation, installReviewer } from "../../src/orchestrator/stubs/m11-reviewers.js";
import { createDeployStation, createMergeGate, createWatchStation } from "../../src/orchestrator/stubs/m12-release.js";
import { spawnReporter, writeRunReport } from "../../src/orchestrator/stubs/m13-status.js";
import { Budgets } from "../../src/router/budgets.js";
import { Router } from "../../src/router/router.js";
import { UsageLog } from "../../src/router/usage.js";
import { SHIM } from "../support/card-fixture.js";
import { FakeLlm, type FakeReply } from "../support/fake-llm.js";
import { REPO_ROOT } from "../support/paths.js";
import { applyFixturePatch, fixtureSpecText } from "../support/problem-fixture.js";
import { distinctAuthorRegistry, KEYS } from "../support/router-fixture.js";
import { tmpRepo, type TmpRepo } from "../support/tmp-repo.js";

const E2E = path.join(REPO_ROOT, "test", "fixtures", "e2e");
interface Script {
  stations: Record<string, { systemStartsWith?: string[]; answer?: unknown; edits?: Record<string, string>; reply?: unknown }>;
}
const script = JSON.parse(readFileSync(path.join(E2E, "script.json"), "utf8")) as Script;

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
  if (system.startsWith("You are the spec judge")) return { content: JSON.stringify({ spec, disagreements: [] }) };
  if (system.startsWith("You are a spec writer")) return { content: JSON.stringify(spec) };
  for (const name of ["planner", "plan-checker", "test-author"]) {
    const station = script.stations[name];
    if (station?.systemStartsWith?.some((s) => system.startsWith(s))) return { content: JSON.stringify(station.answer) };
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
  const scratch = mkdtempSync(path.join(os.tmpdir(), "factory-e2e-"));
  afterAll(async () => {
    setConfig(undefined);
    resetHooks();
    await llm?.stop();
    await repo?.cleanup();
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("factory run takes the small feature from problem to a promoted, tagged, reported branch", async () => {
    repo = await tmpRepo("sample-app", { deps: "link" });
    llm = await new FakeLlm().start();
    llm.respond = responder;
    const registry = distinctAuthorRegistry(llm.baseUrl);
    const opencodeScript = path.join(scratch, "opencode.json");
    writeFileSync(
      opencodeScript,
      JSON.stringify({ steps: [{ edits: await coderEdits(), reply: JSON.stringify(script.stations["coder"]?.reply) }] }),
    );
    const vault = { root: path.join(scratch, "vault") };
    const worktreesRoot = path.join(scratch, "wt");
    let reporterStarted = false;

    const line = (store: RunStore, events: import("../../src/status/events.js").EventLog) => {
      const usage = new UsageLog(store, events);
      const router = new Router({
        registry,
        budgets: new Budgets(new Map([...registry.providers])),
        log: usage,
        env: KEYS,
        timeoutMs: 10_000,
      });
      const fixer = createFixer({ router, store, budgetTokens: 200_000 });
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
              opencode: { bin: process.execPath, binArgs: [SHIM], env: { FAKE_OPENCODE_SCRIPT: opencodeScript } },
              sessionTimeoutMs: 120_000,
              stallMs: 300_000,
            },
            card,
          ),
        integration: createIntegrationStation({ fixer, vault, root: path.join(scratch, "integration") }),
        acceptance: createAcceptanceStation({ fixer }),
        mergeGate: createMergeGate({ required: ["integration", "acceptance"] }),
        deploy: createDeployStation(),
        watch: createWatchStation(),
        fixer,
        report: writeRunReport,
        installReviewers: ({ ui }) => installReviewer({ ui }),
      });
    };

    const out: string[] = [];
    const code = await main(["run", repo.dir, "--problem", path.join(E2E, "small-feature.md")], {
      indexFile: path.join(scratch, "runs.json"),
      out: (t) => out.push(t),
      err: (t) => out.push(t),
      line,
      reporter: (store) => {
        reporterStarted = true;
        return spawnReporter(store, { intervalMs: 1000 });
      },
    });
    const runId = /run (\S+) in/.exec(out.join(""))?.[1] ?? "";
    const store = RunStore.open(repo.dir, runId);
    if (code !== 0) {
      const { openReadOnly } = await import("../../src/status/events.js");
      const reader = openReadOnly(store.eventsFile);
      const tail = reader.tail(25).map((e) => `${e.station} ${e.type} ${JSON.stringify(e.data).slice(0, 300)}`);
      reader.close();
      expect.fail(`${out.join("")}\n${tail.join("\n")}`);
    }
    const state = store.loadState();
    const has = (rel: string) => existsSync(path.join(store.dir, ...rel.split("/")));

    // T18: every artefact of the line
    expect(state.station).toBe("done");
    expect(has("SPEC.md")).toBe(true);
    const events = (await import("../../src/status/events.js")).openReadOnly(store.eventsFile);
    const types = events.countBy();
    events.close();
    // Sealed tests: written, red on the base commit (the red check keeps only failing tests), green at the end.
    expect(types["sealed.ready"]).toBe(1);
    expect(types["sealed.discarded"]).toBeUndefined();
    expect(state.cards["C-1"]?.status).toBe("committed");
    expect(state.gates["integration"]?.ok).toBe(true);
    expect(state.gates["acceptance"]?.ok).toBe(true);
    expect(types["merge-gate.pass"]).toBe(1);
    expect(types["release.promoted"]).toBe(1);
    const deploy = JSON.parse(readFileSync(path.join(store.dir, "release", "deploy.json"), "utf8")) as { promoted: boolean; tag: string };
    expect(deploy.promoted).toBe(true);
    expect(await git(repo.dir, ["tag", "--list", deploy.tag])).toContain(deploy.tag);
    expect(has("RUN_REPORT.md")).toBe(true);
    expect(readFileSync(path.join(store.dir, "RUN_REPORT.md"), "utf8")).toMatch(/AC-1: done/);
    expect(reporterStarted).toBe(true);
    expect(has("status.md")).toBe(true);
    const log = (await git(repo.dir, ["log", "--format=%s", `factory/${runId}`])).trim().split("\n");
    expect(log[0]).toMatch(/^C-1:/);

    // T19: no human question; nothing outside the card's allowed paths changed
    expect(state.questions).toEqual([]);
    const changed = (await git(repo.dir, ["diff", "--name-only", repo.sha, `factory/${runId}`])).trim().split("\n");
    expect(changed.sort()).toEqual(["server/app.test.ts", "server/app.ts", "src/ItemsPage.tsx"]);
    const status = (await git(repo.dir, ["status", "--porcelain"])).trim().split("\n").filter((l) => l !== "");
    expect(status).toEqual(["?? AGENTS.md"]);
  }, 900_000);
});
