/**
 * `runHarness` (M04.10): the checks on every page at every width, then perf, then the journeys,
 * merged into one report (spec §0, §7b, §9 Fri AM).
 *
 * Order per page and width: the built-in checks, then the registered ones. Each check runs in
 * its own fresh browser context. Findings are compared with a baseline when one is given, and
 * only `new` findings fail the run.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, Page } from "playwright";
import type { EventLog } from "../status/events.js";
import { axeCheck } from "./axe.js";
import { newSession, launchBrowser } from "./browser.js";
import { resolveBudgets, type Budgets } from "./budgets.js";
import { consoleCheck } from "./console.js";
import { pageSlug, pageUrl, runCheckOnPage } from "./context.js";
import { crawlerCheck } from "./crawler.js";
import { keyboardCheck } from "./keyboard.js";
import { runPerf } from "./perf.js";
import { registeredChecks, registeredJourneyListeners, type Check, type CheckFinding } from "./registry.js";
import {
  buildSection,
  findingKey,
  harnessDir,
  markFindings,
  readBaseline,
  writeBaseline,
  writeReport,
  type BaselineFile,
  type Finding,
  type HarnessReport,
  type Section,
} from "./report.js";
import { screenshotsCheck } from "./screenshots.js";

export const DEFAULT_WIDTHS = [375, 1440];

/** What a journey gets besides the page. The page already has the console listeners attached. */
export interface JourneyContext {
  baseUrl: string;
  apiUrl?: string | undefined;
  /** The absolute URL of a path on the app. */
  url(pathname: string): string;
}

/**
 * A user journey. A journey file default-exports this object, or a function `(page, ctx)` with
 * optional named exports `name` and `keyboard`.
 */
export interface Journey {
  name: string;
  /** Keys only: a real mouse click during the journey fails it. */
  keyboard?: boolean;
  run(page: Page, ctx: JourneyContext): Promise<void>;
}

export interface HarnessPage {
  path: string;
  /** Lighthouse runs on new pages only. Default true. */
  isNew?: boolean;
}

export interface RunHarnessOptions {
  baseUrl: string;
  apiUrl?: string | undefined;
  /** The run folder; reports go under `<runDir>/harness/`. */
  runDir: string;
  runId?: string;
  /** Page paths (`/items`), or objects when some are not new. */
  pages: readonly (string | HarnessPage)[];
  /** New API routes for autocannon. */
  routes?: readonly string[];
  /** Journey files (`journeys/*.spec.ts`) or journey objects. */
  journeys?: readonly (string | Journey)[];
  widths?: readonly number[];
  /** A `baseline.json` path or its contents: findings in it are `existing`. */
  baseline?: string | BaselineFile;
  /** `baseline` records every finding in `<run>/harness/baseline.json` and does not fail. */
  mode?: "normal" | "baseline";
  /** Only the journeys (the M12 smoke test on the preview). */
  journeysOnly?: boolean;
  budgets?: Partial<Budgets>;
  /** Run Lighthouse on new pages. Default true (config `harness.lighthouse`). */
  lighthouse?: boolean;
  /** Where `harness.start`, `harness.finding` and `harness.end` go. */
  events?: Pick<EventLog, "append">;
  /** Reuse a browser instead of launching one. */
  browser?: Browser;
}

export interface HarnessResult {
  report: HarnessReport;
  reportPath: string;
  /** Set in baseline mode. */
  baselinePath?: string;
}

