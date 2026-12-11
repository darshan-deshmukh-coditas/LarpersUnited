// M08.T12 (§9 done-when): on the items-filter fixture problem, the sealed tests run red on the base
// commit and green after a hand-applied correct implementation. M08.01 holds the fixture checks;
// M08.08 adds the full red-green run.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import os from "node:os";
import { rmSync } from "node:fs";
import { createFixer } from "../../src/agents/fixer.js";
import { createTestAuthorStation } from "../../src/agents/test-author/station.js";
import { emptyBaseline } from "../../src/gates/baseline-schema.js";
import { readManifest, removeVault, runSealed, vaultDir } from "../../src/gates/sealed-tests.js";
import { git, removeWorktree } from "../../src/orchestrator/git.js";
import { createIntegrationStation } from "../../src/orchestrator/integration.js";
import { managerFixture, type ManagerFixture } from "../support/manager-fixture.js";
import { applyFixturePatch, fixtureSpec, fixtureSpecText } from "../support/problem-fixture.js";
import { tmpRepo, type TmpRepo } from "../support/tmp-repo.js";

describe("items-filter fixture (M08.01)", () => {
  const repos: TmpRepo[] = [];
  afterEach(async () => {
    for (const repo of repos.splice(0)) await repo.cleanup();
  });

  it("has a SPEC.md with criterion IDs that parses", () => {
    const spec = fixtureSpec();
    expect(spec.criteria.map((c) => c.id)).toEqual(["AC-1", "AC-2", "AC-3", "AC-4", "AC-5", "AC-6"]);
    expect(spec.api.needsLogin).toBe(false);
  });

  it("has a patch that applies cleanly to the sample app", async () => {
    const repo = await tmpRepo("sample-app", { deps: "none" });
    repos.push(repo);
    await applyFixturePatch(repo.dir);
    const app = readFileSync(path.join(repo.dir, "server", "app.ts"), "utf8");
    expect(app).toContain("req.query.q");
  });
});

const ALL = ["AC-1", "AC-2", "AC-3", "AC-4", "AC-5", "AC-6"];
const SEALED_TEST = [
  `import request from "supertest";`,
  `import { describe, expect, it } from "vitest";`,
  `import { createApp } from "../../server/app.js";`,
  `describe("AC-3 and AC-4", () => {`,
  `  it("narrows the list to items whose name contains q, ignoring case", async () => {`,
  `    const res = await request(createApp()).get("/api/items?q=ALP");`,
  `    expect(res.status).toBe(200);`,
  `    expect(res.body.items.map((i: { name: string }) => i.name)).toEqual(["Alpha"]);`,
  `  });`,
  `  it("returns every item with no q", async () => {`,
  `    const res = await request(createApp()).get("/api/items");`,
  `    expect(res.body.items).toHaveLength(3);`,
  `  });`,
  `});`,
].join("\n");

describe("sealed tests run red before the build and green after (M08.T12, §9)", () => {
  let fx: ManagerFixture | undefined;
  const dirs: string[] = [];
  afterEach(async () => {
    await fx?.cleanup();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("red on the base commit, green after the fixture implementation", async () => {
    fx = await managerFixture({
      deps: "link",
      distinctAuthor: true,
      services: { potato: "off", sunset: "off" },
    });
    const tag = `${String(process.pid)}-${fx.store.runId}`;
    const vaultRoot = path.join(os.tmpdir(), `factory-rg-vault-${tag}`);
    const copies = path.join(os.tmpdir(), `factory-rg-copies-${tag}`);
    dirs.push(vaultRoot, copies);
    fx.store.writeText("SPEC.md", fixtureSpecText());
    expect(fixtureSpec().criteria).toHaveLength(6);

    // 1. The author (fake LLM, a different family from the coder) writes the sealed tests.
    fx.llm.fallback = {
      content: JSON.stringify({
        files: [{ path: "api/filter.test.ts", criteria: ALL, content: SEALED_TEST }],
      }),
    };
    const author = await createTestAuthorStation({
      router: fx.router,
      vault: { root: vaultRoot },
      copyRoot: copies,
    }).run(fx.ctx);
    expect(author.ok, author.note).toBe(true);
    const vault = vaultDir(fx.store.runId, { root: vaultRoot });
    expect(readManifest(vault).files.map((f) => f.path)).toEqual(["api/filter.test.ts"]);
    expect(fx.llm.requestsFor("a1")).toHaveLength(0);

    // 2. Red on the base commit (the author's own red check kept it for that reason; look again).
    const baseCopy = path.join(copies, "base-copy");
    await git(fx.repo.dir, ["worktree", "add", "--detach", baseCopy, fx.repo.sha]);
    const repoDir = fx.repo.dir;
    await import("node:fs").then((fs) => {
      fs.symlinkSync(path.join(repoDir, "node_modules"), path.join(baseCopy, "node_modules"), "junction");
    });
    const red = await runSealed(vault, baseCopy);
    expect(red.results.length).toBeGreaterThan(0);
    expect(red.results.some((r) => r.status === "failed")).toBe(true);
    expect(red.results.every((r) => r.status !== "broken")).toBe(true);
    // removeWorktree unlinks node_modules first: a forced `git worktree remove` follows the junction
    // on Windows and empties the shared fixture cache.
    await removeWorktree({ target: fx.repo.dir, dir: baseCopy });

    // 3. Green after a hand-applied correct implementation, through the integration station.
    fx.store.writeText(
      "baseline.json",
      JSON.stringify({
        ...emptyBaseline(fx.repo.sha),
        testCount: 2,
        passing: 2,
        commands: { test: "npm test" },
      }),
    );
    await git(fx.repo.dir, ["checkout", "-q", "-b", `factory/${fx.store.runId}`]);
    await applyFixturePatch(fx.repo.dir);
    await git(fx.repo.dir, ["add", "-A"]);
    await git(fx.repo.dir, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "implement"]);
    await git(fx.repo.dir, ["checkout", "-q", "main"]);

    const integration = createIntegrationStation({
      fixer: createFixer({ router: fx.router, budgetTokens: 50_000 }),
      vault: { root: vaultRoot },
      root: path.join(copies, "integration"),
    });
    const green = await integration.run(fx.ctx);
    expect(green.ok, green.note).toBe(true);
    expect(green.failures).toEqual([]);
    removeVault(vault);
  }, 360_000);
});
