// M13.T14, M13.T16: the dashboard API is read-only, and cut-3 starts no server.
import { createServer } from "node:net";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { at, sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import { loadConfig } from "../core/config.js";
import { STATUS_FILE, tick } from "./reporter.js";
import {
  maybeStartDashboard,
  startDashboard,
  type DashboardServer,
  type DashboardSnapshot,
  type ModelRow,
} from "./server.js";

let run: SampleRun;
let server: DashboardServer;
let base: string;

/** Every file in the run folder with its size and mtime, to prove nothing was written. */
function fingerprint(dir: string): string {
  const walk = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) return walk(p);
      if (/events\.db-(wal|shm)$/.test(e.name)) return []; // SQLite's own files for readers
      const s = statSync(p);
      return [`${p}:${String(s.size)}:${String(s.mtimeMs)}`];
    });
  return walk(dir).sort().join("\n");
}

beforeAll(async () => {
  run = await sampleRun();
  mkdirSync(path.join(run.store.dir, "logs"), { recursive: true });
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

describe("M13.T14 read-only dashboard API", () => {
  it("serves snapshot, events and models from the run's files and read-only connections", async () => {
    const before = fingerprint(run.store.dir);

    const snap = (await (await fetch(`${base}/api/snapshot`)).json()) as DashboardSnapshot;
    expect(snap.status.station).toBe("build");
    expect(snap.status.tests).toEqual({ passing: 14, total: 16, source: "integration" });
    expect(snap.text).toMatch(/^# status · team /);
    expect(snap.cards.find((c) => c.id === "C02")).toMatchObject({
      station: "build",
      title: "RTK endpoint for risk filters",
    });
    expect(snap.cards.find((c) => c.id === "C04")?.station).toBe("plan");
    expect(snap.testTrend.map((t) => `${String(t.passing)}/${String(t.total)}`)).toEqual(["10/12", "14/16"]);
    expect(snap.cost.byModel.map((m) => m.name)).toEqual(["m1@p1", "m2@p2"]);

    const all = (await (await fetch(`${base}/api/events`)).json()) as { type: string }[];
    expect(all).toHaveLength(10);
    const since = (await (await fetch(`${base}/api/events?since=${at(9).toISOString()}`)).json()) as {
      type: string;
    }[];
    expect(since.map((e) => e.type)).toEqual(["card.gate.fail", "card.attempt"]);

    const models = (await (await fetch(`${base}/api/models`)).json()) as ModelRow[];
    expect(models).toEqual([
      { model: "m1@p1", provider: "p1", calls: 2, tokens: 1800, r429: 0 },
      { model: "m2@p2", provider: "p2", calls: 2, tokens: 3500, r429: 1 },
    ]);

    expect(fingerprint(run.store.dir)).toBe(before);
  });

  it("GETs never write; PUT/PATCH/DELETE are 405 everywhere, POST only on action routes", async () => {
    const before = fingerprint(run.store.dir);
    for (const route of ["/api/snapshot", "/api/events", "/api/models", "/api/run", "/api/answer", "/"]) {
      for (const method of ["PUT", "PATCH", "DELETE"]) {
        const res = await fetch(`${base}${route}`, { method, body: method === "DELETE" ? null : "{}" });
        expect(res.status, `${method} ${route}`).toBe(405);
      }
      const post = await fetch(`${base}${route}`, {
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json" },
      });
      expect(post.status, `POST ${route}`).toBe(405);
    }
    expect((await fetch(`${base}/api/answer`)).status).toBe(404);
    for (const route of [
      "/api/run",
      "/api/runs",
      "/api/spec",
      "/api/report",
      "/api/questions",
      "/api/cards/C02",
      "/api/envelopes",
      "/api/output",
      "/api/logs/services.json",
      "/api/stages",
      "/api/health",
    ]) {
      expect((await fetch(`${base}${route}`)).status, route).toBe(200);
    }
    expect(fingerprint(run.store.dir)).toBe(before);
    const source = readFileSync(path.join(import.meta.dirname, "server.ts"), "utf8");
    // The server itself never writes; the three actions live in actions.ts.
    expect(source).not.toMatch(/EventLog\.open|saveState|updateState|writeText|writeFile/);
  });
});

describe("M13.T16 cut-3: dashboard.enabled = false", () => {
  it("starts no server on 4317, and status.md is still written", async () => {
    const config = loadConfig({ envFile: "missing.env", configFile: "missing.yaml", env: {} });
    const off = {
      ...config,
      factory: { ...config.factory, dashboard: { ...config.factory.dashboard, enabled: false } },
    };
    expect(await maybeStartDashboard({ store: run.store, config: off })).toBeUndefined();

    // 4317 is not listened on by us: binding it succeeds (unless something else on the machine holds it).
    const free = await new Promise<boolean>((resolve) => {
      const probe = createServer();
      probe.once("error", () => {
        resolve(false);
      });
      probe.listen(4317, "127.0.0.1", () => {
        probe.close(() => {
          resolve(true);
        });
      });
    });
    expect(free).toBe(true);

    const text = tick(run.target, run.runId, { now: at(12) });
    expect(readFileSync(path.join(run.store.dir, STATUS_FILE), "utf8")).toBe(text);
  });
});
