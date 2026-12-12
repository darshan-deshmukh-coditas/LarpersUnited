// Dashboard home server: rich read-only run views, and the three write actions (start, answer,
// resume) with input validation and local-only (Host/Origin) checks. The pipeline launch is faked.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { at, sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import { RunIndex } from "../core/run-index.js";
import { RunStore } from "../core/run-store.js";
import type { Question } from "../core/schemas.js";
import { ActionError, answerAndResume, type ActionDeps, type LaunchRequest } from "./actions.js";
import type { CardDetail, RunDetail, RunSummary } from "./run-view.js";
import { startDashboard, type DashboardServer } from "./server.js";

describe("dashboard run views (read-only)", () => {
  let run: SampleRun;
  let server: DashboardServer;
  let base: string;

  beforeAll(async () => {
    run = await sampleRun();
    mkdirSync(path.join(run.store.logsDir, "prompts"), { recursive: true });
    writeFileSync(path.join(run.store.logsDir, "prompts", "C02-1.json"), '{"text":"Bearer example-token"}');
    writeFileSync(
      path.join(run.store.dir, "logs", "services.json"),
      JSON.stringify({ potato: "stub", sunset: "off", notes: ["sunset registry offline"] }),
    );
    writeFileSync(
      path.join(run.store.dir, "review", "C02.standards.json"),
      JSON.stringify({
        agent: "reviewer-standards",
        model: "m1@p1",
        station: "review",
        cardId: "C02",
        status: "failed",
        why: "standards review found 1 blocker/major finding(s).",
        evidence: { files: ["src/C02.ts"] },
        payload: {
          findings: [
            {
              reviewer: "standards",
              severity: "major",
              message: "Use the shared baseApi.",
              file: "src/C02.ts",
              line: 4,
            },
          ],
          dropped: [],
        },
      }),
    );
    server = await startDashboard({
      target: run.target,
      runId: run.runId,
      port: 0,
      indexFile: path.join(run.target, "no-index.json"),
      now: () => at(12),
      modelsFile: path.join(run.target, "no-models.yaml"),
    });
    base = `http://127.0.0.1:${String(server.port)}`;
  });
  afterAll(async () => {
    await server.close();
    await run.cleanup();
  });

  it("GET /api/run explains the pipeline, KPIs, cards, criteria, services and usage from the trail", async () => {
    const detail = (await (await fetch(`${base}/api/run`)).json()) as RunDetail;
    expect(detail.runId).toBe(run.runId);
    expect(detail.lifecycle).toBe("running");
    expect(detail.canResume).toBe(false);
    const status = Object.fromEntries(detail.stages.map((s) => [s.id, s.status]));
    expect(status).toMatchObject({
      preflight: "done",
      spec: "done",
      plan: "done",
      integration: "done",
      build: "active",
      deploy: "pending",
    });
    expect(detail.stages.every((s) => s.description.length > 20 && s.plain.length > 0)).toBe(true);
    expect(detail.stage).toBe("build");
    expect(detail.headline).toBe("Building feature 3 of 4");
    expect(detail.progress).toBeGreaterThan(20);
    expect(detail.progress).toBeLessThan(100);
    expect(detail.kpis.cards).toMatchObject({ total: 4, committed: 1, parked: 1, building: 1, queued: 1 });
    expect(detail.kpis.criteria.total).toBe(4);
    expect(detail.kpis.commits).toBe(3);
    expect(detail.kpis.calls).toBe(4);
    expect(detail.kpis.r429).toBe(1);
    expect(detail.clock.phase).toBe("normal");
    expect(detail.clock.elapsedMinutes).toBe(12);
    const c02 = detail.cards.find((c) => c.id === "C02");
    expect(c02).toMatchObject({
      status: "building",
      rung: 2,
      lastGate: { gate: "lint", ok: false, headline: "2 errors" },
      findings: { major: 1 },
    });
    expect(detail.cards.find((c) => c.id === "C01")?.commit).toBe("abc1234");
    expect(detail.services).toMatchObject({ potato: "stub", sunset: "off" });
    expect(detail.usage.byModel.find((m) => m.name === "m2@p2")).toMatchObject({ calls: 2, r429: 1 });
    expect(detail.usage.byProvider.map((m) => m.name).sort()).toEqual(["p1", "p2"]);
    expect(detail.notes[0]?.message).toMatch(/named export/);
  });

  it("GET /api/cards/:id has attempts, gates, reviewer findings and calls; unknown is 404", async () => {
    const card = (await (await fetch(`${base}/api/cards/C02`)).json()) as CardDetail;
    expect(card.card?.title).toBe("RTK endpoint for risk filters");
    expect(card.gates.map((g) => `${g.gate}:${String(g.ok)}`)).toEqual(["lint:false"]);
    expect(card.attempts.at(-1)).toMatchObject({ rung: 2, outcome: "running" });
    expect(card.reviews[0]).toMatchObject({
      reviewer: "standards",
      findings: [{ severity: "major", file: "src/C02.ts", line: 4 }],
    });
    expect(card.calls).toHaveLength(1);
    expect((await fetch(`${base}/api/cards/NOPE`)).status).toBe(404);
  });

  it("GET /api/spec, /api/report, /api/logs and /api/runs never write", async () => {
    const spec = (await (await fetch(`${base}/api/spec`)).json()) as {
      exists: boolean;
      criteria: { id: string; done: boolean; reason: string }[];
    };
    expect(spec.exists).toBe(true);
    expect(spec.criteria.map((c) => c.id)).toEqual(["AC-1", "AC-2", "AC-3", "AC-4"]);
    expect(spec.criteria.find((c) => c.id === "AC-2")).toMatchObject({
      done: false,
      reason: "C02 is building; C04 is queued",
    });

    const report = (await (await fetch(`${base}/api/report`)).json()) as {
      written: boolean;
      markdown: string;
    };
    expect(report.written).toBe(false);
    expect(report.markdown).toMatch(/^# Run report/);
    expect(existsSync(path.join(run.store.dir, "RUN_REPORT.md"))).toBe(false);

    const log = (await (await fetch(`${base}/api/logs/services.json`)).json()) as { text: string };
    expect(log.text).toMatch(/potato/);
    const detail = (await (await fetch(`${base}/api/run`)).json()) as RunDetail;
    const name = "prompts/C02-1.json";
    expect(detail.logs.map((entry) => entry.name)).toContain(name);
    const prompt = await fetch(`${base}/api/logs/${encodeURIComponent(name)}`);
    expect(await prompt.json()).toMatchObject({ name, text: '{"text":"Bearer ***"}' });
    expect((await fetch(`${base}/api/logs/..%2Fstate.json`)).status).toBe(404);

    const runs = (await (await fetch(`${base}/api/runs`)).json()) as RunSummary[];
    expect(runs.map((r) => r.runId)).toEqual([run.runId]);
    expect((await fetch(`${base}/api/run?run=nope`)).status).toBe(404);
  });
});

describe("dashboard actions: start, answer, resume", () => {
  let home: DashboardServer;
  let url: string;
  let other: SampleRun;
  let repo: string;
  const launched: LaunchRequest[] = [];
  const alive = new Set<number>();
  const killed: number[] = [];
  const indexFile = (): string => path.join(other.target, "runs.json");
  const post = (route: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${url}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    other = await sampleRun();
    const statePath = path.join(other.store.dir, "state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8")) as {
      questions: unknown[];
      cards: Record<string, { status: string; attempts: number }>;
    };
    state.questions = [
      {
        id: "q-1",
        station: "build",
        cardId: "C03",
        reason: "ladder-exhausted",
        text: "C03 keeps failing lint. Skip it?",
        askedAt: at(11).toISOString(),
        blocks: ["C04"],
      },
    ];
    state.cards.C04 = { status: "paused", attempts: 0 };
    writeFileSync(statePath, JSON.stringify(state));
    new RunIndex(indexFile()).record({
      runId: other.runId,
      target: other.target,
      startedAt: at(0).toISOString(),
    });
    repo = mkdtempSync(path.join(os.tmpdir(), "factory-home-"));
    execFileSync("git", ["init", "-q"], { cwd: repo });
    home = await startDashboard({
      port: 0,
      indexFile: indexFile(),
      // An hour after the real clock: the answer below is logged at real time, then the run is stale.
      now: () => new Date(Date.now() + 60 * 60_000),
      modelsFile: path.join(other.target, "no-models.yaml"),
      launcher: (request) => {
        launched.push(request);
        const pid = 40_000 + launched.length;
        alive.add(pid);
        return { pid, command: `fake ${request.mode}` };
      },
      isAlive: (pid) => alive.has(pid),
      killer: (pid) => {
        killed.push(pid);
        alive.delete(pid);
      },
    });
    url = `http://127.0.0.1:${String(home.port)}`;
  });
  afterAll(async () => {
    await home.close();
    await other.cleanup();
    rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("a home server with no default run serves the index's newest run", async () => {
    const detail = (await (await fetch(`${url}/api/run`)).json()) as RunDetail;
    expect(detail.runId).toBe(other.runId);
    expect(detail.lifecycle).toBe("waiting");
    expect(detail.questions[0]).toMatchObject({ id: "q-1", open: true, blocks: ["C04"] });
    expect(detail.questions[0]?.help).toMatch(/failed after every retry/);
  });

  it("refuses cross-origin, non-local Host and non-JSON writes", async () => {
    expect(
      (await post("/api/runs", { target: repo, problem: "x" }, { origin: "http://evil.example" })).status,
    ).toBe(403);
    const text = await fetch(`${url}/api/runs`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "{}",
    });
    expect(text.status).toBe(403);
    const badHost = await new Promise<number>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: home.port,
          path: "/api/runs",
          method: "POST",
          headers: { host: "evil.example", "content-type": "application/json" },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.end("{}");
    });
    expect(badHost).toBe(403);
    expect(launched).toHaveLength(0);
  });

  it("validates a new run: problem required, target must be an existing git repo", async () => {
    expect((await post("/api/runs", { target: repo, problem: "  " })).status).toBe(400);
    expect(
      (await post("/api/runs", { target: path.join(repo, "missing"), problem: "Add a page" })).status,
    ).toBe(400);
    // A folder with files but no git is refused (an EMPTY folder is allowed: preflight seeds it).
    const plain = mkdtempSync(path.join(os.tmpdir(), "factory-plain-"));
    writeFileSync(path.join(plain, "README.md"), "not a repo\n");
    try {
      expect((await post("/api/runs", { target: plain, problem: "Add a page" })).status).toBe(400);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
    expect((await post("/api/runs", { target: repo, problem: "Add a page", extra: 1 })).status).toBe(400);
    expect(launched).toHaveLength(0);
  });

  it("POST /api/runs creates the run like `factory run`, records it and launches the pipeline", async () => {
    const res = await post("/api/runs", {
      target: repo,
      problem: "# Risk filters\n\nAdd a risk filter to the items page.",
    });
    expect(res.status).toBe(201);
    const { runId } = (await res.json()) as { runId: string };
    expect(launched.at(-1)).toMatchObject({ runId, mode: "start" });
    const store = RunStore.open(repo, runId);
    expect(readFileSync(path.join(store.dir, "PROBLEM.md"), "utf8")).toMatch(/Add a risk filter/);
    expect(new RunIndex(indexFile()).find(runId)).toBeDefined();
    const runs = (await (await fetch(`${url}/api/runs`)).json()) as RunSummary[];
    expect(runs.find((r) => r.runId === runId)).toMatchObject({
      title: "Risk filters",
      lifecycle: "running",
    });
    // Already running: resume is refused, and so is a second run on the SAME project (git index and
    // worktrees would clash). Runs on other projects may go side by side (the board shows them all).
    expect((await post(`/api/runs/${runId}/resume`, {})).status).toBe(409);
    const second = await post("/api/runs", { target: repo, problem: "Another thing" });
    expect(second.status).toBe(409);
    expect(((await second.json()) as { error: string }).error).toMatch(/already in progress on this project/);
    expect(launched).toHaveLength(1);
    // A run on ANOTHER project starts alongside, and the board shows both runs' cards together.
    const repo2 = mkdtempSync(path.join(os.tmpdir(), "factory-home2-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: repo2 });
      const parallel = await post("/api/runs", { target: repo2, problem: "# Second app\n\nA second thing." });
      expect(parallel.status).toBe(201);
      const { runId: runId2 } = (await parallel.json()) as { runId: string };
      expect(launched).toHaveLength(2);
      const board = (await (await fetch(`${url}/api/board`)).json()) as {
        runs: RunSummary[];
        cards: unknown[];
      };
      const ids = board.runs.map((r) => r.runId);
      expect(ids).toContain(runId);
      expect(ids).toContain(runId2);
    } finally {
      rmSync(repo2, { recursive: true, force: true });
    }
    // Let the fake process end so the next tests can act.
    alive.clear();
  });

  it("POST /api/runs/:id/answer answers through answerQuestion and re-queues blocked cards", async () => {
    expect((await post(`/api/runs/${other.runId}/answer`, { questionId: "q-1", text: "" })).status).toBe(400);
    expect((await post(`/api/runs/${other.runId}/answer`, { questionId: "q-404", text: "yes" })).status).toBe(
      404,
    );
    const res = await post(`/api/runs/${other.runId}/answer`, {
      questionId: "q-1",
      text: "Skip C03 for now.",
    });
    expect(res.status).toBe(200);
    // It was the last open question on a run whose process had ended, so the answer started the run again.
    expect(await res.json()).toEqual({
      questionId: "q-1",
      requeued: ["C04"],
      resumed: true,
      pid: expect.any(Number) as number,
    });
    expect(launched.at(-1)).toMatchObject({ runId: other.runId, mode: "resume" });
    alive.clear(); // let that fake process end, so the next tests start from a stalled run
    const state = other.store.loadState();
    expect(state.questions[0]).toMatchObject({ answer: "Skip C03 for now." });
    expect(state.cards.C04?.status).toBe("queued");
    const events = (await (await fetch(`${url}/api/events?run=${other.runId}`)).json()) as { type: string }[];
    expect(events.at(-1)?.type).toBe("question.answered");
    expect((await post(`/api/runs/${other.runId}/answer`, { questionId: "q-1", text: "again" })).status).toBe(
      409,
    );
  });

  it("POST /api/runs/:id/resume relaunches a stopped run once", async () => {
    const before = (await (await fetch(`${url}/api/run?run=${other.runId}`)).json()) as RunDetail;
    // The answer above started the run and its fake process has ended since: stopped, and resumable.
    expect(before.lifecycle).toBe("stopped");
    expect(before.canResume).toBe(true);
    const res = await post(`/api/runs/${other.runId}/resume`, {});
    expect(res.status).toBe(202);
    expect(launched.at(-1)).toMatchObject({ runId: other.runId, mode: "resume", target: other.target });
    expect((await post(`/api/runs/${other.runId}/resume`, {})).status).toBe(409);
    expect((await post("/api/runs/unknown-run/resume", {})).status).toBe(404);
  });

  it("POST /api/runs/:id/stop kills the live run process, then refuses a second stop", async () => {
    const proc = JSON.parse(readFileSync(path.join(other.store.dir, "logs", "process.json"), "utf8")) as {
      pid: number;
    };
    alive.add(proc.pid);
    const res = await post(`/api/runs/${other.runId}/stop`, {});
    expect(res.status).toBe(202);
    expect(killed).toContain(proc.pid);
    expect((await post(`/api/runs/${other.runId}/stop`, {})).status).toBe(409);
  });
});

