// M06.T13-T18, T20, T21: the Sunset screen checks S-1 to S-8, against a real dev server.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startApp } from "../../src/harness/app-runner.js";
import { launchBrowser } from "../../src/harness/browser.js";
import { runCheckOnPage } from "../../src/harness/context.js";
import type { CheckFinding, CheckResult } from "../../src/harness/registry.js";
import { resetRegistry } from "../../src/harness/registry.js";
import { runHarness } from "../../src/harness/run-harness.js";
import {
  createSunsetScreens,
  registerSunsetScreens,
  type ScreensData,
  type SunsetScreensOptions,
} from "../../src/harness/sunset-screens.js";
import { applyPatch, type PatchName } from "../support/patch-fixture.js";
import { sunsetAppRepo, warmUp } from "../support/sunset-app.js";

let browser: Browser;
let shots: string;

beforeAll(async () => {
  browser = await launchBrowser();
  shots = mkdtempSync(path.join(tmpdir(), "m06-shots-"));
}, 60_000);
afterAll(async () => {
  await browser.close();
  rmSync(shots, { recursive: true, force: true });
});
afterEach(() => {
  resetRegistry();
});

interface App {
  dir: string;
  sha: string;
  baseUrl: string;
}

/** Start a patched copy of sunset-app (patched BEFORE the server starts) and run `fn` against it. */
async function withApp<T>(
  setup: { patches?: PatchName[]; edits?: Record<string, [string, string]> },
  fn: (app: App) => Promise<T>,
): Promise<T> {
  const repo = await sunsetAppRepo();
  try {
    for (const patch of setup.patches ?? []) applyPatch(repo.dir, patch);
    for (const [file, [from, to]] of Object.entries(setup.edits ?? {})) {
      const full = path.join(repo.dir, file);
      const text = readFileSync(full, "utf8").replace(/\r\n/g, "\n");
      if (!text.includes(from)) throw new Error(`edit: "${from}" not in ${file}`);
      writeFileSync(full, text.replace(from, to));
    }
    const running = await startApp(repo.dir, { mode: "dev" });
    try {
      await warmUp(browser, running.baseUrl);
      return await fn({ dir: repo.dir, sha: repo.sha, baseUrl: running.baseUrl });
    } finally {
      await running.stop();
    }
  } finally {
    await repo.cleanup();
  }
}

/** The check on "/" at each width, with the repo wired in. */
async function screens(
  app: App,
  options: SunsetScreensOptions = {},
  widths: readonly number[] = [375, 1440],
  pagePath = "/",
): Promise<Record<number, CheckResult>> {
  const check = createSunsetScreens({ repoDir: app.dir, startCommit: app.sha, ...options });
  const out: Record<number, CheckResult> = {};
  for (const width of widths) {
    out[width] = await runCheckOnPage(browser, check, {
      baseUrl: app.baseUrl,
      pagePath,
      width,
      shotsDir: shots,
    });
  }
  return out;
}

const ids = (findings: readonly CheckFinding[]): string[] => [...new Set(findings.map((f) => f.rule))].sort();
const T = 240_000;

describe("M06.T20 the clean page", () => {
  it(
    "passes S-1 to S-7 at 375 and 1440 px, and a bottom-drawer assertion would fail on a centred dialog",
    async () => {
      await withApp({}, async (app) => {
        const result = await screens(app);
        for (const width of [375, 1440]) {
          expect(result[width]?.findings, `width ${String(width)}`).toEqual([]);
          const data = result[width]?.data as ScreensData;
          expect(data.results.filter((r) => !r.ok)).toEqual([]);
          expect(data.results.map((r) => r.id)).toEqual(
            expect.arrayContaining(["S-1", "S-2", "S-4", "S-5", "S-6", "S-7"]),
          );
        }
        // S-3's package diff ran once, at the first width.
        expect((result[375]?.data as ScreensData).results.some((r) => r.id === "S-3" && r.ok)).toBe(true);

        const drawer = await screens(app, { drawerOnPhone: true }, [375]);
        expect(ids(drawer[375]?.findings ?? [])).toEqual(["S-4"]);
        expect(drawer[375]?.findings[0]?.message).toContain("bottom drawer");
      });
    },
    T,
  );
});

describe("M06.T13 no SunsetProvider", () => {
  it(
    "goes blank when the Dialog opens (S-1) and throws (S-2)",
    async () => {
      await withApp({ patches: ["no-provider"] }, async (app) => {
        const result = await screens(app, {}, [1440]);
        const findings = result[1440]?.findings ?? [];
        expect(ids(findings)).toEqual(expect.arrayContaining(["S-1", "S-2"]));
        expect(findings.find((f) => f.rule === "S-1")?.message).toContain("went blank after clicking");
        expect(findings.find((f) => f.rule === "S-2")?.message).toMatch(/SunsetProvider|Uncaught/);
        expect(findings.find((f) => f.rule === "S-1")?.evidence?.screenshot).toMatch(/\.png$/);
      });
    },
    T,
  );
});

