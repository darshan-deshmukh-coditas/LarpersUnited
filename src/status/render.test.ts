// M13.T01–T03: the status block's exact shape, labels from the one template file, detail below ---.
import { readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATE_FILE, renderStatus } from "./render.js";
import type { StatusSnapshot } from "./snapshot.js";

const snapshot: StatusSnapshot = {
  team: "larpers",
  time: "14:45",
  task: { index: 3, total: 7, title: "RTK endpoint for risk filters" },
  station: "review",
  tests: { passing: 14, total: 16, source: "integration" },
  commits: 23,
  costUsd: 0,
  stuckOn: "nothing",
  detail: {
    sealed: { passing: 4, total: 5 },
    regression: { passing: 10, total: 11 },
    perModel: [{ model: "m1@p1", calls: 2, tokens: 1800, r429: 1, budgetLeft: 900 }],
    minutesPerStation: { plan: 3, build: 6.5 },
  },
};

const SIX = [
  "# status · team larpers · 14:45",
  "task:      3 of 7 · RTK endpoint for risk filters",
  "station:   review",
  "tests:     14 of 16 passing",
  "commits:   23 so far",
  "cost:      $0.00 so far",
  "stuck on:  nothing",
];

let dir: string;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "factory-render-"));
});
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("M13.T01 the §6 block, exactly", () => {
  it("renders the header and the six labels in order with the template's alignment", () => {
    const text = renderStatus(snapshot, { noDetail: true });
    expect(text).toBe(`${SIX.join("\n")}\n`);
  });

  it("starts with the same seven lines when detail is shown", () => {
    expect(renderStatus(snapshot).split("\n").slice(0, 7)).toEqual(SIX);
  });
});

describe("M13.T02 labels come from templates/status.md", () => {
  it("a changed label in a copy of the template changes the output, with no code change", () => {
    const copy = path.join(dir, "status.md");
    writeFileSync(copy, readFileSync(DEFAULT_TEMPLATE_FILE, "utf8").replace("stuck on:  ", "blocked by:"));
    const text = renderStatus(snapshot, { templateFile: copy });
    expect(text).toContain("blocked by:nothing");
    expect(text).not.toContain("stuck on:");
  });
});

describe("M13.T03 detail only below ---", () => {
  it("puts sealed/regression, per-model and minutes per station after the --- line", () => {
    const lines = renderStatus(snapshot).trimEnd().split("\n");
    const rule = lines.indexOf("---");
    expect(rule).toBe(7);
    const head = lines.slice(0, rule).join("\n");
    const below = lines.slice(rule + 1).join("\n");
    for (const detail of ["sealed:", "regression:", "m1@p1", "1800 tokens", "1 × 429", "minutes:"]) {
      expect(head).not.toContain(detail);
      expect(below).toContain(detail);
    }
    expect(below).toContain("build 6.5");
  });
});