describe("answering a question starts the run again (answerAndResume)", () => {
  let run: SampleRun;
  const launched: LaunchRequest[] = [];
  const deps = (isAlive = false): ActionDeps => ({
    launcher: (request) => {
      launched.push(request);
      return { pid: 51_000 + launched.length, command: "fake" };
    },
    isAlive: () => isAlive,
  });
  const question = (id: string): Question => ({
    id,
    station: "build",
    cardId: "C03",
    reason: "ladder-exhausted",
    text: `${id}: skip it?`,
    askedAt: at(11).toISOString(),
    blocks: [],
  });
  const processFile = (): string => path.join(run.store.dir, "logs", "process.json");

  beforeEach(async () => {
    run = await sampleRun();
    launched.length = 0;
    rmSync(processFile(), { force: true });
    run.store.updateState((state) => ({ ...state, station: "build", questions: [question("q-1")] }));
  });
  afterEach(() => {
    rmSync(run.target, { recursive: true, force: true });
  });

  const answered = (id: string): boolean =>
    run.store.loadState().questions.find((q) => q.id === id)?.answer !== undefined;

  it("starts the run again when the last open question is answered and its process has ended", () => {
    const result = answerAndResume(run.store, { questionId: "q-1", text: "Skip it." }, deps());
    expect(result).toMatchObject({ questionId: "q-1", resumed: true, pid: 51_001 });
    expect(launched).toEqual([
      expect.objectContaining({ runId: run.runId, target: run.target, mode: "resume" }),
    ]);
    expect(answered("q-1")).toBe(true);
  });

  it("keeps the answer but waits while another question is still open", () => {
    run.store.updateState((state) => ({ ...state, questions: [question("q-1"), question("q-2")] }));
    const result = answerAndResume(run.store, { questionId: "q-1", text: "Skip it." }, deps());
    expect(result).toMatchObject({ resumed: false, note: "1 question(s) still open" });
    expect(launched).toHaveLength(0);
    expect(answered("q-1")).toBe(true);
    expect(answered("q-2")).toBe(false);
  });

  it("does not start a second process while the run's process is alive", () => {
    mkdirSync(path.dirname(processFile()), { recursive: true });
    writeFileSync(
      processFile(),
      JSON.stringify({ pid: 999, mode: "start", startedAt: at(0).toISOString(), command: "x" }),
    );
    const result = answerAndResume(run.store, { questionId: "q-1", text: "Skip it." }, deps(true));
    expect(result.resumed).toBe(false);
    expect(launched).toHaveLength(0);
  });

  it("does not start a finished run, and says why when another run on the project is live", () => {
    const busy = () => "Another run is in progress on this project (r2).";
    expect(answerAndResume(run.store, { questionId: "q-1", text: "ok" }, deps(), busy)).toMatchObject({
      resumed: false,
      note: busy(),
    });
    run.store.updateState((state) => ({
      ...state,
      station: "done",
      questions: [question("q-3")],
    }));
    expect(answerAndResume(run.store, { questionId: "q-3", text: "ok" }, deps()).resumed).toBe(false);
    expect(launched).toHaveLength(0);
  });

  it("keeps the answer and reports, without throwing, when the restart cannot launch (factory not built)", () => {
    const broken: ActionDeps = {
      launcher: () => {
        throw new ActionError(503, "The factory is not built. Run npm run build first.");
      },
      isAlive: () => false,
    };
    const result = answerAndResume(run.store, { questionId: "q-1", text: "Skip it." }, broken);
    expect(result).toMatchObject({ questionId: "q-1", resumed: false });
    expect(result.note).toContain("could not restart the run: The factory is not built");
    expect(answered("q-1")).toBe(true);
  });

  it("refuses an unknown or already answered question and starts nothing", () => {
    expect(() => answerAndResume(run.store, { questionId: "q-404", text: "x" }, deps())).toThrow(ActionError);
    answerAndResume(run.store, { questionId: "q-1", text: "first" }, deps());
    launched.length = 0;
    expect(() => answerAndResume(run.store, { questionId: "q-1", text: "again" }, deps())).toThrow(
      ActionError,
    );
    expect(launched).toHaveLength(0);
  });
});
