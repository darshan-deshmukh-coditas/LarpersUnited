import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer, type FixtureServer } from "../../test/fixtures/harness-site/server.js";
import { fixturePath } from "../../test/support/paths.js";
import { tmpRepo, type TmpRepo } from "../../test/support/tmp-repo.js";
import { EventLog } from "../status/events.js";
import { startApp, type RunningApp } from "./app-runner.js";
import { HarnessReportSchema } from "./report.js";
import { runHarness, type Journey } from "./run-harness.js";

function runDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "harness-run-"));
}

describe("runHarness: journeys (M04.T14)", () => {
  let site: FixtureServer;
  beforeAll(async () => {
    site = await startFixtureServer();
  });
  afterAll(async () => {
    await site.close();
  });

  const common = { pages: [] as string[], widths: [1440] };

  it("runs a journey object with the console listeners attached", async () => {
    const journey: Journey = {
      name: "boom",
      async run(page, ctx) {
        await page.goto(ctx.url("/console-error.html"));
        await page.click("#boom");
      },
    };
    const result = await runHarness({
      baseUrl: site.url,
      runDir: runDir(),
      journeys: [journey],
      ...common,
      journeysOnly: true,
    });
    const findings = result.report.sections.journeys?.findings ?? [];
    expect(findings.map((f) => f.rule)).toEqual(["console-error"]);
    expect(findings[0]?.page).toBe("journey:boom");
    expect(result.report.ok).toBe(false);
  }, 60_000);

  it("loads a journey from a file and runs it", async () => {
    const file = path.join(fixturePath("harness-site"), "journeys", "click-boom.mts");
    const result = await runHarness({
      baseUrl: site.url,
      runDir: runDir(),
      journeys: [file],
      ...common,
      journeysOnly: true,
    });
    expect(result.report.sections.journeys?.findings.map((f) => f.rule)).toEqual(["console-error"]);
    expect(result.report.sections.journeys?.findings[0]?.page).toBe("journey:click-boom");
  }, 60_000);

  it("passes a journey that does the right thing, and with journeysOnly has no other sections", async () => {
    const journey: Journey = {
      name: "clean-load",
      async run(page, ctx) {
        await page.goto(ctx.url("/clean.html"));
        await page.click("#primary");
        await page.waitForSelector("#out:not(:empty)");
      },
    };
    const result = await runHarness({
      baseUrl: site.url,
      runDir: runDir(),
      journeys: [journey],
      ...common,
      journeysOnly: true,
    });
    expect(result.report.ok).toBe(true);
    expect(Object.keys(result.report.sections)).toEqual(["journeys"]);
    expect(
      existsSync(path.join(result.report.sections.journeys ? path.dirname(result.reportPath) : "", "shots")),
    ).toBe(false);
  }, 60_000);

  it("fails a journey that throws", async () => {
    const journey: Journey = {
      name: "broken",
      async run(page, ctx) {
        await page.goto(ctx.url("/clean.html"));
        await page.click("#does-not-exist", { timeout: 500 });
      },
    };
    const result = await runHarness({
      baseUrl: site.url,
      runDir: runDir(),
      journeys: [journey],
      ...common,
      journeysOnly: true,
    });
    expect(result.report.sections.journeys?.findings.map((f) => f.rule)).toEqual(["journey-failed"]);
  }, 60_000);

  it("fails a keyboard journey that uses the mouse, and passes one that uses only keys", async () => {
    const mouse: Journey = {
      name: "mouse-user",
      keyboard: true,
      async run(page, ctx) {
        await page.goto(ctx.url("/clean.html"));
        await page.click("#primary");
      },
    };
    const keys: Journey = {
      name: "key-user",
      keyboard: true,
      async run(page, ctx) {
        await page.goto(ctx.url("/clean.html"));
        await page.focus("#primary");
        await page.keyboard.press("Enter");
        await page.waitForSelector("#out:not(:empty)");
      },
    };
    const result = await runHarness({
      baseUrl: site.url,
      runDir: runDir(),
      journeys: [mouse, keys],
      ...common,
      journeysOnly: true,
    });
    const findings = result.report.sections.journeys?.findings ?? [];
    expect(findings.map((f) => [f.page, f.rule])).toEqual([["journey:mouse-user", "journey-used-mouse"]]);
  }, 60_000);
});