export async function runHarness(options: RunHarnessOptions): Promise<HarnessResult> {
  const startedAt = new Date();
  const mode = options.mode ?? "normal";
  const widths = [...(options.widths ?? DEFAULT_WIDTHS)];
  const pages: HarnessPage[] = options.pages.map((p) => (typeof p === "string" ? { path: p } : p));
  const routes = [...(options.routes ?? [])];
  const budgets = resolveBudgets(options.budgets);
  const runId = options.runId ?? path.basename(options.runDir);
  const shotsDir = path.join(harnessDir(options.runDir), "shots");
  const emit = (type: string, data: unknown): void => {
    options.events?.append({ runId, station: "test", type, data });
  };

  const baselineKeys = mode === "normal" ? loadBaselineKeys(options.baseline) : new Set<string>();
  emit("harness.start", { baseUrl: options.baseUrl, pages: pages.map((p) => p.path), routes, widths, mode });

  const browser = options.browser ?? (await launchBrowser());
  const raw = new Map<string, Finding[]>();
  const data = new Map<string, unknown[]>();
  const add = (section: string, findings: Finding[]): void => {
    raw.set(section, [...(raw.get(section) ?? []), ...findings]);
  };

  try {
    if (options.journeysOnly !== true) {
      const checks: Check[] = [
        consoleCheck,
        screenshotsCheck,
        crawlerCheck,
        keyboardCheck,
        axeCheck,
        ...registeredChecks(),
      ];
      for (const check of checks) raw.set(check.name, []);

      for (const page of pages) {
        for (const width of widths) {
          for (const check of checks) {
            const outcome = await runCheck(browser, check, {
              baseUrl: options.baseUrl,
              apiUrl: options.apiUrl,
              pagePath: page.path,
              width,
              shotsDir,
            });
            add(
              check.name,
              outcome.findings.map((f) => toFinding(check.name, page.path, width, f)),
            );
            if (outcome.data !== undefined)
              data.set(check.name, [...(data.get(check.name) ?? []), outcome.data]);
          }
        }
      }

      const perf = await runPerf({
        baseUrl: options.baseUrl,
        apiUrl: options.apiUrl,
        routes,
        newPages: pages.filter((p) => p.isNew !== false).map((p) => p.path),
        budgets,
        lighthouse: options.lighthouse ?? true,
      });
      raw.set("perf", []);
      add(
        "perf",
        perf.findings.map((f) => toFinding("perf", f.page, undefined, f)),
      );
      data.set("perf", [perf.data]);
    }

    raw.set("journeys", []);
    for (const entry of options.journeys ?? []) {
      const journey = await loadJourney(entry);
      const outcome = await runJourney(browser, journey, {
        baseUrl: options.baseUrl,
        apiUrl: options.apiUrl,
        width: Math.max(...widths),
      });
      add("journeys", outcome);
    }
  } finally {
    if (options.browser === undefined) await browser.close();
  }

  // Compare with the baseline, one finding per key per section.
  const sections: Record<string, Section> = {};
  const all: Finding[] = [];
  for (const [name, found] of raw) {
    const unique = [...new Map(found.map((f) => [f.key, f])).values()];
    const marked =
      mode === "baseline"
        ? unique.map((f): Finding => ({ ...f, status: "existing" }))
        : markFindings(unique, baselineKeys);
    all.push(...marked);
    const measured = data.get(name);
    sections[name] = buildSection(marked, name === "perf" ? measured?.[0] : measured);
  }

  const report: HarnessReport = {
    ok: Object.values(sections).every((s) => s.ok),
    mode,
    baseUrl: options.baseUrl,
    ...(options.apiUrl === undefined ? {} : { apiUrl: options.apiUrl }),
    widths: options.journeysOnly === true ? [] : widths,
    pages: options.journeysOnly === true ? [] : pages.map((p) => p.path),
    routes: options.journeysOnly === true ? [] : routes,
    startedAt: startedAt.toISOString(),
    endedAt: new Date().toISOString(),
    sections,
  };
  const reportPath = writeReport(options.runDir, report);
  const result: HarnessResult = { report, reportPath };
  if (mode === "baseline") result.baselinePath = writeBaseline(options.runDir, options.baseUrl, all);

  for (const finding of all) {
    emit("harness.finding", {
      key: finding.key,
      section: finding.section,
      page: finding.page,
      rule: finding.rule,
      message: finding.message,
      status: finding.status,
    });
  }
  emit("harness.end", {
    ok: report.ok,
    findings: all.length,
    new: all.filter((f) => f.status === "new").length,
    existing: all.filter((f) => f.status === "existing").length,
    reportPath,
  });
  return result;
}