describe("M06.T14-T15-T18 a page with several problems", () => {
  it(
    "fails S-3, S-4 and S-7 as asked, S-4 only at 375, and S-7 again in dark mode",
    async () => {
      await withApp(
        {
          patches: [
            "wide-element",
            "tall-dialog",
            "icon-button-no-label",
            "skipped-heading",
            "mui-class",
            "antd-dependency",
            "dark-system-theme",
          ],
        },
        async (app) => {
          const result = await screens(app);
          const phone = result[375]?.findings ?? [];
          const desktop = result[1440]?.findings ?? [];

          // S-3: antd in package.json (first call only) and the Mui class in the DOM.
          expect(
            phone
              .filter((f) => f.rule === "S-3")
              .map((f) => f.message)
              .join(" "),
          ).toMatch(/antd is another UI kit/);
          expect(
            desktop
              .filter((f) => f.rule === "S-3")
              .map((f) => f.message)
              .join(" "),
          ).toMatch(/MuiButton-root/);

          // S-4: sideways scroll and an overlay whose buttons are off-screen, at 375 px only.
          const s4 = phone
            .filter((f) => f.rule === "S-4")
            .map((f) => f.message)
            .join(" ");
          expect(s4).toMatch(/scrolls sideways/);
          expect(s4).toMatch(/button "(Cancel|Create)" is off-screen/);
          expect(desktop.some((f) => f.rule === "S-4")).toBe(false);

          // S-7: an icon-only button with no label and a skipped heading, at both widths, light and dark.
          for (const findings of [phone, desktop]) {
            const s7 = findings.filter((f) => f.rule === "S-7");
            const text = s7.map((f) => f.message).join("\n");
            expect(text).toMatch(/button-name|Buttons must have discernible text/);
            expect(text).toMatch(/Heading levels should only increase by one/);
            expect(s7.some((f) => f.message.startsWith("dark: "))).toBe(true);
            expect(s7.some((f) => !f.message.startsWith("dark: "))).toBe(true);
          }
        },
      );
    },
    T,
  );
});

describe("M06.T16 base.css not imported", () => {
  it(
    "fails S-5 because the body font is not the token font",
    async () => {
      await withApp({ patches: ["no-base-css"] }, async (app) => {
        const result = await screens(app);
        for (const width of [375, 1440]) {
          const s5 = (result[width]?.findings ?? []).filter((f) => f.rule === "S-5");
          expect(s5, `width ${String(width)}`).toHaveLength(1);
          expect(s5[0]?.message).toContain("Sunset Inter");
        }
      });
    },
    T,
  );
});

describe("M06.T17 links reload the page", () => {
  it(
    "fails S-6 when the provider has no navigate, and skips the sign-in button",
    async () => {
      await withApp(
        {
          patches: ["no-navigate"],
          edits: {
            "src/App.tsx": [
              '<Link href="/about">About</Link>',
              '<Link href="/about">About</Link> <Link href="/auth/signin">Sign in</Link>',
            ],
          },
        },
        async (app) => {
          const result = await screens(app, {}, [1440]);
          const s6 = (result[1440]?.findings ?? []).filter((f) => f.rule === "S-6");
          expect(s6.length).toBeGreaterThanOrEqual(1);
          const text = s6.map((f) => f.message).join("\n");
          expect(text).toContain('"About"');
          expect(text).not.toContain("Sign in");
        },
      );
    },
    T,
  );
});

describe("M06.T21 screen baseline", () => {
  it(
    "a failure in the preflight baseline does not fail the run, and a new one on another page does",
    async () => {
      const broken = ['<Section title="Why">', '<Section title="Why" level={4}>'] as [string, string];
      await withApp({ patches: ["skipped-heading"], edits: { "src/AboutPage.tsx": broken } }, async (app) => {
        const runDir = mkdtempSync(path.join(tmpdir(), "m06-baseline-"));
        try {
          registerSunsetScreens({ repoDir: app.dir, startCommit: app.sha });
          const common = { baseUrl: app.baseUrl, runDir, lighthouse: false, widths: [1440] };

          // Preflight, on the base branch: only "/" is known.
          const pre = await runHarness({ ...common, pages: ["/"], mode: "baseline" });
          expect(pre.baselinePath).toBeDefined();
          expect(pre.report.sections["sunset-screens"]?.findings.length).toBeGreaterThan(0);

          const only = await runHarness({ ...common, pages: ["/"], baseline: pre.baselinePath as string });
          expect(only.report.sections["sunset-screens"]?.ok).toBe(true);

          // The card adds /about, which has the same kind of problem: that one is new.
          const run = await runHarness({
            ...common,
            pages: ["/", "/about"],
            baseline: pre.baselinePath as string,
          });
          const section = run.report.sections["sunset-screens"];
          expect(section?.ok).toBe(false);
          const byPage = (page: string) =>
            section?.findings.filter((f) => f.page === page).map((f) => f.status);
          expect(byPage("/")?.every((s) => s === "existing")).toBe(true);
          expect(byPage("/about")).toContain("new");
        } finally {
          rmSync(runDir, { recursive: true, force: true });
        }
      });
    },
    T * 2,
  );
});
