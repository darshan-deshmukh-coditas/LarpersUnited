import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer, type FixtureServer } from "../../test/fixtures/harness-site/server.js";
import { loadConfig } from "../core/config.js";
import { budgetsFromConfig, DEFAULT_BUDGETS, resolveBudgets } from "./budgets.js";
import { lcpFindings, measureLcp, measureRoute, percentile, routeFindings } from "./perf.js";

describe("budgets (M04.T11)", () => {
  it("defaults to the §7b numbers", () => {
    expect(DEFAULT_BUDGETS).toEqual({ apiP95Ms: 300, apiRps: 20, apiDurationSeconds: 10, lcpMs: 2500 });
  });

  it("reads the budgets from the factory config", () => {
    const defaults = loadConfig({ env: {}, envFile: "none", configFile: "none" });
    expect(budgetsFromConfig(defaults.factory)).toEqual(DEFAULT_BUDGETS);
  });

  it("overrides apply on top of the defaults", () => {
    expect(resolveBudgets({ apiP95Ms: 100 })).toEqual({ ...DEFAULT_BUDGETS, apiP95Ms: 100 });
  });

  it("changing the p95 budget changes the verdict", () => {
    const stats = {
      route: "/api/x",
      url: "http://x/api/x",
      requests: 100,
      p50Ms: 180,
      p95Ms: 250,
      errors5xx: 0,
    };
    expect(routeFindings(stats, resolveBudgets({ apiP95Ms: 300 }))).toEqual([]);
    const failing = routeFindings(stats, resolveBudgets({ apiP95Ms: 200 }));
    expect(failing).toEqual([expect.objectContaining({ rule: "api-p95-over-budget", page: "/api/x" })]);
  });

  it("reports 5xx responses and an empty run", () => {
    const base = { route: "/api/x", url: "u", requests: 10, p50Ms: 1, p95Ms: 2 };
    expect(routeFindings({ ...base, errors5xx: 3 }, DEFAULT_BUDGETS).map((f) => f.rule)).toEqual(["api-5xx"]);
    expect(routeFindings({ ...base, requests: 0, errors5xx: 0 }, DEFAULT_BUDGETS).map((f) => f.rule)).toEqual(
      ["api-no-responses"],
    );
  });

  it("computes percentiles by the nearest-rank method", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(values, 95)).toBe(95);
    expect(percentile([5], 95)).toBe(5);
    expect(percentile([], 95)).toBe(0);
  });

  it("flags an LCP over budget, or none measured", () => {
    expect(lcpFindings("/p", 1800, DEFAULT_BUDGETS)).toEqual([]);
    expect(lcpFindings("/p", 3200, DEFAULT_BUDGETS).map((f) => f.rule)).toEqual(["lcp-over-budget"]);
    expect(lcpFindings("/p", undefined, DEFAULT_BUDGETS).map((f) => f.rule)).toEqual(["lcp-unavailable"]);
  });
});

describe("autocannon (M04.T09)", () => {
  let site: FixtureServer;
  beforeAll(async () => {
    site = await startFixtureServer();
  });
  afterAll(async () => {
    await site.close();
  });
  const budgets = resolveBudgets({ apiDurationSeconds: 3 });

  it("fails the 300 ms p95 budget on a route with a 400 ms delay, at 20 rps", async () => {
    const stats = await measureRoute(`${site.url}/api/slow`, "/api/slow", budgets);
    expect(stats.p95Ms).toBeGreaterThanOrEqual(400);
    // 20 rps for 3 s is about 60 requests.
    expect(stats.requests).toBeGreaterThanOrEqual(40);
    expect(stats.requests).toBeLessThanOrEqual(80);
    const findings = routeFindings(stats, budgets);
    expect(findings.map((f) => f.rule)).toEqual(["api-p95-over-budget"]);
  }, 30_000);

  it("passes a fast route", async () => {
    const stats = await measureRoute(`${site.url}/api/fast`, "/api/fast", budgets);
    expect(stats.p95Ms).toBeLessThan(300);
    expect(routeFindings(stats, budgets)).toEqual([]);
  }, 30_000);

  it("counts 5xx responses", async () => {
    const stats = await measureRoute(
      `${site.url}/api/boom`,
      "/api/boom",
      resolveBudgets({ apiDurationSeconds: 1 }),
    );
    expect(stats.errors5xx).toBeGreaterThan(0);
    expect(routeFindings(stats, budgets).map((f) => f.rule)).toContain("api-5xx");
  }, 30_000);
});

describe("Lighthouse (M04.T10, cut-5)", () => {
  let site: FixtureServer;
  beforeAll(async () => {
    site = await startFixtureServer();
  });
  afterAll(async () => {
    await site.close();
  });

  it("reports LCP for clean.html within budget", async () => {
    const lcp = await measureLcp(`${site.url}/clean.html`);
    expect(lcp).toBeTypeOf("number");
    expect(lcpFindings("/clean.html", lcp, DEFAULT_BUDGETS)).toEqual([]);
  }, 120_000);

  it("fails the 2.5 s budget on a page with a 3 s blocking script", async () => {
    // Real timings: Lighthouse's default simulation sometimes leaves the 3 s script out on CI runners.
    const lcp = await measureLcp(`${site.url}/blocking.html`, { throttling: "provided" });
    expect(lcp).toBeGreaterThan(2500);
    expect(lcpFindings("/blocking.html", lcp, DEFAULT_BUDGETS).map((f) => f.rule)).toEqual([
      "lcp-over-budget",
    ]);
  }, 120_000);
});
