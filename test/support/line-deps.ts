/** Fake `LineDeps` for the M14 line tests: every station records its call; cards commit through real git. */
import type { Failure as FixerFailure } from "../../src/agents/fixer.js";
import type { SpecDoc } from "../../src/agents/spec-doc.js";
import type { Card } from "../../src/core/schemas.js";
import type { RunContext, Station, StationResult } from "../../src/core/station.js";
import type { CardOutcome } from "../../src/orchestrator/card-loop.js";
import type { CardRunner } from "../../src/orchestrator/queue.js";
import type { LineDeps } from "../../src/orchestrator/stations.js";
import { createAcceptanceStation, type Gap } from "../../src/orchestrator/stubs/m11-reviewers.js";
import { createDeployStation, createMergeGate, createWatchStation } from "../../src/orchestrator/stubs/m12-release.js";
import { writeRunReport } from "../../src/orchestrator/stubs/m13-status.js";
import { commitCard, mkCard } from "./line-fixture.js";
import { fixtureSpecText } from "./problem-fixture.js";

export interface IntegrationRound {
  failures: { source: "regression" | "sealed"; test: string; message: string; criteria?: string[] }[];
}

export interface FakeLineOptions {
  cards?: Card[];
  /** Per card: what the runner does. Default: commit. */
  outcome?: (card: Card, attempt: number) => CardOutcome["status"] | "throw";
  /** Integration result per round (1-based). Default green. */
  integration?: (round: number) => IntegrationRound;
  gaps?: (round: number) => Gap[];
  smokeFails?: (round: number) => boolean;
  onBuild?: (card: Card) => void | Promise<void>;
  /** The run store, when the line starts past the stations that would hand it over (resume). */
  store?: RunContext["store"];
}

export interface FakeLine {
  deps: LineDeps;
  calls: string[];
  built: string[];
  fixCalls: FixerFailure[][];
}

export function fakeLine(options: FakeLineOptions = {}): FakeLine {
  const calls: string[] = [];
  const built: string[] = [];
  const fixCalls: FixerFailure[][] = [];
  const attempts = new Map<string, number>();
  let fixN = 0;
  const rec = (name: string, result: StationResult = { ok: true }) => ({
    name: "understand" as const,
    run: (): Promise<StationResult> => {
      calls.push(name);
      return Promise.resolve(result);
    },
  });
  const fixer = {
    fromFailures: (failures: readonly FixerFailure[], _spec: SpecDoc): Promise<Card[]> => {
      fixCalls.push([...failures]);
      fixN += 1;
      const criteria = [...new Set(failures.flatMap((f) => f.criteria ?? []))];
      return Promise.resolve([
        mkCard(`F-${String(fixN)}`, { kind: "fix", priority: 1000, criteria: criteria.length ? criteria : ["AC-1"] }),
      ]);
    },
  };
  const runCard: CardRunner = async (card, io) => {
    const n = (attempts.get(card.id) ?? 0) + 1;
    attempts.set(card.id, n);
    calls.push(`build:${card.id}`);
    await options.onBuild?.(card);
    const what = options.outcome?.(card, n) ?? "committed";
    if (what === "throw") throw new Error(`orchestrator killed while building ${card.id}`);
    if (what === "parked") return { status: "parked", reason: "the escalation ladder is exhausted", attempts: 5 };
    built.push(card.id);
    const commit = await io.mergeLock(() => commitCard(ctxStore!, card));
    return { status: "committed", commit, attempts: 1 };
  };
  let ctxStore: RunContext["store"] | undefined = options.store;
  let intRound = 0;
  const deps: LineDeps = {
    preflight: {
      name: "understand",
      run: (ctx) => {
        ctxStore = ctx.store;
        calls.push("preflight");
        return Promise.resolve({ ok: true });
      },
    },
    spec: {
      name: "specify",
      run: (ctx) => {
        ctxStore = ctx.store;
        calls.push("spec");
        ctx.store.writeText("SPEC.md", fixtureSpecText());
        return Promise.resolve({ ok: true });
      },
    },
    sealedTests: rec("sealed-tests") as Station,
    plan: {
      name: "plan",
      run: (ctx) => {
        ctxStore = ctx.store;
        calls.push("plan");
        for (const card of options.cards ?? [mkCard("C-1")]) ctx.store.writeCard(card);
        return Promise.resolve({ ok: true });
      },
    },
    runCard,
    integration: {
      run: async (ctx) => {
        ctxStore = ctx.store;
        intRound += 1;
        calls.push("integration");
        const round = options.integration?.(intRound) ?? { failures: [] };
        if (round.failures.length === 0) return { ok: true, cards: [], failures: [] };
        const spec = (await import("../../src/agents/spec-doc.js")).parseSpecMd(fixtureSpecText());
        const cards = await fixer.fromFailures(
          round.failures.map((f) => ({ testName: f.test, message: f.message, ...(f.criteria ? { criteria: f.criteria } : {}) })),
          spec,
        );
        for (const card of cards) {
          ctx.store.writeCard(card);
          ctx.store.updateState((s) => ({ ...s, cards: { ...s.cards, [card.id]: { status: "queued", attempts: 0 } } }));
        }
        return { ok: false, next: "build", cards, failures: round.failures };
      },
    },
    acceptance: wrap("acceptance", createAcceptanceStation({ fixer, ...(options.gaps ? { gaps: (_c, r) => options.gaps!(r) } : {}) }), calls),
    mergeGate: wrap("merge-gate", createMergeGate({ required: ["integration", "acceptance"] }), calls),
    deploy: wrap(
      "deploy",
      createDeployStation(
        options.smokeFails
          ? { smoke: (r) => (options.smokeFails!(r) ? { ok: false, checks: [{ name: "GET /api/items", ok: false, detail: "500" }] } : { ok: true, checks: [] }) }
          : {},
      ),
      calls,
    ),
    watch: wrap("watch", createWatchStation(), calls),
    fixer,
    report: async (store) => {
      calls.push("report");
      await writeRunReport(store);
    },
    queue: { pollMs: 10 },
  };
  return { deps, calls, built, fixCalls };
}

function wrap<T extends Station>(name: string, station: T, calls: string[]): T {
  return {
    ...station,
    run: (ctx: RunContext) => {
      calls.push(name);
      return station.run(ctx);
    },
  } as T;
}
