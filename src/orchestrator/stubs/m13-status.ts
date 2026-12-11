/**
 * STUB(M13): replace when M13 (status and dashboard) merges.
 *
 * Matches the M13 PLAN design: `buildSnapshot`, `renderStatus`, `writeRunReport(run)`, the reporter
 * started by `spawnReporter` at `run` and `resume`, and the dashboard on `localhost:4317`. The stub
 * reporter runs in-process on a timer instead of as its own detached process, and the stub dashboard
 * is a plain JSON endpoint.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { parseSpecMd } from "../../agents/spec-doc.js";
import type { RunStore } from "../../core/run-store.js";
import { CardSchema, type Card } from "../../core/schemas.js";
import { COST_FILE, totalsOf } from "../../router/usage.js";

export const STATUS_FILE = "status.md";
export const REPORT_FILE = "RUN_REPORT.md";
export const SERVICES_FILE = "logs/services.json";

/** STUB(M13): a cut-down `StatusSnapshot`. */
export interface StatusSnapshot {
  team: string;
  time: string;
  task: { index: number; total: number; title: string };
  station: string;
  commits: number;
  stuckOn: string;
}

export function readCards(store: RunStore): Card[] {
  const dir = path.join(store.dir, "cards");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => CardSchema.parse(JSON.parse(readFileSync(path.join(dir, f), "utf8"))));
}

export function buildSnapshot(store: RunStore, now: Date = new Date()): StatusSnapshot {
  const state = store.loadState();
  const cards = readCards(store);
  const done = cards.filter((c) => state.cards[c.id]?.status === "committed").length;
  const current = cards.find((c) => state.cards[c.id]?.status === "building");
  const open = state.questions.find((q) => q.answer === undefined);
  return {
    team: process.env["FACTORY_TEAM"] ?? "factory",
    time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
    task: { index: Math.min(done + 1, cards.length), total: cards.length, title: current?.title ?? "-" },
    station: state.station,
    commits: done,
    stuckOn: open ? open.text : "nothing",
  };
}

export function renderStatus(s: StatusSnapshot): string {
  return [
    `# status · team ${s.team} · ${s.time}`,
    `task:      ${String(s.task.index)} of ${String(s.task.total)} · ${s.task.title}`,
    `station:   ${s.station}`,
    `tests:     - (M13 stub)`,
    `commits:   ${String(s.commits)} so far`,
    `cost:      $0.00 so far`,
    `stuck on:  ${s.stuckOn}`,
    "",
  ].join("\n");
}

export function writeStatus(store: RunStore): void {
  store.writeText(STATUS_FILE, renderStatus(buildSnapshot(store)));
}

export interface Reporter {
  stop(): void;
}

/** STUB(M13): `spawnReporter(ctx)`; writes `status.md` now and every `intervalMs` (default 3 min). */
export function spawnReporter(store: RunStore, options: { intervalMs?: number } = {}): Reporter {
  const write = () => {
    try {
      writeStatus(store);
    } catch {
      // A reporter must never stop the line.
    }
  };
  write();
  const timer = setInterval(write, options.intervalMs ?? 3 * 60_000);
  timer.unref();
  return {
    stop() {
      clearInterval(timer);
      write();
    },
  };
}

/** STUB(M13): the read-only dashboard on `localhost:4317` (cut-3 turns it off). */
export function startDashboard(store: RunStore, port = 4317): Promise<{ url: string; close(): Promise<void> }> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(buildSnapshot(store)));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.unref();
      resolve({
        url: `http://127.0.0.1:${String(port)}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

/** STUB(M13): `writeRunReport(run)`. Services first, then criteria done / not done, cards and questions. */
export function writeRunReport(store: RunStore): Promise<void> {
  const state = store.loadState();
  const cards = readCards(store);
  const lines: string[] = [`# Run report · ${store.runId}`, ""];

  const servicesFile = path.join(store.dir, SERVICES_FILE);
  if (existsSync(servicesFile)) {
    const services = JSON.parse(readFileSync(servicesFile, "utf8")) as { notes?: string[] };
    lines.push("## Services", "", ...(services.notes ?? []).map((n) => `- ${n}`), "");
  }

  const specFile = path.join(store.dir, "SPEC.md");
  const parked = cards.filter((c) => state.cards[c.id]?.status !== "committed");
  if (existsSync(specFile)) {
    const spec = parseSpecMd(readFileSync(specFile, "utf8"));
    const notDone = new Set(parked.flatMap((c) => c.criteria));
    const covered = new Set(cards.filter((c) => state.cards[c.id]?.status === "committed").flatMap((c) => c.criteria));
    lines.push("## Criteria", "");
    for (const ac of spec.criteria) {
      const done = covered.has(ac.id) && !notDone.has(ac.id);
      lines.push(`- ${ac.id}: ${done ? "done" : "not done"} · ${ac.text}`);
    }
    lines.push("");
  }

  lines.push("## Cards", "");
  for (const card of cards) {
    const s = state.cards[card.id];
    lines.push(
      `- ${card.id} ${s?.status ?? "queued"}${s?.parkedReason ? ` (${s.parkedReason})` : ""} · ${card.title}`,
    );
  }
  lines.push("");
  if (state.questions.length > 0) {
    lines.push("## Questions", "");
    for (const q of state.questions) lines.push(`- ${q.id} [${q.reason}] ${q.text}${q.answer ? ` → ${q.answer}` : ""}`);
    lines.push("");
  }
  const usage = totalsOf(path.join(store.dir, COST_FILE));
  lines.push("## Cost", "", `- model calls: ${String(usage.total.calls)}`, ...Object.entries(usage.byModel).map(([m, t]) => `- ${m}: ${String(t.calls)} calls`), "");
  store.writeText(REPORT_FILE, lines.join("\n"));
  return Promise.resolve();
}
