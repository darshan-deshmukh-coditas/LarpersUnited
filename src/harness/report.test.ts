import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer } from "../../test/fixtures/harness-site/server.js";
import { runHarness } from "./run-harness.js";
import {
  BaselineFileSchema,
  HarnessReportSchema,
  buildSection,
  findingKey,
  markFindings,
  readBaseline,
  writeBaseline,
  writeReport,
  type Finding,
  type HarnessReport,
} from "./report.js";

function finding(overrides: Partial<Finding> = {}): Finding {
  const base = {
    section: "crawler",
    page: "/dead-button.html",
    selector: "button:nth-of-type(1)",
    rule: "dead-click",
  };
  return {
    ...base,
    key: findingKey(base),
    message: "Clicking did nothing",
    evidence: {},
    status: "new",
    ...overrides,
  };
}

describe("findingKey (M04.T03)", () => {
  it("joins section, page, selector and rule", () => {
    expect(findingKey({ section: "axe", page: "/a", selector: "p.faint", rule: "color-contrast" })).toBe(
      "axe|/a|p.faint|color-contrast",
    );
  });

  it("is stable for the same input and ignores surrounding whitespace", () => {
    const a = findingKey({ section: "axe", page: "/a", selector: " p.faint ", rule: "color-contrast" });
    const b = findingKey({ section: "axe", page: "/a", selector: "p.faint", rule: "color-contrast" });
    expect(a).toBe(b);
  });

  it("uses an empty selector when there is none", () => {
    expect(findingKey({ section: "perf", page: "/api/items", rule: "p95-over-budget" })).toBe(
      "perf|/api/items||p95-over-budget",
    );
  });
});

describe("HarnessReport schema (M04.T03)", () => {
  it("validates a report with every section", () => {
    const names = ["screenshots", "console", "crawler", "keyboard", "axe", "perf", "journeys", "demo"];
    const report: HarnessReport = {
      ok: true,
      mode: "normal",
      baseUrl: "http://localhost:1234",
      widths: [375, 1440],
      pages: ["/"],
      routes: [],
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      sections: Object.fromEntries(names.map((name) => [name, buildSection([])])),
    };
    expect(HarnessReportSchema.parse(report)).toEqual(report);
  });

  it("rejects a finding with an unknown status", () => {
    expect(() =>
      BaselineFileSchema.parse({
        recordedAt: new Date().toISOString(),
        baseUrl: "http://x",
        keys: [],
        findings: [{ ...finding(), status: "maybe" }],
      }),
    ).toThrow();
  });
});

describe("baseline compare (M04.T12)", () => {
  it("marks findings in the baseline as existing and the rest as new", () => {
    const old = finding();
    const fresh = finding({ page: "/other.html", key: findingKey({ ...finding(), page: "/other.html" }) });
    const marked = markFindings([old, fresh], new Set([old.key]));
    expect(marked.map((f) => f.status)).toEqual(["existing", "new"]);
  });

  it("a section is ok when it has no new findings", () => {
    expect(buildSection([finding({ status: "existing" })]).ok).toBe(true);
    expect(buildSection([finding({ status: "new" })]).ok).toBe(false);
    expect(buildSection([]).ok).toBe(true);
  });

  it("round-trips baseline.json", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "harness-baseline-"));
    const file = writeBaseline(dir, "http://localhost:1", [finding()]);
    expect(file).toBe(path.join(dir, "harness", "baseline.json"));
    const loaded = readBaseline(file);
    expect(loaded.keys).toEqual([finding().key]);
  });
});

describe("writeReport", () => {
  it("masks secrets before writing report.json", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "harness-report-"));
    const section = buildSection([finding({ message: "access_token=abcdef123456 leaked" })]);
    const file = writeReport(dir, {
      ok: false,
      mode: "normal",
      baseUrl: "http://localhost:1",
      widths: [375],
      pages: ["/"],
      routes: [],
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      sections: { crawler: section },
    });
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain("abcdef123456");
    expect(text).toContain("***");
    expect(file).toBe(path.join(dir, "harness", "report.json"));
  });
});

describe("baseline mode end to end (M04.T12)", () => {
  let site: Awaited<ReturnType<typeof startFixtureServer>>;
  beforeAll(async () => {
    site = await startFixtureServer();
  });
  afterAll(async () => {
    await site.close();
  });
  const dir = () => mkdtempSync(path.join(os.tmpdir(), "harness-t12-"));
  const base = { journeys: [], widths: [1440], lighthouse: false };

  it("reports a recorded problem as existing, and a new problem on a new page fails the run", async () => {
    const baseDir = dir();
    const recorded = await runHarness({
      baseUrl: site.url,
      runDir: baseDir,
      pages: ["/dead-button.html"],
      mode: "baseline",
      ...base,
    });
    expect(recorded.baselinePath).toBe(path.join(baseDir, "harness", "baseline.json"));
    expect(readBaseline(recorded.baselinePath ?? "").keys).toContain(
      "crawler|/dead-button.html|main > button|dead-click",
    );
    expect(recorded.report.ok).toBe(true);

    const same = await runHarness({
      baseUrl: site.url,
      runDir: dir(),
      pages: ["/dead-button.html"],
      baseline: recorded.baselinePath ?? "",
      ...base,
    });
    const dead = same.report.sections.crawler?.findings ?? [];
    expect(dead.map((f) => f.status)).toEqual(["existing"]);
    expect(same.report.ok).toBe(true);

    const worse = await runHarness({
      baseUrl: site.url,
      runDir: dir(),
      pages: ["/dead-button.html", "/console-error.html"],
      baseline: recorded.baselinePath ?? "",
      ...base,
    });
    const statuses = (worse.report.sections.crawler?.findings ?? []).map((f) => `${f.page}:${f.status}`);
    expect(statuses.sort()).toEqual(["/console-error.html:new", "/dead-button.html:existing"]);
    expect(worse.report.ok).toBe(false);
  }, 120_000);
});
