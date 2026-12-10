import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer } from "../../test/fixtures/harness-site/server.js";
import { runHarness } from "./run-harness.js";
import { BUILT_IN_CHECKS, harness, registeredChecks, resetRegistry, type Check } from "./registry.js";

afterEach(() => {
  resetRegistry();
});

const demo: Check = { name: "demo", run: () => Promise.resolve({ ok: true, findings: [] }) };

describe("harness.register (M04.T13)", () => {
  it("adds a check to the list", () => {
    harness.register(demo);
    expect(registeredChecks().map((c) => c.name)).toEqual(["demo"]);
  });

  it("returns a function that removes the check again", () => {
    const remove = harness.register(demo);
    remove();
    expect(registeredChecks()).toEqual([]);
  });

  it("rejects a duplicate name and a built-in name", () => {
    harness.register(demo);
    expect(() => harness.register(demo)).toThrow(/already registered/);
    expect(() => harness.register({ ...demo, name: "axe" })).toThrow(/built-in/);
  });

  it("rejects an empty or section-unsafe name", () => {
    expect(() => harness.register({ ...demo, name: "" })).toThrow(/name/);
  });

  it("lists the built-in section names", () => {
    expect(BUILT_IN_CHECKS).toEqual(["console", "screenshots", "crawler", "keyboard", "axe"]);
  });
});

describe("a registered check in a run (M04.T13)", () => {
  let site: Awaited<ReturnType<typeof startFixtureServer>>;
  beforeAll(async () => {
    site = await startFixtureServer();
  });
  afterAll(async () => {
    await site.close();
  });

  it("shows up as its own section, and its failing finding fails the run", async () => {
    harness.register({
      name: "demo",
      run: (page, ctx) =>
        page.title().then((title) => ({
          ok: false,
          findings: [
            { rule: "demo-rule", message: `The title is "${title}"`, selector: "title", width: ctx.width },
          ],
        })),
    });
    const result = await runHarness({
      baseUrl: site.url,
      runDir: mkdtempSync(path.join(os.tmpdir(), "harness-t13-")),
      pages: ["/clean.html"],
      journeys: [],
      widths: [1440],
      lighthouse: false,
    });
    expect(result.report.sections.demo?.findings).toEqual([
      expect.objectContaining({ rule: "demo-rule", message: 'The title is "Clean page"', status: "new" }),
    ]);
    expect(result.report.sections.demo?.ok).toBe(false);
    expect(result.report.ok).toBe(false);
    // The other sections are untouched.
    expect(result.report.sections.crawler?.ok).toBe(true);
  }, 60_000);

  it("a check that throws becomes a finding, not a crashed run", async () => {
    harness.register({ name: "crashy", run: () => Promise.reject(new Error("kaput")) });
    const result = await runHarness({
      baseUrl: site.url,
      runDir: mkdtempSync(path.join(os.tmpdir(), "harness-t13b-")),
      pages: ["/clean.html"],
      journeys: [],
      widths: [1440],
      lighthouse: false,
    });
    expect(result.report.sections.crashy?.findings.map((f) => f.rule)).toEqual(["check-crashed"]);
  }, 60_000);
});
