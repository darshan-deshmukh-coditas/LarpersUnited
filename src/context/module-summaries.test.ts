import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeLlm } from "../../test/support/fake-llm.js";
import { makeRouter } from "../../test/support/router-fixture.js";
import { Budgets } from "../router/budgets.js";
import { poolBudgetShare, renderMapMd, summarizeModules, writeMapMd } from "./module-summaries.js";
import type { RepoMap } from "./repo-map.js";

const MAP: RepoMap = {
  repoHash: "0123456789abcdef",
  files: [
    { path: "apps/backend/src/modules/users/users.route.ts", kind: "route", lines: 10 },
    { path: "apps/backend/src/modules/users/users.service.ts", kind: "service", lines: 10 },
    { path: "apps/backend/src/modules/projects/projects.repo.ts", kind: "repo", lines: 10 },
  ],
  symbols: [
    {
      id: "apps/backend/src/modules/users/users.service.ts#getUser",
      name: "getUser",
      file: "apps/backend/src/modules/users/users.service.ts",
      kind: "function",
      exported: true,
      startLine: 1,
      endLine: 3,
    },
  ],
  routes: [
    { method: "GET", path: "/api/users/:id", file: "apps/backend/src/modules/users/users.route.ts", line: 3 },
  ],
  models: [],
  components: [],
  edges: [],
  modules: [
    {
      name: "projects",
      dir: "apps/backend/src/modules/projects",
      files: ["apps/backend/src/modules/projects/projects.repo.ts"],
    },
    {
      name: "users",
      dir: "apps/backend/src/modules/users",
      files: [
        "apps/backend/src/modules/users/users.route.ts",
        "apps/backend/src/modules/users/users.service.ts",
      ],
    },
  ],
};

let llm: FakeLlm;
let cacheDir: string;

beforeEach(async () => {
  llm = await new FakeLlm().start();
  llm.fallback = { content: "Handles the module's records through a route, a service and a repo." };
  cacheDir = mkdtempSync(path.join(os.tmpdir(), "factory-summaries-"));
});

afterEach(async () => {
  await llm.stop();
  rmSync(cacheDir, { recursive: true, force: true });
});

describe("M10.T04 module summaries", () => {
  it("makes one think-L call per module and caches the result", async () => {
    const { router } = makeRouter(llm);
    const summaries = await summarizeModules(MAP, { router, cacheDir });
    expect(llm.requests).toHaveLength(2);
    expect(Object.keys(summaries).sort()).toEqual(MAP.modules.map((m) => m.dir).sort());
    const userPrompt = JSON.stringify(llm.requests.map((r) => r.body["messages"]));
    expect(userPrompt).toContain("getUser");
    expect(userPrompt).toContain("GET /api/users/:id");

    await summarizeModules(MAP, { router, cacheDir });
    expect(llm.requests).toHaveLength(2);
  });

  it("skips the calls when the think-L budget is under 20%, and map.md still renders from symbols", async () => {
    const { router: base, registry } = makeRouter(llm);
    const budgets = new Budgets(
      new Map([...registry.providers].map(([name, p]) => [name, { rpm: p.rpm, rpd: 10, tpm: p.tpm }])),
    );
    for (const provider of ["pa", "pb", "pc"]) for (let i = 0; i < 9; i += 1) budgets.spend(provider);
    const { router } = makeRouter(llm, { registry: base.registry, budgets });
    expect(poolBudgetShare(router)).toBeLessThan(0.2);

    const file = await writeMapMd(MAP, { router, cacheDir });
    expect(llm.requests).toHaveLength(0);
    const md = readFileSync(file, "utf8");
    expect(md).toContain("## users");
    expect(md).toContain("getUser");
    expect(md).toContain("GET /api/users/:id");
  });

  it("stops between modules when the next call would start below the budget threshold", async () => {
    const { router } = makeRouter(llm);
    for (const name of ["pa", "pb", "pc"]) {
      router.registry.provider(name).rpd = 5;
    }
    const budgets = new Budgets(router.registry.providers);
    for (const name of ["pa", "pb", "pc"]) {
      for (let i = 0; i < 4; i++) budgets.spend(name);
    }
    const fixture = makeRouter(llm, { registry: router.registry, budgets });
    const summaries = await summarizeModules(MAP, { router: fixture.router, cacheDir });
    expect(llm.requests).toHaveLength(1);
    expect(Object.keys(summaries)).toEqual([MAP.modules[0]?.dir]);
  });

  it("renderMapMd puts each summary under its module", () => {
    const md = renderMapMd(MAP, { "apps/backend/src/modules/users": "Users summary." });
    expect(md.indexOf("Users summary.")).toBeGreaterThan(md.indexOf("## users"));
  });
});
