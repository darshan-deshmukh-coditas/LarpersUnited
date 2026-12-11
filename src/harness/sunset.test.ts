// M06.T23: with `sunset: off` the Sunset gates and checks are not registered, no Sunset baseline
// is written, and the generic console check still fails on a page error. (And the `on` side.)
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { clearSections, capture } from "../gates/baseline.js";
import { GateRegistry } from "../gates/gate.js";
import { registerSunsetBaseline } from "../gates/sunset-baseline.js";
import { tmpRepo } from "../../test/support/tmp-repo.js";
import { launchBrowser } from "./browser.js";
import { consoleCheck } from "./console.js";
import { runCheckOnPage } from "./context.js";
import { registeredChecks, registeredJourneyListeners, resetRegistry } from "./registry.js";
import { registerSunset } from "./sunset.js";

let browser: Browser;
let server: http.Server;
let url: string;

beforeAll(async () => {
  browser = await launchBrowser();
  server = http.createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(
      '<!doctype html><html lang="en"><title>t</title><body><h1>Hi</h1><script>throw new Error("kaboom");</script></body></html>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});
afterAll(async () => {
  await browser.close();
  server.close();
});
afterEach(() => {
  resetRegistry();
  clearSections();
});

describe("M06.T23 sunset off", () => {
  it("registers no Sunset gate, check or baseline section", { timeout: 180_000 }, async () => {
    const registry = new GateRegistry();
    const undo = registerSunset({ services: { sunset: "off" }, gateRegistry: registry });
    expect(registry.names({ sunset: "on" })).toEqual([]);
    expect(registeredChecks()).toEqual([]);
    expect(registeredJourneyListeners()).toEqual([]);
    undo();

    const repo = await tmpRepo("sample-app"); // links the cached node_modules, so its checks really run
    try {
      const baseline = await capture(repo.dir, { install: "never", timeoutMs: 120_000 });
      expect(baseline.sections).not.toHaveProperty("sunset");
    } finally {
      await repo.cleanup();
    }
  });

  it("still fails a page error through the generic console check", async () => {
    const result = await runCheckOnPage(browser, consoleCheck, {
      baseUrl: url,
      pagePath: "/",
      width: 1440,
      shotsDir: ".",
    });
    expect(result.ok).toBe(false);
    expect(result.findings.map((f) => f.rule)).toEqual(["page-error"]);
    expect(result.findings[0]?.message).toContain("kaboom");
  });
});

describe("M06 sunset on", () => {
  it("registers the gates, console listener and screen check, and the baseline section", () => {
    const registry = new GateRegistry();
    const undo = registerSunset({ services: { sunset: "on" }, gateRegistry: registry, baseline: false });
    expect(registry.names({ sunset: "on" })).toEqual(["sunset-setup", "sunset-lint"]);
    expect(registeredChecks().map((c) => c.name)).toEqual(["sunset-screens"]);
    expect(registeredJourneyListeners().map((l) => l.name)).toEqual(["sunset-console"]);
    undo();
    expect(registeredChecks()).toEqual([]);
    expect(() => {
      registerSunsetBaseline();
    }).not.toThrow();
  });
});
