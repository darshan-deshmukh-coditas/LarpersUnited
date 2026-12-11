/** Fake `LineDeps` for the M14 line tests: every station records its call; cards commit through real git. */
import type { Failure as FixerFailure } from "../../src/agents/fixer.js";
import type { SpecDoc } from "../../src/agents/spec-doc.js";
import type { Card } from "../../src/core/schemas.js";
import type { RunContext, Station, StationResult } from "../../src/core/station.js";
import type { CardOutcome } from "../../src/orchestrator/card-loop.js";
import type { CardRunner } from "../../src/orchestrator/queue.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ACCEPTANCE_FILE,
  gapToFailure,
  type AcceptanceStation,
  type Gap,
} from "../../src/agents/reviewers/acceptance.js";
import { parseSpecMd } from "../../src/agents/spec-doc.js";
import type { LineDeps, ReleaseStation } from "../../src/orchestrator/stations.js";
import { runTip, tagNextGood } from "../../src/release/preview.js";
import { queueFixCards } from "../../src/release/rollback.js";
import { goodTag } from "../../src/release/types.js";
import { writeRunReport } from "../../src/status/run-report.js";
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
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- matches the real signature
    fromFailures: (failures: readonly FixerFailure[], _spec: SpecDoc): Promise<Card[]> => {
      fixCalls.push([...failures]);
      fixN += 1;
      const criteria = [...new Set(failures.flatMap((f) => f.criteria ?? []))];
      return Promise.resolve([
        mkCard(`F-${String(fixN)}`, {
          kind: "fix",
          priority: 1000,
          criteria: criteria.length ? criteria : ["AC-1"],
        }),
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
    if (what === "parked")
      return { status: "parked", reason: "the escalation ladder is exhausted", attempts: 5 };
    built.push(card.id);
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- set before the build station runs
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
    sealedTests: rec("sealed-tests"),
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
        const counts = { baseline: 1, now: 1 + intRound };
        if (round.failures.length === 0) return { ok: true, cards: [], failures: [], counts };
        const spec = (await import("../../src/agents/spec-doc.js")).parseSpecMd(fixtureSpecText());
        const cards = await fixer.fromFailures(
          round.failures.map((f) => ({
            testName: f.test,
            message: f.message,
            ...(f.criteria ? { criteria: f.criteria } : {}),
          })),
          spec,
        );
        for (const card of cards) {
          ctx.store.writeCard(card);
          ctx.store.updateState((s) => ({
            ...s,
            cards: { ...s.cards, [card.id]: { status: "queued", attempts: 0 } },
          }));
        }
        return { ok: false, next: "build", cards, failures: round.failures, counts };
      },
    },
    acceptance: wrap("acceptance", fakeAcceptance(fixer, options.gaps), calls),
    mergeGate: wrap("merge-gate", fakeMergeGate(["integration", "acceptance"]), calls),
    deploy: wrap("deploy", fakeDeploy(fixer, options.smokeFails), calls),
    watch: wrap("watch", fakeWatch(), calls),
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
  };
}

type FakeFixer = Pick<LineDeps["fixer"], "fromFailures">;

const readSpec = (ctx: RunContext) => parseSpecMd(readFileSync(path.join(ctx.store.dir, "SPEC.md"), "utf8"));

/**
 * Like M11 `createAcceptanceStation` without the model: gaps become fix cards it writes and queues
 * itself, and it returns `ok: false, next: "build"`; no SPEC.md means blocked (`ok: false`, no cards).
 */
