// M13.T12, M13.T13: RUN_REPORT.md lists criteria as done/not done and usage per model and station.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { at, sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import { RUN_REPORT_FILE, writeRunReport } from "./run-report.js";

let run: SampleRun;
let report: string;

beforeAll(async () => {
  run = await sampleRun();
  await writeRunReport(run.store, at(12));
  report = readFileSync(path.join(run.store.dir, RUN_REPORT_FILE), "utf8");
});
afterAll(async () => {
  await run.cleanup();
});

const rowOf = (text: string, start: string): string =>
  text.split("\n").find((line) => line.startsWith(start)) ?? `(no row starting ${start})`;

describe("M13.T12 criteria: done or not done", () => {
  it("lists every SPEC.md criterion, with parked cards' criteria not done and the parked reason", () => {
    expect(rowOf(report, "| AC-1:")).toMatch(/\| done \|/);
    expect(rowOf(report, "| AC-3:")).toMatch(/\| not done \| C03 parked: ladder exhausted on lint \|/);
    expect(rowOf(report, "| AC-2:")).toMatch(/\| not done \| .*C02 is building/);
    expect(rowOf(report, "| AC-4:")).toMatch(/\| not done \| no card covers it \|/);
  });

  it("lists each card with model, attempts and commit, plus tests, rollbacks and reviewer notes", () => {
    expect(rowOf(report, "| C01 |")).toMatch(/\| committed \| m2@p2 \| 1 \| abc1234 \|/);
    expect(report).toContain("- before: 10 of 12 passing (gate)");
    expect(report).toContain("- after: 14 of 16 passing (integration)");
    expect(report).toContain("Prefer a named export for the route handler. (src/C01.ts:3)");
    expect(report).toMatch(/## Rollbacks\n\n_none_/);
    expect(report).toMatch(/## Human questions\n\n_none_/);
  });
});

describe("M13.T13 usage per model and per station, and total cost", () => {
  it("matches cost.jsonl", () => {
    expect(rowOf(report, "| m1@p1 |")).toBe("| m1@p1 | 2 | 1500 | 300 | 1.5 | 0 |");
    expect(rowOf(report, "| m2@p2 |")).toBe("| m2@p2 | 2 | 3000 | 500 | 2.0 | 1 |");
    expect(rowOf(report, "| plan |")).toBe("| plan | 1 | 1000 | 200 | 1.0 | 3.0 | 0 |");
    expect(rowOf(report, "| build |")).toBe("| build | 2 | 3000 | 500 | 2.0 | 7.0 | 1 |");
    expect(rowOf(report, "| review |")).toBe("| review | 1 | 500 | 100 | 0.5 | 0.0 | 0 |");
    expect(report).toContain("**Total:** 4 calls · 4500 tokens in · 800 tokens out · 3.5 model minutes");
    expect(report).toContain("**Total cost:** $0.00");
  });
});
