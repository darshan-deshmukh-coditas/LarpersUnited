// M06.T19 and the pure parts of S-3 and S-5.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/paths.js";
import { tmpRepo, type TmpRepo } from "../../test/support/tmp-repo.js";
import {
  addedDependencyProblems,
  checkSigninScreenshots,
  firstFamily,
  fontFromTokens,
} from "./sunset-screens.js";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "m06-screens-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("M06.T19 S-8 sign-in screenshots", () => {
  it("fails when the screenshots from login test 1 are missing, and passes when both exist", () => {
    expect(checkSigninScreenshots(dir)).toEqual({
      ok: false,
      missing: ["signin-375.png", "signin-1440.png"],
    });
    writeFileSync(path.join(dir, "signin-375.png"), "x");
    expect(checkSigninScreenshots(dir)).toEqual({ ok: false, missing: ["signin-1440.png"] });
    writeFileSync(path.join(dir, "signin-1440.png"), "x");
    expect(checkSigninScreenshots(dir)).toEqual({ ok: true, missing: [] });
  });
});

describe("S-5 helpers", () => {
  it("reads the body font from the real tokens.json shape and compares first families", () => {
    expect(fontFromTokens(path.join(fixturePath("fake-sunset"), "tokens.json"))).toBe("Sunset Inter");
    expect(fontFromTokens(path.join(dir, "missing.json"))).toBeUndefined();
    expect(firstFamily('"Sunset Inter", -apple-system, sans-serif')).toBe("sunset inter");
    expect(firstFamily('"Times New Roman"')).not.toBe("sunset inter");
  });
});

describe("S-3 package diff", () => {
  let repo: TmpRepo;
  beforeAll(async () => {
    repo = await tmpRepo("sunset-app", { deps: "none" });
    const file = path.join(repo.dir, "package.json");
    const pkg = JSON.parse((await import("node:fs")).readFileSync(file, "utf8")) as {
      dependencies: Record<string, string>;
    };
    Object.assign(pkg.dependencies, {
      antd: "5.0.0",
      "left-pad": "1.3.0",
      "date-fns": "4.0.0",
      "@shadcn/react": "1.0.0",
    });
    writeFileSync(file, JSON.stringify(pkg, null, 2));
  });
  afterAll(async () => {
    await repo.cleanup();
  });

  it("flags another UI kit, and a dependency no card lists, but not Sunset's own @shadcn/react", async () => {
    const problems = await addedDependencyProblems(repo.dir, repo.sha, ["date-fns"]);
    expect(problems).toEqual([
      { name: "antd", reason: "foreign-kit" },
      { name: "left-pad", reason: "not-in-a-card" },
    ]);
  });

  it("flags a UI kit even when a card lists it", async () => {
    const problems = await addedDependencyProblems(repo.dir, repo.sha, ["antd", "left-pad", "date-fns"]);
    expect(problems).toEqual([{ name: "antd", reason: "foreign-kit" }]);
  });
});
