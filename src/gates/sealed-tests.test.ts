import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FACTORY_ROOT } from "../core/config.js";
import { tmpRepo, type TmpRepo } from "../../test/support/tmp-repo.js";
import {
  addLoginTests,
  assertRed,
  DEFAULT_VAULT_ROOT,
  readManifest,
  runSealed,
  vaultDir,
  verifyVault,
  writeVault,
} from "./sealed-tests.js";

const apiTest = (body: string, importPath = "../../server/app.js"): string =>
  [
    `import request from "supertest";`,
    `import { describe, expect, it } from "vitest";`,
    `import { createApp } from "${importPath}";`,
    body,
  ].join("\n");

/** Fails on the sample app: it has no q filter yet. */
const FAILING = apiTest(`
describe("AC-4", () => {
  it("filters by q", async () => {
    const res = await request(createApp()).get("/api/items?q=alp");
    expect(res.body.items).toHaveLength(1);
  });
});`);
/** Passes on the sample app. */
const PASSING = apiTest(`
describe("AC-0", () => {
  it("lists items", async () => {
    const res = await request(createApp()).get("/api/items");
    expect(res.status).toBe(200);
  });
});`);
const BROKEN = apiTest(
  `describe("AC-9", () => { it("x", () => { expect(createApp).toBeDefined(); }); });`,
  "../../server/nope.js",
);

const UI_SPEC = `import { test, expect } from "playwright/test";
test.describe("AC-5", () => {
  test("shows a count", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("3 items")).toBeVisible();
  });
});`;

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "factory-vault-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("vault (M08.02)", () => {
  it("M08.T03 writes under var/vault/<runId>/ with sha256 and criteria in manifest.json", () => {
    expect(vaultDir("run1")).toBe(path.join(FACTORY_ROOT, "var", "vault", "run1"));
    expect(DEFAULT_VAULT_ROOT.startsWith(FACTORY_ROOT)).toBe(true);

    const dir = writeVault(
      "run1",
      [{ path: "api/a.test.ts", content: "x", criteria: ["AC-1", "AC-1", "AC-2"] }],
      {
        root,
      },
    );
    expect(dir).toBe(path.join(root, "run1"));
    const [entry] = readManifest(dir).files;
    expect(entry).toMatchObject({ path: "api/a.test.ts", criteria: ["AC-1", "AC-2"], source: "sealed" });
    expect(entry?.sha256).toBe(createHash("sha256").update("x").digest("hex"));
    expect(readFileSync(path.join(dir, "api", "a.test.ts"), "utf8")).toBe("x");
    expect(verifyVault(dir).ok).toBe(true);
  });

  it("rejects paths that escape the vault", () => {
    for (const bad of ["../x.ts", "/abs/x.ts", "api/../../x.ts", "flat.ts", "api\\x.ts"]) {
      expect(() => writeVault("run1", [{ path: bad, content: "", criteria: [] }], { root })).toThrow(
        /safe vault path/,
      );
    }
  });

  it("merges later writes by path and keeps the files read-only", () => {
    writeVault("r", [{ path: "api/a.test.ts", content: "1", criteria: ["AC-1"] }], { root });
    const dir = writeVault(
      "r",
      [
        { path: "api/a.test.ts", content: "2", criteria: ["AC-1"] },
        { path: "api/b.test.ts", content: "3", criteria: ["AC-2"] },
      ],
      { root },
    );
    expect(readManifest(dir).files.map((f) => f.path)).toEqual(["api/a.test.ts", "api/b.test.ts"]);
    expect(() => {
      writeFileSync(path.join(dir, "api", "a.test.ts"), "tampered");
    }).toThrow();
    expect(verifyVault(dir).ok).toBe(true);
  });

  it("M08.T04 verifyVault fails when a file no longer matches its hash", () => {
    const dir = writeVault("r", [{ path: "api/a.test.ts", content: "1", criteria: [] }], { root });
    expect(verifyVault(dir)).toEqual({ ok: true, problems: [] });
    const file = path.join(dir, "api", "a.test.ts");
    chmodSync(file, 0o644);
    writeFileSync(file, "changed behind the manifest's back");
    const check = verifyVault(dir);
    expect(check.ok).toBe(false);
    expect(check.problems).toEqual(["api/a.test.ts changed after it was sealed"]);
    rmSync(file);
    expect(verifyVault(dir).problems).toEqual(["api/a.test.ts is missing"]);
  });
});

