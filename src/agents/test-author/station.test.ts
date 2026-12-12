import { readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { managerFixture, type ManagerFixture } from "../../../test/support/manager-fixture.js";
import { fixtureSpecText } from "../../../test/support/problem-fixture.js";
import { readManifest, removeVault, vaultDir } from "../../gates/sealed-tests.js";
import { NoModelAvailable, type Router } from "../../router/router.js";
import {
  createTestAuthorStation,
  isExportedData,
  loadAuthorPrompt,
  NO_DISTINCT_FAMILY,
  publicContracts,
} from "./station.js";

const json = (value: unknown): { content: string } => ({ content: JSON.stringify(value) });

const apiTest = (id: string, query: string, count: number): string =>
  [
    `import request from "supertest";`,
    `import { describe, expect, it } from "vitest";`,
    `import { createApp } from "../../server/app.js";`,
    `describe("${id}", () => {`,
    `  it("filters ${query}", async () => {`,
    `    const res = await request(createApp()).get("/api/items?q=${query}");`,
    `    expect(res.body.items).toHaveLength(${String(count)});`,
    `  });`,
    `});`,
  ].join("\n");

/** Passes on the sample app as it is: the old list behaviour. */
const PASSING = [
  `import request from "supertest";`,
  `import { describe, expect, it } from "vitest";`,
  `import { createApp } from "../../server/app.js";`,
  `describe("old", () => { it("lists", async () => { expect((await request(createApp()).get("/api/items")).status).toBe(200); }); });`,
].join("\n");

const ALL = ["AC-1", "AC-2", "AC-3", "AC-4", "AC-5", "AC-6"];
const LONG = 180_000;
const file = (path: string, criteria: string[], content: string) => ({ path, criteria, content });

let fx: ManagerFixture | undefined;
const root = path.join(os.tmpdir(), `factory-vault-station-${String(process.pid)}`);
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
  removeVault(path.join(root, "x"));
});

async function setup(options: Parameters<typeof managerFixture>[0]) {
  fx = await managerFixture({ deps: "link", services: { potato: "off", sunset: "off" }, ...options });
  fx.store.writeText("SPEC.md", fixtureSpecText());
  const station = createTestAuthorStation({
    router: fx.router,
    vault: { root },
    copyRoot: path.join(fx.repo.dir, "..", `copies-${fx.store.runId}`),
  });
  return { fx, station, vault: vaultDir(fx.store.runId, { root }) };
}

/** A router whose first `failures` calls find no model, like a free tier that is busy. */
function busyRouter(real: Router, failures: number): { router: Router; calls: () => number } {
  let calls = 0;
  const router = Object.create(real) as Router;
  router.call = ((options: Parameters<Router["call"]>[0]) => {
    calls++;
    if (calls <= failures)
      return Promise.reject(new NoModelAvailable("think-M", [{ model: "m@p", reason: "server: HTTP 503" }]));
    return real.call(options as never);
  }) as Router["call"];
  return { router, calls: () => calls };
}

describe("test author waits for a busy model pool", () => {
  const draft = json({ files: [file("api/q.test.ts", ALL, apiTest("AC-4", "alp", 1))] });

  it(
    "asks again after a pause when no model can take the call, and carries on once one can",
    async () => {
      const { fx, vault } = await setup({ distinctAuthor: true });
      fx.llm.script("b1", draft);
      fx.llm.fallback = draft;
      const busy = busyRouter(fx.router, 2);
      const waits: number[] = [];
      const station = createTestAuthorStation({
        router: busy.router,
        vault: { root },
        copyRoot: path.join(fx.repo.dir, "..", `copies-${fx.store.runId}`),
        retry: { attempts: 4, waitMs: 10, sleep: (ms) => Promise.resolve(void waits.push(ms)) },
      });
      const result = await station.run(fx.ctx);
      expect(result.ok, result.note).toBe(true);
      expect(waits).toEqual([10, 20]);
      expect(fx.events.tail(50).filter((e) => e.type === "sealed.waiting_model")).toHaveLength(2);
      removeVault(vault);
    },
    LONG,
  );

  it(
    "blocks the run, with the pool's reasons, only after the last try",
    async () => {
      const { fx } = await setup({ distinctAuthor: true });
      const busy = busyRouter(fx.router, 99);
      const waits: number[] = [];
      const station = createTestAuthorStation({
        router: busy.router,
        vault: { root },
        retry: { attempts: 3, waitMs: 5, sleep: (ms) => Promise.resolve(void waits.push(ms)) },
      });
      const result = await station.run(fx.ctx);
      expect(result.ok).toBe(false);
      expect(result.note).toContain("No model available");
      expect(busy.calls()).toBe(3);
      expect(waits).toEqual([5, 10]);
    },
    LONG,
  );
});

