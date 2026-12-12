/**
 * Speed checks (M04.08, M04.09, spec §7b "Fast enough"): autocannon on each new API route and
 * Lighthouse on each new page.
 */
import autocannon from "autocannon";
import lighthouse from "lighthouse";
import { chromium } from "playwright";
import { pickFreePort } from "./app-runner.js";
import { pageUrl } from "./context.js";
import type { Budgets } from "./budgets.js";
import type { CheckFinding } from "./registry.js";

/** A perf finding names the route or page it is about. */
export type PerfFinding = CheckFinding & { page: string };

export interface RouteStats {
  route: string;
  url: string;
  requests: number;
  p50Ms: number;
  p95Ms: number;
  errors5xx: number;
}

/** The nearest-rank percentile of `values` (not sorted). 0 for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] ?? 0;
}

/** Send `budgets.apiRps` requests a second to `url` for `budgets.apiDurationSeconds` and record the latency. */
export async function measureRoute(url: string, route: string, budgets: Budgets): Promise<RouteStats> {
  const latencies: number[] = [];
  let errors5xx = 0;
  await new Promise<void>((resolve, reject) => {
    const instance = autocannon(
      {
        url,
        connections: Math.max(1, Math.min(20, Math.ceil(budgets.apiRps))),
        overallRate: budgets.apiRps,
        duration: budgets.apiDurationSeconds,
      },
      (error) => {
        if (error) reject(error instanceof Error ? error : new Error(String(error)));
        else resolve();
      },
    );
    // autocannon's own histogram has no p95, so collect each response time.
    instance.on("response", (_client, statusCode, _bytes, responseTime) => {
      latencies.push(responseTime);
      if (statusCode >= 500) errors5xx += 1;
    });
  });
  return {
    route,
    url,
    requests: latencies.length,
    p50Ms: Math.round(percentile(latencies, 50)),
    p95Ms: Math.round(percentile(latencies, 95)),
    errors5xx,
  };
}

export function routeFindings(stats: RouteStats, budgets: Budgets): PerfFinding[] {
  const findings: PerfFinding[] = [];
  if (stats.requests === 0) {
    findings.push({
      page: stats.route,
      rule: "api-no-responses",
      message: `${stats.route} gave no response during the load run.`,
    });
    return findings;
  }
  if (stats.errors5xx > 0) {
    findings.push({
      page: stats.route,
      rule: "api-5xx",
      message: `${String(stats.errors5xx)} of ${String(stats.requests)} requests to ${stats.route} returned 5xx.`,
    });
  }
  if (stats.p95Ms > budgets.apiP95Ms) {
    findings.push({
      page: stats.route,
      rule: "api-p95-over-budget",
      message: `${stats.route} p95 is ${String(stats.p95Ms)} ms at ${String(budgets.apiRps)} rps, over the ${String(budgets.apiP95Ms)} ms budget.`,
    });
  }
  return findings;
}

/**
 * Lighthouse on the mobile profile; returns the largest contentful paint in ms, or undefined
 * when Lighthouse could not measure one. Lighthouse drives its own Chromium over the debugging port.
 */
/**
 * `throttling`: `simulate` (Lighthouse's default, an estimate from a model of the load) or `provided`
 * (the timings the browser actually saw). The factory uses the default; a test that needs a
 * deterministic answer uses `provided`.
 */
export async function measureLcp(
  url: string,
  options: { throttling?: "simulate" | "provided" } = {},
): Promise<number | undefined> {
  const port = await pickFreePort();
  const browser = await chromium.launch({
    headless: true,
    args: [`--remote-debugging-port=${String(port)}`],
  });
  try {
    const result = await lighthouse(url, {
      port,
      output: "json",
      logLevel: "error",
      onlyCategories: ["performance"],
      formFactor: "mobile",
      ...(options.throttling ? { throttlingMethod: options.throttling } : {}),
    });
    const value = result?.lhr.audits["largest-contentful-paint"]?.numericValue;
    return typeof value === "number" ? Math.round(value) : undefined;
  } finally {
    await browser.close();
  }
}

export function lcpFindings(page: string, lcpMs: number | undefined, budgets: Budgets): PerfFinding[] {
  if (lcpMs === undefined) {
    return [{ page, rule: "lcp-unavailable", message: `Lighthouse could not measure the LCP of ${page}.` }];
  }
  if (lcpMs > budgets.lcpMs) {
    return [
      {
        page,
        rule: "lcp-over-budget",
        message: `${page} LCP is ${String(lcpMs)} ms on the mobile profile, over the ${String(budgets.lcpMs)} ms budget.`,
      },
    ];
  }
  return [];
}

export interface PerfRun {
  findings: PerfFinding[];
  data: { routes: RouteStats[]; lcp: { page: string; lcpMs: number | undefined }[] };
}

export interface PerfOptions {
  /** Where the API answers. Falls back to `baseUrl`. */
  apiUrl?: string | undefined;
  baseUrl: string;
  routes: readonly string[];
  /** Pages to run Lighthouse on: only the new ones. */
  newPages: readonly string[];
  budgets: Budgets;
  lighthouse: boolean;
}

/** Run autocannon on each route, one after another, then Lighthouse on each new page. */
export async function runPerf(options: PerfOptions): Promise<PerfRun> {
  const findings: PerfFinding[] = [];
  const routes: RouteStats[] = [];
  const lcp: PerfRun["data"]["lcp"] = [];

  for (const route of options.routes) {
    const stats = await measureRoute(
      pageUrl(options.apiUrl ?? options.baseUrl, route),
      route,
      options.budgets,
    );
    routes.push(stats);
    findings.push(...routeFindings(stats, options.budgets));
  }
  if (options.lighthouse) {
    for (const page of options.newPages) {
      let value: number | undefined;
      try {
        value = await measureLcp(pageUrl(options.baseUrl, page));
      } catch (error) {
        findings.push({
          page,
          rule: "lighthouse-failed",
          message: `Lighthouse failed on ${page}: ${error instanceof Error ? error.message : String(error)}`,
        });
        continue;
      }
      lcp.push({ page, lcpMs: value });
      findings.push(...lcpFindings(page, value, options.budgets));
    }
  }
  return { findings, data: { routes, lcp } };
}
