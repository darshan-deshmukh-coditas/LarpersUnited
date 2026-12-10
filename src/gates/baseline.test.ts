// M03.T09: baseline.capture on the sample app writes baseline.json.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { tmpRepo, type TmpRepo } from "../../test/support/tmp-repo.js";
import { RunStore } from "../core/run-store.js";
import { BaselineSchema } from "./baseline-schema.js";
import { capture, clearSections, register } from "./baseline.js";

let repo: TmpRepo;

beforeAll(async () => {
  repo = await tmpRepo("sample-app");
}, 300_000);

afterAll(async () => {
  await repo.cleanup();
});

afterEach(() => {
  clearSections();
});

describe("M03.T09 baseline.capture", () => {
  it("writes baseline.json with commit, test and lint counts and the commands used", async () => {
    register("extra", (_target, baseline) => Promise.resolve({ sawTests: baseline.testCount }));
    const store = RunStore.create(repo.dir);
    const baseline = await capture(repo.dir, { store });

    expect(baseline.commit).toBe(repo.sha);
    expect(baseline.testCount).toBe(2);
    expect(baseline.passing).toBe(2);
    expect(baseline.testsByFile).toEqual({ "server/app.test.ts": 1, "src/ItemsPage.test.tsx": 1 });
    expect(baseline.lintCount).toBe(0);
    expect(baseline.green).toEqual({ typecheck: true, lint: true, test: true });
    expect(baseline.commands).toEqual({
      install: "npm ci",
      typecheck: "npm run typecheck",
      lint: "npm run lint",
      test: "npm test",
    });
    expect(baseline.app).toEqual({ devCommand: "npm run dev", startCommand: "npm start" });
    expect(Object.keys(baseline.timings).sort()).toEqual(["lint", "test", "typecheck"]);
    expect(baseline.sections).toEqual({ extra: { sawTests: 2 } });

    const written = BaselineSchema.parse(
      JSON.parse(readFileSync(path.join(store.dir, "baseline.json"), "utf8")),
    );
    expect(written).toEqual(baseline);
  }, 300_000);
});
