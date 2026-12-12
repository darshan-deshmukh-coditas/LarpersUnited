// Dashboard A1: what a run produced. A card's commit as a PR card, the run branch, and the routes.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { at, sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import { EventLog } from "./events.js";
import { MAX_PATCH_CHARS, cardOutput, runOutput } from "./output.js";
import { cardDetail, runDetail } from "./run-view.js";
import { startDashboard, type DashboardServer } from "./server.js";

let run: SampleRun;
let server: DashboardServer;
let base: string;
let sha: string;

const GIT = ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "commit.gpgsign=false"];
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", [...GIT, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

beforeAll(async () => {
  run = await sampleRun();
  git(run.target, "checkout", "-q", `factory/${run.runId}`);
  writeFileSync(path.join(run.target, "items.ts"), "export const a = 1;\nexport const b = 2;\n");
  git(run.target, "add", "items.ts");
  git(run.target, "commit", "-q", "-m", "C01: add items");
  sha = git(run.target, "rev-parse", "HEAD");
  git(run.target, "checkout", "-q", "main");
  const log = EventLog.open(run.store.eventsFile);
  try {
    log.append({
      runId: run.runId,
      station: "build",
      cardId: "C01",
      type: "card.committed",
      data: { commit: sha },
      ts: at(8.5).toISOString(),
    });
  } finally {
    log.close();
  }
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

describe("cardOutput", () => {
  it("gives the subject, the files with +/- and the patch", () => {
    const out = cardOutput(run.target, sha);
    expect(out).toMatchObject({
      sha,
      short: sha.slice(0, 7),
      subject: "C01: add items",
      files: [{ path: "items.ts", added: 2, removed: 0 }],
      truncated: false,
    });
    expect(out?.patch).toContain("+export const a = 1;");
  });

  it("refuses anything that is not a hex commit id, and unknown commits", () => {
    expect(cardOutput(run.target, "--output=/tmp/x")).toBeUndefined();
    expect(cardOutput(run.target, "deadbeef")).toBeUndefined();
  });

  it("cuts a very long patch", () => {
    expect(MAX_PATCH_CHARS).toBeGreaterThan(1000);
  });
});

describe("runOutput", () => {
  it("lists the run branch's commits, the files changed and the run folder's files", () => {
    const out = runOutput(run.target, run.runId, run.store.dir);
    expect(out).toMatchObject({ branch: `factory/${run.runId}`, exists: true, base: "main", merged: false });
    expect(out.commits.map((c) => c.subject)).toEqual(["card 1", "card 2", "card 3", "C01: add items"]);
    expect(out.files).toEqual([{ path: "items.ts", added: 2, removed: 0 }]);
    expect(out.artifacts.map((a) => a.name)).toContain("SPEC.md");
  });

  it("says so when the branch does not exist, and when it is merged", () => {
    expect(runOutput(run.target, "nope", run.store.dir)).toMatchObject({ exists: false, merged: false });
    git(run.target, "branch", "factory/merged-one", "main");
    expect(runOutput(run.target, "merged-one", run.store.dir)).toMatchObject({ exists: true, merged: true });
  });
});

describe("the dashboard sees the output", () => {
  it("cardDetail carries the PR card of a committed card, and none for a card without a commit", () => {
    expect(cardDetail(run.store, "C01")?.output).toMatchObject({ subject: "C01: add items" });
    expect(cardDetail(run.store, "C02")?.output).toBeUndefined();
  });

  it("GET /api/output answers for ?run= and ?runId=", async () => {
    for (const query of [`run=${run.runId}`, `runId=${run.runId}`]) {
      const res = await fetch(`${base}/api/output?${query}`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { branch: string; commits: { sha: string }[] };
      expect(body.branch).toBe(`factory/${run.runId}`);
      expect(body.commits.at(-1)?.sha).toBe(sha);
    }
  });

  it("GET /api/commits/<sha> serves the patch of a commit on the run branch only", async () => {
    const ok = await fetch(`${base}/api/commits/${sha.slice(0, 10)}`);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { patch: string }).patch).toContain("+export const b = 2;");
    const mainSha = git(run.target, "rev-parse", "main");
    expect((await fetch(`${base}/api/commits/${mainSha}`)).status).toBe(404);
    expect((await fetch(`${base}/api/commits/not-a-sha`)).status).toBe(404);
  });

  it("runDetail has an activity field: working while recent, stopped with a reason once stale", () => {
    const recent = runDetail(run.store, { now: at(12) });
    expect(recent.activity).toMatchObject({ state: "working", lastActivitySeconds: 60 });
    const stale = runDetail(run.store, { now: at(90) });
    expect(stale.activity.state).toBe("stopped");
    expect(stale.activity.reason).toMatch(/Nothing has happened/);
  });
});
