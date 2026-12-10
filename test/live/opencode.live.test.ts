// M02.T21 (live): runOpenCode with one code-S model edits one file in a temp copy of the sample app.
// Needs OPENCODE_API_KEY and an installed `opencode` (npm i; pinned as opencode-ai).
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runOpenCode } from "../../src/router/opencode.js";
import { loadFactoryEnv } from "../support/env.js";
import { tmpRepo, type TmpRepo } from "../support/tmp-repo.js";

loadFactoryEnv();
const MODEL = process.env["OPENCODE_LIVE_MODEL"] ?? "opencode/deepseek-v4.1-flash-free";

describe.skipIf(!process.env["OPENCODE_API_KEY"])("live opencode (M02.T21)", () => {
  let repo: TmpRepo;
  beforeAll(async () => {
    repo = await tmpRepo("sample-app", { deps: "none" });
  });
  afterAll(async () => {
    await repo.cleanup();
  });

  it("edits one file and returns its transcript", async () => {
    const result = await runOpenCode({
      worktree: repo.dir,
      model: MODEL,
      agent: "build",
      prompt: "Add a line `// reviewed by factory` at the very top of server/app.ts. Change nothing else.",
      timeoutMs: 240_000,
    });
    expect(result.exitCode).toBe(0);
    expect(result.transcript.length).toBeGreaterThan(0);
    expect(readFileSync(path.join(repo.dir, "server", "app.ts"), "utf8")).toContain("// reviewed by factory");
  });
});
