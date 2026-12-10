// M00.T01: the `npm run check` gate passes on this repo.
// The test runs every part of the gate except Vitest itself (which would recurse);
// the outer `npm run check` covers the Vitest part.
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../support/paths.js";
import { npmRun } from "../support/run.js";

describe("M00.T01 npm run check", () => {
  it.each(["typecheck", "lint", "format:check"])(
    "`npm run %s` exits 0",
    async (script) => {
      const result = await npmRun(script, REPO_ROOT);
      expect(result.code, result.stdout + result.stderr).toBe(0);
    },
    120_000,
  );

  it("a trivial test exists and runs", () => {
    expect(1 + 1).toBe(2);
  });
});
