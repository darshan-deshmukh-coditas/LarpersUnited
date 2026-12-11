// M12.T10: the §9 check "a deliberately broken deploy rolls itself back" (spec §2 station 9, [S8]).
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureSpecText } from "../../test/support/problem-fixture.js";
import { releaseFixture, type ReleaseFixture } from "../../test/support/release-fixture.js";
import { createDeployStation } from "./deploy.js";
import { readPreview } from "./preview.js";

let fx: ReleaseFixture | undefined;
afterEach(async () => {
  await fx?.cleanup();
  fx = undefined;
});

describe("M12.T10 a broken build rolls itself back", () => {
  it(
    "does not promote a build whose health route answers 500, serves the last good tag again and queues a fix card",
    { timeout: 300_000 },
    async () => {
      const f = await releaseFixture({ deps: "link" });
      fx = f;
      f.store.writeText("SPEC.md", fixtureSpecText());
      const app = readFileSync(path.join(f.repo.dir, "server", "app.ts"), "utf8");
      const broken = app.replace("res.json({ items: ITEMS });", 'res.status(500).json({ error: "boom" });');
      expect(broken).not.toBe(app);
      const tip = await f.commit({ "server/app.ts": broken }, "C-1: break the api");

      const ctx = f.withRelease({ healthPath: "/api/items", pages: ["/"] });
      const station = createDeployStation({
        fixer: f.fixer,
        root: f.root,
        journeysMd: path.join(f.root, "none.md"),
      });
      const result = await station.run(ctx);

      const runId = f.store.runId;
      expect(result.ok).toBe(false);
      expect(result.next).toBe("build");
      expect(result.smoke?.checks.find((c) => c.name === "health /api/items")).toMatchObject({
        ok: false,
        detail: "answered 500",
      });
      expect(result.rolledBack?.restoredTag).toBe(`factory/good/${runId}/0`);

      // Not promoted: the broken tip has no good tag.
      expect(result.promotedTag).toBeUndefined();
      const preview = readPreview(f.store);
      expect(preview?.commit).toBe(f.repo.sha);
      expect(preview?.commit).not.toBe(tip);
      expect(preview?.tag).toBe(`factory/good/${runId}/0`);

      // The preview serves the old build again.
      const res = await fetch(`http://localhost:${String(f.port)}/api/items`);
      expect(res.status).toBe(200);

      // A fix card is queued from the failure.
      expect(f.fixer.seen[0]?.testName).toBe("deploy: the released build failed");
      expect(f.fixer.seen[0]?.message).toMatch(/health \/api\/items: answered 500/);
      const state = f.store.loadState();
      expect(state.cards["FIX-1"]).toEqual({ status: "queued", attempts: 0 });
      const types = f.events.tail(20).map((e) => e.type);
      expect(types).toEqual(expect.arrayContaining(["deploy.failed", "fix.created", "deploy.rolled_back"]));
    },
  );
});