describe("runHarness: masking and events (M04.T16)", () => {
  let site: FixtureServer;
  beforeAll(async () => {
    site = await startFixtureServer();
  });
  afterAll(async () => {
    await site.close();
  });

  it("never writes a secret from a console message into report.json", async () => {
    const journey: Journey = {
      name: "leaky",
      async run(page, ctx) {
        await page.goto(ctx.url("/clean.html"));
        await page.evaluate(() => {
          console.error(
            "login failed, access_token=sk-live-abcdef123456 and Bearer eyJhbGciOiJIUzI1NiJ9.payload",
          );
        });
      },
    };
    const dir = runDir();
    const result = await runHarness({
      baseUrl: site.url,
      runDir: dir,
      journeys: [journey],
      pages: [],
      widths: [1440],
      journeysOnly: true,
    });
    const text = readFileSync(result.reportPath, "utf8");
    expect(text).not.toContain("abcdef123456");
    expect(text).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(text).toContain("console-error");
    expect(text).toContain("***");
  }, 60_000);

  it("emits harness.start, harness.finding and harness.end events", async () => {
    const dir = runDir();
    const log = EventLog.open(path.join(dir, "events.db"));
    try {
      const journey: Journey = {
        name: "boom",
        async run(page, ctx) {
          await page.goto(ctx.url("/console-error.html"));
          await page.click("#boom");
        },
      };
      await runHarness({
        baseUrl: site.url,
        runDir: dir,
        runId: "run-1",
        events: log,
        journeys: [journey],
        pages: [],
        widths: [1440],
        journeysOnly: true,
      });
      const types = log.tail(10).map((e) => e.type);
      expect(types).toEqual(["harness.start", "harness.finding", "harness.end"]);
      const end = log.tail(1)[0];
      expect(end?.runId).toBe("run-1");
      expect(end?.data).toMatchObject({ ok: false, findings: 1, new: 1 });
    } finally {
      log.close();
    }
  }, 60_000);
});

describe("runHarness against the sample app (M04.T15, §9 Fri AM)", () => {
  let repo: TmpRepo;
  let app: RunningApp;
  beforeAll(async () => {
    repo = await tmpRepo("sample-app");
    app = await startApp(repo.dir, { mode: "prod", timeoutMs: 120_000 });
  }, 180_000);
  afterAll(async () => {
    await app.stop();
    await repo.cleanup();
  });

  it("writes one report.json with screenshots, crawler, keyboard, axe and perf", async () => {
    const dir = runDir();
    const result = await runHarness({
      baseUrl: app.baseUrl,
      apiUrl: app.apiUrl,
      runDir: dir,
      pages: ["/"],
      routes: ["/api/items"],
      journeys: [],
      budgets: { apiDurationSeconds: 3 },
    });
    expect(result.reportPath).toBe(path.join(dir, "harness", "report.json"));
    const report = HarnessReportSchema.parse(JSON.parse(readFileSync(result.reportPath, "utf8")));
    for (const section of ["screenshots", "console", "crawler", "keyboard", "axe", "perf"]) {
      expect(report.sections[section], section).toBeDefined();
    }
    expect(report.widths).toEqual([375, 1440]);
    for (const width of [375, 1440]) {
      expect(existsSync(path.join(dir, "harness", "shots", `index-${String(width)}.png`))).toBe(true);
    }
    const perf = report.sections.perf?.data as {
      routes: { route: string; requests: number }[];
      lcp: unknown[];
    };
    expect(perf.routes[0]?.route).toBe("/api/items");
    expect(perf.routes[0]?.requests).toBeGreaterThan(20);
    expect(perf.lcp).toHaveLength(1);
    expect(report.sections.crawler?.findings).toEqual([]);
    expect(report.sections.axe?.findings).toEqual([]);
    expect(report.sections.keyboard?.findings).toEqual([]);
    expect(report.sections.screenshots?.findings).toEqual([]);
    expect(report.ok).toBe(true);
  }, 180_000);
});