describe("runner and red check (M08.03, M08.04)", () => {
  let repo: TmpRepo;
  beforeEach(async () => {
    repo = await tmpRepo("sample-app");
  });
  afterEach(async () => {
    await repo.cleanup();
  });

  it("runSealed reports a failing and a passing test in a copy (M08.T05 runner half)", async () => {
    const vault = writeVault(
      "run-a",
      [
        { path: "api/fail.test.ts", content: FAILING, criteria: ["AC-4"] },
        { path: "api/pass.test.ts", content: PASSING, criteria: ["AC-0"] },
      ],
      { root },
    );
    const run = await runSealed(vault, repo.dir);
    const by = (file: string) => run.results.filter((r) => r.file === file);
    expect(by("api/fail.test.ts")).toMatchObject([{ test: "AC-4 > filters by q", status: "failed" }]);
    expect(by("api/fail.test.ts")[0]?.message).toMatch(/expected .* to have a length of 1/);
    expect(by("api/pass.test.ts")).toMatchObject([{ test: "AC-0 > lists items", status: "passed" }]);
  });

  it("M08.T05 assertRed keeps an assertion failure, drops a pass and reports an import error as broken", async () => {
    const vault = writeVault(
      "run-b",
      [
        { path: "api/fail.test.ts", content: FAILING, criteria: ["AC-4"] },
        { path: "api/pass.test.ts", content: PASSING, criteria: ["AC-0"] },
        { path: "api/broken.test.ts", content: BROKEN, criteria: ["AC-9"] },
        { path: "ui/count.spec.ts", content: UI_SPEC, criteria: ["AC-5"] },
      ],
      { root },
    );
    const events: { type: string; data: unknown }[] = [];
    const red = await assertRed(vault, repo.dir, {
      copyRoot: path.join(root, "copies"),
      emit: (type, data) => events.push({ type, data }),
    });
    expect(red.kept).toEqual(["api/fail.test.ts"]);
    expect(red.dropped).toEqual(["api/pass.test.ts"]);
    expect(red.broken).toEqual(["api/broken.test.ts"]);
    expect(red.brokenMessages["api/broken.test.ts"]).toMatch(/nope/);
    // no app URL for the red check: the UI spec cannot run, so it stays for integration
    expect(red.unchecked).toEqual(["ui/count.spec.ts"]);
    expect(events).toContainEqual({
      type: "sealed.dropped",
      data: { file: "api/pass.test.ts", why: "passes on the base commit: proves nothing" },
    });

    const manifest = readManifest(vault);
    expect(manifest.files.map((f) => f.path)).toEqual(["api/fail.test.ts", "ui/count.spec.ts"]);
    expect(manifest.redCheckedAt).toBeDefined();
    expect(verifyVault(vault).ok).toBe(true);
    // the copy is gone and the target is untouched
    expect(existsSync(path.join(root, "copies", "red-run-b"))).toBe(false);
    expect(existsSync(path.join(repo.dir, ".sealed"))).toBe(false);
  });
});

describe("login tests join the vault (M08.06)", () => {
  const signInSpec = {
    criteria: [{ id: "AC-1", text: "A user can sign in with Potato." }],
    api: { needsLogin: true },
  };

  it("M08.T07 copies the 7 login tests with source login when the spec touches sign-in", () => {
    const dir = vaultDir("run-l", { root });
    expect(addLoginTests(dir, signInSpec, "stub")).toBe(true);
    const entry = readManifest(dir).files.find((f) => f.source === "login");
    expect(entry).toMatchObject({ path: "login/login.spec.ts", criteria: ["AC-1"] });
    expect(readFileSync(path.join(dir, "login", "login.spec.ts"), "utf8")).toContain("runLoginTests");
    expect(verifyVault(dir).ok).toBe(true);
  });

  it("M08.T07 with potato off it records 'login: off' and adds no login entry", () => {
    const dir = vaultDir("run-m", { root });
    expect(addLoginTests(dir, signInSpec, "off")).toBe(false);
    const manifest = readManifest(dir);
    expect(manifest.notes).toEqual(["login: off"]);
    expect(manifest.files.some((f) => f.source === "login")).toBe(false);
  });

  it("adds nothing when the spec does not touch sign-in", () => {
    const dir = vaultDir("run-n", { root });
    expect(
      addLoginTests(
        dir,
        { criteria: [{ id: "AC-1", text: "Filter the list." }], api: { needsLogin: false } },
        "full",
      ),
    ).toBe(false);
    expect(readManifest(dir).files).toEqual([]);
  });
});