function fakeAcceptance(fixer: FakeFixer, gapsOf?: (round: number) => Gap[]): AcceptanceStation {
  let round = 0;
  return {
    name: "review",
    async run(ctx) {
      round += 1;
      const emit = (type: string, data: unknown) =>
        ctx.events.append({ runId: ctx.store.runId, station: "review", type, data });
      let spec;
      try {
        spec = readSpec(ctx);
      } catch (error) {
        const note = `Acceptance needs SPEC.md: ${error instanceof Error ? error.message : String(error)}`;
        emit("acceptance.blocked", { why: note });
        return { ok: false, note, pass: false, gaps: [], cards: [] };
      }
      const gaps = gapsOf?.(round) ?? [];
      if (gaps.length === 0) {
        ctx.store.writeText(
          ACCEPTANCE_FILE,
          `${JSON.stringify({ fake: true, pass: true, gaps: [] }, null, 2)}
`,
        );
        emit("acceptance.pass", { criteria: spec.criteria.length });
        return { ok: true, note: "acceptance passed (fake)", pass: true, gaps: [], cards: [] };
      }
      const proposed = await fixer.fromFailures(
        gaps.map((g) => gapToFailure(g, spec)),
        spec,
      );
      const known = ctx.store.loadState().cards;
      const cards = proposed.filter((c) => !known[c.id]);
      for (const card of cards) {
        ctx.store.writeCard(card);
        ctx.store.updateState((s) => ({
          ...s,
          cards: { ...s.cards, [card.id]: { status: "queued", attempts: 0 } },
        }));
        emit("fix.created", { cardId: card.id, criteria: card.criteria, title: card.title });
      }
      ctx.store.writeText(
        ACCEPTANCE_FILE,
        `${JSON.stringify({ fake: true, pass: false, gaps }, null, 2)}
`,
      );
      emit("acceptance.gaps", { criteria: gaps.map((g) => g.criterion), cards: cards.length });
      return {
        ok: false,
        next: "build",
        note: `${String(gaps.length)} gap(s) (fake)`,
        pass: false,
        gaps,
        cards,
      };
    },
  };
}

/** Like M12's merge gate, reduced to the gate results: every required one present and green. */
function fakeMergeGate(required: readonly string[]): Station {
  return {
    name: "deploy",
    run(ctx) {
      const gates = ctx.store.loadState().gates;
      const missing = required.filter((name) => !gates[name]);
      const red = required.filter((name) => gates[name] && !gates[name].ok);
      const ok = missing.length === 0 && red.length === 0;
      ctx.events.append({
        runId: ctx.store.runId,
        station: "deploy",
        type: ok ? "merge_gate.pass" : "merge_gate.fail",
        data: { missing, red },
      });
      return Promise.resolve({
        ok,
        note: ok
          ? "merge gate passed (fake)"
          : `merge gate: missing ${missing.join(", ")} red ${red.join(", ")}`,
      });
    },
  };
}

/**
 * Like M12 deploy without a preview: smoke passes → tag `factory/good/<runId>/<n>` and write
 * `release/deploy.json`; smoke fails → queue a fix card through the real `queueFixCards` and return
 * `ok: false, next: "build", rolledBack`.
 */
function fakeDeploy(fixer: FakeFixer, smokeFails?: (round: number) => boolean): ReleaseStation {
  let round = 0;
  return {
    name: "deploy",
    async run(ctx) {
      round += 1;
      const emit = (type: string, data: unknown) =>
        ctx.events.append({ runId: ctx.store.runId, station: "deploy", type, data });
      const tip = await runTip(ctx.store);
      if (smokeFails?.(round)) {
        const reason = "GET /api/items: 500";
        emit("deploy.failed", { commit: tip, reason });
        const proposed = await fixer.fromFailures(
          [{ testName: "deploy: the released build failed", message: reason }],
          readSpec(ctx),
        );
        const cards = queueFixCards(ctx, proposed);
        const restoredTag = goodTag(ctx.store.runId, 0);
        emit("deploy.rolled_back", { restoredTag, reason, cards: cards.map((c) => c.id) });
        return {
          ok: false,
          next: "build",
          rolledBack: { restoredTag, cards },
          note: `smoke failed; rolled back to ${restoredTag} (fake)`,
        };
      }
      const tag = await tagNextGood(ctx.store, tip);
      ctx.store.writeText(
        "release/deploy.json",
        `${JSON.stringify({ fake: true, promoted: true, tag, commit: tip }, null, 2)}
`,
      );
      emit("deploy.promoted", { tag, commit: tip });
      return { ok: true, note: `promoted ${tag} (fake)` };
    },
  };
}

/** Like M12 watch with a quiet window. */
function fakeWatch(): ReleaseStation {
  return {
    name: "watch",
    run(ctx) {
      ctx.events.append({
        runId: ctx.store.runId,
        station: "watch",
        type: "watch.quiet",
        data: { polls: 0 },
      });
      return Promise.resolve({ ok: true, note: "watch window quiet (fake)" });
    },
  };
}
