// M00.T04: in a temp copy, the sample app's typecheck, lint and test scripts all pass.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { npmRun, run } from "../support/run.js";
import { tmpRepo, type TmpRepo } from "../support/tmp-repo.js";

describe("M00.T04 sample app scripts pass in a temp copy", () => {
  let repo: TmpRepo;

  beforeAll(async () => {
    repo = await tmpRepo("sample-app");
  });

  afterAll(async () => {
    await repo.cleanup();
  });

  it.each(["typecheck", "lint", "test"])(
    "`npm run %s` exits 0",
    async (script) => {
      const result = await npmRun(script, repo.dir);
      expect(result.code, result.stdout + result.stderr).toBe(0);
    },
    120_000,
  );

  it("the linked node_modules is not part of the work tree", async () => {
    const status = await run("git", ["status", "--porcelain"], { cwd: repo.dir });
    expect(status.stdout.trim()).toBe("");
  });
});