function loadBaselineKeys(baseline: RunHarnessOptions["baseline"]): Set<string> {
  if (baseline === undefined) return new Set();
  const file = typeof baseline === "string" ? readBaseline(baseline) : baseline;
  return new Set(file.keys);
}

function toFinding(section: string, page: string, width: number | undefined, found: CheckFinding): Finding {
  const selector = found.selector?.trim() === "" ? undefined : found.selector;
  const finding: Finding = {
    key: findingKey({ section, page, selector, rule: found.rule }),
    section,
    page,
    rule: found.rule,
    message: found.message,
    evidence: {
      ...(found.evidence?.screenshot === undefined ? {} : { screenshot: found.evidence.screenshot }),
      ...(found.evidence?.log === undefined ? {} : { log: found.evidence.log }),
    },
    status: "new",
  };
  const w = found.width ?? width;
  if (w !== undefined) finding.width = w;
  if (selector !== undefined) finding.selector = selector;
  return finding;
}

async function runCheck(
  browser: Browser,
  check: Check,
  options: { baseUrl: string; apiUrl: string | undefined; pagePath: string; width: number; shotsDir: string },
): Promise<{ findings: CheckFinding[]; data?: unknown }> {
  try {
    return await runCheckOnPage(browser, check, options);
  } catch (error) {
    return {
      findings: [
        {
          rule: "check-crashed",
          width: options.width,
          message: `The ${check.name} check crashed on ${options.pagePath}: ${errorText(error)}`,
        },
      ],
    };
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? (error.message.split("\n")[0] ?? error.message) : String(error);
}

// ---------- journeys ----------

/** Load a journey from a file, or pass a journey object through. */
async function loadJourney(entry: string | Journey): Promise<Journey> {
  if (typeof entry !== "string") return entry;
  const file = path.resolve(entry);
  if (!existsSync(file)) throw new Error(`Journey file not found: ${entry}`);
  const mod = (await import(pathToFileURL(file).href)) as {
    default?: Journey | Journey["run"];
    name?: string;
    keyboard?: boolean;
  };
  const exported = mod.default;
  if (exported === undefined) throw new Error(`Journey ${entry} has no default export.`);
  if (typeof exported === "function") {
    return {
      name: mod.name ?? pageSlug(path.basename(file).replace(/\.(spec|journey)?\.?[cm]?[jt]s$/, "")),
      ...(mod.keyboard === undefined ? {} : { keyboard: mod.keyboard }),
      run: exported,
    };
  }
  return exported;
}

async function runJourney(
  browser: Browser,
  journey: Journey,
  options: { baseUrl: string; apiUrl: string | undefined; width: number },
): Promise<Finding[]> {
  const page = `journey:${journey.name}`;
  const session = await newSession(browser, {
    width: options.width,
    trackMouse: journey.keyboard === true,
  });
  const found: CheckFinding[] = [];
  const attached = registeredJourneyListeners().map((listener) => listener.attach(session.page));
  try {
    try {
      await journey.run(session.page, {
        baseUrl: options.baseUrl,
        apiUrl: options.apiUrl,
        url: (pathname) => pageUrl(options.baseUrl, pathname),
      });
    } catch (error) {
      found.push({
        rule: "journey-failed",
        message: `Journey "${journey.name}" failed: ${errorText(error)}`,
      });
    }
    // Let a request the last step started finish before the listeners are read.
    await session.page.waitForTimeout(250);
    for (const issue of session.issues) found.push({ rule: issue.rule, message: issue.message });
    for (const listener of attached) found.push(...listener.findings());
    if (journey.keyboard === true && session.mouseClicks() > 0) {
      found.push({
        rule: "journey-used-mouse",
        message: `Keyboard journey "${journey.name}" used the mouse ${String(session.mouseClicks())} time(s).`,
      });
    }
  } finally {
    await session.close().catch(() => undefined);
  }
  return found.map((f) => toFinding("journeys", page, options.width, f));
}