describe("test author station (M08.05)", () => {
  it(
    "M08.T01 picks a think-M model from a family no code-S model has",
    async () => {
      const { fx, station, vault } = await setup({ distinctAuthor: true });
      fx.llm.script("b1", json({ files: [file("api/q.test.ts", ALL, apiTest("AC-4", "alp", 1))] }));
      // answer the coverage rounds with the same red test so the run ends
      fx.llm.fallback = json({ files: [file("api/q.test.ts", ALL, apiTest("AC-4", "alp", 1))] });
      const result = await station.run(fx.ctx);
      expect(result.ok, result.note).toBe(true);
      expect(fx.llm.requestsFor("a1")).toHaveLength(0); // a1 is the coder family
      expect(fx.llm.requestsFor("b1").length).toBeGreaterThan(0);
      removeVault(vault);
    },
    LONG,
  );

  it(
    "M08.T01 fails with 'no test-author family distinct from coder' when every think-M model shares a coder family",
    async () => {
      const { fx, station } = await setup({});
      const result = await station.run(fx.ctx);
      expect(result.ok).toBe(false);
      expect(result.note).toContain(NO_DISTINCT_FAMILY);
      expect(fx.llm.requests).toHaveLength(0);
    },
    LONG,
  );

  it(
    "M08.T02 sends SPEC.md and the public contracts only: no diff, no source bodies, no worktree paths",
    async () => {
      const { fx, station, vault } = await setup({ distinctAuthor: true });
      fx.llm.fallback = json({ files: [file("api/q.test.ts", ALL, apiTest("AC-4", "alp", 1))] });
      await station.run(fx.ctx);
      const first = fx.llm.requestsFor("b1")[0];
      const messages = first?.body.messages as { role: string; content: string }[];
      const user = messages.find((m) => m.role === "user")?.content ?? "";
      expect(user).toContain(fixtureSpecText().trim().slice(0, 200));
      expect(user).toContain("## PUBLIC CONTRACTS");
      expect(user).toContain("export function createApp(staticDir?: string): express.Express");
      expect(user).toContain("export function ItemsPage()");
      // implementation details of the target never reach the author
      for (const leak of [
        "useCallback",
        "express.static",
        "res.json",
        "diff --git",
        "var/worktrees",
        "worktrees",
        ".factory",
      ]) {
        expect(user, leak).not.toContain(leak);
      }
      removeVault(vault);
    },
    LONG,
  );

  it(
    "publicContracts lists export lines only, not test or config files",
    async () => {
      const { fx } = await setup({});
      const text = publicContracts(fx.repo.dir);
      expect(text).toContain("server/app.ts:");
      expect(text).not.toContain("ITEMS");
      expect(text).toContain("export function createApp(staticDir?: string): express.Express");
      expect(text).toContain("export interface Item");
      expect(text).not.toContain("vite.config");
      expect(text).not.toContain("app.test");
    },
    LONG,
  );

  it(
    "M08.T06 asks again for criteria left with no sealed test, only for those, at most 2 rounds",
    async () => {
      const { fx, station, vault } = await setup({ distinctAuthor: true });
      fx.llm.script(
        "b1",
        // draft: only AC-4, red on the base commit
        json({ files: [file("api/q.test.ts", ["AC-4"], apiTest("AC-4", "alp", 1))] }),
        // round 1 (MISSING AC-1, AC-2, AC-3, AC-5, AC-6): covers AC-1 to AC-3 with a red test
        json({ files: [file("api/more.test.ts", ["AC-1", "AC-2", "AC-3"], apiTest("AC-3", "BET", 1))] }),
        // round 2 (MISSING AC-5, AC-6): only a test that already passes, so it is dropped
        json({ files: [file("api/old.test.ts", ["AC-5", "AC-6"], PASSING)] }),
        // a third call would be a bug
        json({ files: [file("api/never.test.ts", ["AC-5"], apiTest("AC-5", "zzz", 0))] }),
      );
      const result = await station.run(fx.ctx);
      expect(result.ok, result.note).toBe(true);

      const calls = fx.llm.requestsFor("b1");
      expect(calls).toHaveLength(3);
      const userOf = (i: number): string =>
        (calls[i]?.body.messages as { role: string; content: string }[]).find((m) => m.role === "user")
          ?.content ?? "";
      expect(userOf(0)).not.toContain("## MISSING");
      expect(userOf(1)).toContain("Write tests for only these criteria: AC-1, AC-2, AC-3, AC-5, AC-6");
      expect(userOf(2)).toContain("Write tests for only these criteria: AC-5, AC-6");

      const manifest = readManifest(vault);
      expect(manifest.files.map((f) => f.path).sort()).toEqual(["api/more.test.ts", "api/q.test.ts"]);
      expect(manifest.redCheckedAt).toBeDefined();
      expect(result.note).toContain("AC-5, AC-6");
      removeVault(vault);
    },
    LONG,
  );

  it(
    "sends a file that does not load back once, with its error",
    async () => {
      const { fx, station, vault } = await setup({ distinctAuthor: true });
      const broken = apiTest("AC-4", "alp", 1).replace("../../server/app.js", "../../server/missing.js");
      fx.llm.script(
        "b1",
        json({ files: [file("api/q.test.ts", ["AC-4"], broken)] }),
        json({ files: [file("api/q.test.ts", ALL, apiTest("AC-4", "alp", 1))] }),
      );
      fx.llm.fallback = json({ files: [file("api/q.test.ts", ALL, apiTest("AC-4", "alp", 1))] });
      const result = await station.run(fx.ctx);
      expect(result.ok, result.note).toBe(true);
      const second = fx.llm.requestsFor("b1")[1];
      const user =
        (second?.body.messages as { role: string; content: string }[]).find((m) => m.role === "user")
          ?.content ?? "";
      expect(user).toContain("## FIX");
      expect(user).toContain("api/q.test.ts");
      expect(user).toMatch(/missing/);
      expect(readManifest(vault).files.map((f) => f.path)).toContain("api/q.test.ts");
      removeVault(vault);
    },
    LONG,
  );

  it(
    "keeps test source out of the run folder",
    async () => {
      const { fx, station, vault } = await setup({ distinctAuthor: true });
      fx.llm.fallback = json({ files: [file("api/q.test.ts", ALL, apiTest("AC-4", "alp", 1))] });
      await station.run(fx.ctx);
      const files = (dir: string): string[] =>
        readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => path.join(e.parentPath, e.name));
      for (const f of files(fx.store.dir)) {
        if (f.endsWith("events.db") || f.includes("events.db-")) continue;
        expect(readFileSync(f, "utf8"), f).not.toContain("toHaveLength");
      }
      removeVault(vault);
    },
    LONG,
  );
});

describe("public contracts leave out module data", () => {
  it("drops exported data and keeps functions, classes, types and app objects", () => {
    expect(isExportedData("export const ITEMS: readonly Item[] = [")).toBe(true);
    expect(isExportedData("export let count = 0;")).toBe(true);
    expect(isExportedData("export const store = new Map<string, Item>();")).toBe(true);
    expect(isExportedData("export const config = {")).toBe(true);
    expect(isExportedData("export const byId: Record<string, Item> = {};")).toBe(true);
    expect(isExportedData("export function createApp(): Express {")).toBe(false);
    expect(isExportedData("export const createApp = (dir?: string) => {")).toBe(false);
    expect(isExportedData("export const app = createApp();")).toBe(false);
    expect(isExportedData("export class Repo {")).toBe(false);
    expect(isExportedData("export interface Item {")).toBe(false);
    expect(isExportedData("export type Id = string;")).toBe(false);
  });

  it("the prompt forbids importing or mutating application data", () => {
    expect(loadAuthorPrompt()).toContain("Never import or mutate application data arrays or module state");
  });
});
