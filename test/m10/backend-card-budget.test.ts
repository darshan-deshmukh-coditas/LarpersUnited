// M10.T12 (§9 done-when): a backend route card on codisoc-mini, packed for a 32K-window model, is
// under 10,000 tokens and carries only route, service, repo or `any` rules. Also checks the packer
// installed as M03's `hooks.pack`: snapshots (M10.T20) and the session budget contract (M10.T18).
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { installPacker } from "../../src/context/index.js";
import { pack, sessionBudget } from "../../src/context/packer.js";
import { buildRepoMap, type RepoMap } from "../../src/context/repo-map.js";
import type { Card } from "../../src/core/schemas.js";
import { loadRules } from "../../src/rules/load.js";
import { hooks, resetHooks } from "../../src/orchestrator/hooks.js";
import type { ModelEntry } from "../../src/router/models.js";
import { fixturePath } from "../support/paths.js";
import { FIXTURE_RULES } from "../support/rules-fixture.js";

const ROOT = fixturePath("codisoc-mini");
const BE = "apps/backend/src/modules";
const caps = { tools: true, vision: false, toolChoice: false, jsonMode: false };
const MODEL_32K: ModelEntry = {
  ref: "small@p",
  id: "small",
  provider: "p",
  family: "f",
  context: 32_000,
  caps,
};
const ALLOWED_LAYERS = new Set(["route", "service", "repo", "any"]);

const routeCard: Card = {
  id: "BE-1",
  title: "Add GET /api/users/search",
  kind: "build",
  criteria: ["AC-1", "AC-2"],
  layers: ["route", "service"],
  allowedFiles: [
    `${BE}/users/users.route.ts`,
    `${BE}/users/users.service.ts`,
    `${BE}/users/users.route.test.ts`,
  ],
  targetSymbols: ["usersRouter", "getAllUsers"],
  nearestPattern: `${BE}/projects/projects.route.ts`,
  ruleIds: ["BE-ROUTE-01"],
  testCommand: "npm test -- users",
  dependsOn: [],
  priority: 1,
  contextTier: "S",
};

let map: RepoMap;
let cacheDir: string;
let runDir: string;

beforeAll(async () => {
  cacheDir = mkdtempSync(path.join(os.tmpdir(), "factory-m10-map-"));
  runDir = mkdtempSync(path.join(os.tmpdir(), "factory-m10-run-"));
  map = await buildRepoMap(ROOT, { cacheDir });
});
afterEach(() => {
  resetHooks();
});
afterAll(() => {
  rmSync(cacheDir, { recursive: true, force: true });
  rmSync(runDir, { recursive: true, force: true });
});

describe("M10.T12 backend card budget", () => {
  it("packs to under 10,000 tokens with only route, service, repo or any rules", () => {
    const out = pack(routeCard, MODEL_32K, { root: ROOT, map, secrets: [], rules: FIXTURE_RULES });
    if (!out.fits) throw new Error(out.reason);
    expect(out.tokens).toBeLessThan(10_000);
    const ids = [...out.prompt.matchAll(/^- \[([A-Z0-9-]+)\]/gm)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const rule = FIXTURE_RULES.find((r) => r.id === id);
      expect(
        rule?.layers.every((layer) => ALLOWED_LAYERS.has(layer)),
        id,
      ).toBe(true);
    }
    expect(ids).toContain("BE-ROUTE-01");
    expect(ids).toContain("TESTS-REQUIRED");
  });
});

describe("M10.T12 with M09's real rule cards", () => {
  it("packs to under 10,000 tokens and every rule is a route, service, repo or any rule", () => {
    const cards = loadRules({ target: ROOT });
    const out = pack(routeCard, MODEL_32K, { root: ROOT, map, secrets: [], rules: cards });
    if (!out.fits) throw new Error(out.reason);
    expect(out.tokens).toBeLessThan(10_000);
    const ids = [...out.prompt.matchAll(/^- \[([A-Z0-9-]+)\]/gm)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const rule = cards.find((r) => r.id === id);
      expect(
        rule?.layers.some((layer) => ALLOWED_LAYERS.has(layer)),
        id,
      ).toBe(true);
    }
    expect(ids.some((id) => id?.startsWith("FE-"))).toBe(false);
  });
});

describe("installed as hooks.pack", () => {
  const worktree = { target: ROOT, dir: ROOT, startCommit: "x" };

  it("M10.T20 writes the snapshot of every packed prompt", async () => {
    installPacker({ runDir, map, rules: FIXTURE_RULES });
    const result = await hooks.pack(routeCard, MODEL_32K, {
      notes: ["first try failed"],
      attempt: 3,
      worktree,
    });
    expect(result.fits).toBe(true);
    const file = path.join(runDir, "logs", "prompts", "BE-1-3.json");
    expect(existsSync(file)).toBe(true);
    const saved = JSON.parse(readFileSync(file, "utf8")) as { parts: { name: string; text: string }[] };
    expect(saved.parts.find((p) => p.name === "failure")?.text).toContain("first try failed");
  });

  it("M10.T18 a prompt past the session budget is fits:false, so M03 spends no coder call", async () => {
    installPacker({ map, rules: FIXTURE_RULES });
    const fitsResult = await hooks.pack(routeCard, MODEL_32K, { notes: [], attempt: 1, worktree });
    expect(fitsResult.fits).toBe(true);
    if (fitsResult.fits)
      expect(Math.ceil(fitsResult.prompt.length / 4)).toBeLessThan(sessionBudget(MODEL_32K));

    const tiny: ModelEntry = { ...MODEL_32K, context: 500 };
    const result = await hooks.pack(routeCard, tiny, { notes: [], attempt: 1, worktree });
    expect(result.fits).toBe(false);
    if (!result.fits) expect(result.reason).toMatch(/budget is 300/);
  });
});
