import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runLoginTests, type LoginOutcome } from "../../src/harness/login.spec.js";
import { registerLoginCheck } from "../../src/harness/login-report.js";
import { runHarness } from "../../src/harness/run-harness.js";
import { launchBrowser, startLoginFixture, type LoginFixture } from "./fixtures.js";

let browser: Browser;
let good: LoginFixture;
let noState: LoginFixture;
let runDir: string;
let goodOutcomes: LoginOutcome[];
let noStateOutcomes: LoginOutcome[];

const target = (f: LoginFixture, screensDir?: string) => ({
  appUrl: f.app.baseUrl,
  protectedPage: "/dashboard",
  protectedApi: "/api/me",
  stub: f.login.stub,
  ...(screensDir === undefined ? {} : { screensDir }),
});

beforeAll(async () => {
  runDir = mkdtempSync(path.join(tmpdir(), "m05-login-"));
  [browser, good, noState] = await Promise.all([
    launchBrowser(),
    startLoginFixture("login-good"),
    startLoginFixture("login-no-state"),
  ]);
  goodOutcomes = await runLoginTests(target(good, path.join(runDir, "harness", "screens")), browser);
  noStateOutcomes = await runLoginTests(target(noState), browser);
});

afterAll(async () => {
  await browser.close();
  await Promise.all([good.stop(), noState.stop()]);
  rmSync(runDir, { recursive: true, force: true });
});

describe("M05.04 fixtures", () => {
  it("start with POTATO_BASE_URL set to a running stub, and the protected API answers 401 without a login", async () => {
    for (const f of [good, noState]) {
      expect((await fetch(`${f.app.baseUrl}/api/me`)).status).toBe(401);
      expect((await fetch(`${f.app.baseUrl}/dashboard`, { redirect: "manual" })).status).toBe(302);
    }
  });
});

describe("M05.T11 login-good", () => {
  it("passes all 7 login tests", () => {
    expect(goodOutcomes.map((o) => o.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const failed = goodOutcomes.filter((o) => !o.ok);
    expect(failed).toEqual([]);
  });
});

describe("M05.T12 login-no-state", () => {
  it("fails test 2 and names AUTH-02", () => {
    const failed = noStateOutcomes.filter((o) => !o.ok);
    expect(failed.map((o) => o.n)).toEqual([2]);
    expect(failed[0]?.failure?.rule).toBe("AUTH-02");
  });
});

describe("M05.T13 sign-in screenshots", () => {
  it("test 1 saves signin-375.png and signin-1440.png under <run>/harness/screens/", () => {
    const dir = path.join(runDir, "harness", "screens");
    expect(readdirSync(dir).sort()).toEqual(["signin-1440.png", "signin-375.png"]);
    for (const file of readdirSync(dir))
      expect(readFileSync(path.join(dir, file)).subarray(1, 4).toString()).toBe("PNG");
  });
});

describe("M05.T16 masking", () => {
  it("report.json has a login section and holds no client_secret, refresh token or bearer token", async () => {
    const { stub } = noState.login;
    const unregister = registerLoginCheck("full", target(noState));
    try {
      const { report, reportPath } = await runHarness({
        baseUrl: noState.app.baseUrl,
        runDir,
        pages: ["/"],
        widths: [375],
        lighthouse: false,
        browser,
      });
      expect(report.sections["login"]?.ok).toBe(false);
      expect(report.sections["login"]?.findings.map((f) => f.rule)).toEqual(["AUTH-02"]);
      const secrets = [
        noState.login.env.POTATO_CLIENT_SECRET,
        ...stub.calls.flatMap((c) => [c.issuedRefreshToken, c.bearer]),
      ].filter((s): s is string => s !== undefined);
      expect(secrets.length).toBeGreaterThan(2);
      const text = readFileSync(reportPath, "utf8");
      for (const secret of secrets) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/eyJ[\w-]+\.[\w-]+\./);
      const log = noState.app.logTail(500) + good.app.logTail(500);
      for (const secret of secrets) expect(log).not.toContain(secret);
    } finally {
      unregister();
    }
  }, 120_000);
});
