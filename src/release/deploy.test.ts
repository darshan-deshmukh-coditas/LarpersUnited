// M12.T07, T08, T16: the deploy station (spec §2 station 9, §8 Deploy, AUTH-09).
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { releaseFixture, type ReleaseFixture } from "../../test/support/release-fixture.js";
import { loadConfig, type Config } from "../core/config.js";
import { RunStore } from "../core/run-store.js";
import { systemClock, type RunContext } from "../core/station.js";
import { git } from "../orchestrator/git.js";
import { EventLog } from "../status/events.js";
import { createDeployStation } from "./deploy.js";
import { previewEnv, readPreview } from "./preview.js";

let fx: ReleaseFixture | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
});

const tagsAt = async (f: ReleaseFixture, sha: string): Promise<string[]> =>
  (await git(f.repo.dir, ["tag", "--points-at", sha])).split("\n").filter(Boolean).sort();

describe("M12.T07, T08 deploy a clean branch", () => {
  it(
    "tags the baseline as good 0, builds, starts the preview, smokes it, promotes it and tags good 1",
    { timeout: 300_000 },
    async () => {
      const f = await releaseFixture({ deps: "link" });
      fx = f;
      const tip = await f.commit({ "README.md": "release me\n" }, "C-1: docs");
      const ctx = f.withRelease({ healthPath: "/api/items", pages: ["/"] });
      const station = createDeployStation({
        fixer: f.fixer,
        root: f.root,
        journeysMd: path.join(f.root, "none.md"),
      });

      const result = await station.run(ctx);

      expect(result.note).toMatch(/Promoted/);
      expect(result.ok).toBe(true);
      const runId = f.store.runId;
      expect(await tagsAt(f, f.repo.sha)).toEqual([`factory/good/${runId}/0`]);
      expect(await tagsAt(f, tip)).toEqual([`factory/good/${runId}/1`]);
      expect(result.promotedTag).toBe(`factory/good/${runId}/1`);
      expect(result.smoke?.checks.map((c) => c.name)).toEqual(["health /api/items", "page /"]);

      const preview = readPreview(f.store);
      expect(preview?.commit).toBe(tip);
      const res = await fetch(`http://localhost:${String(f.port)}/api/items`);
      expect(res.status).toBe(200);
      const types = f.events.tail(20).map((e) => e.type);
      expect(types).toEqual(expect.arrayContaining(["deploy.start", "deploy.smoke", "deploy.promoted"]));
      expect(f.fixer.seen).toEqual([]);
    },
  );
});

// ---------- AUTH-09 (unit) ----------

function cheapContext(
  env: Record<string, string>,
  potato: "auto" | "stub" | "off",
): { ctx: RunContext; done(): void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "factory-deploy-env-"));
  const store = RunStore.create(dir);
  const events = EventLog.open(store.eventsFile);
  const base = loadConfig({ envFile: "missing.env", configFile: "missing.yaml", env });
  const config: Config = { ...base, factory: { ...base.factory, services: { potato, sunset: "off" } } };
  return {
    ctx: { store, events, config, clock: systemClock },
    done: () => {
      events.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const POTATO = {
  POTATO_CLIENT_ID: "cid",
  POTATO_CLIENT_SECRET: "csecret-value",
  POTATO_REDIRECT_URI: "http://localhost/cb",
  POTATO_BASE_URL: "https://potato.dev.example",
};

describe("M12.T16 non-production Potato for the preview", () => {
  it("passes the non-production credentials when ENV is dev", () => {
    const c = cheapContext({ ...POTATO, ENV: "dev" }, "auto");
    const env = previewEnv(c.ctx);
    c.done();
    expect(env).toMatchObject({ ok: true, env: POTATO });
  });

  it("points the preview at the stub in stub mode", () => {
    const c = cheapContext({}, "stub");
    const env = previewEnv(c.ctx, {
      potatoStub: { baseUrl: "http://127.0.0.1:9999", clientId: "stub", clientSecret: "stub-secret" },
    });
    c.done();
    expect(env).toMatchObject({
      ok: true,
      env: { POTATO_BASE_URL: "http://127.0.0.1:9999", POTATO_CLIENT_ID: "stub" },
    });
  });

  it("injects no Potato settings with potato off", () => {
    const c = cheapContext({ ...POTATO, ENV: "dev" }, "off");
    const env = previewEnv(c.ctx);
    c.done();
    expect(env).toMatchObject({ ok: true, env: {} });
  });

  it("stops with a missing-secret question when the credentials are production", async () => {
    const c = cheapContext({ ...POTATO, ENV: "prod" }, "auto");
    try {
      const result = await createDeployStation({ fixer: { fromFailures: () => Promise.resolve([]) } }).run(
        c.ctx,
      );
      expect(result.ok).toBe(false);
      const questions = c.ctx.store.loadState().questions;
      expect(questions).toHaveLength(1);
      expect(questions[0]).toMatchObject({ station: "deploy", reason: "missing-secret" });
      expect(questions[0]?.text).toMatch(/AUTH-09/);
      expect(c.ctx.events.tail(5).map((e) => e.type)).toEqual(["deploy.blocked"]);
    } finally {
      c.done();
    }
  });
});
