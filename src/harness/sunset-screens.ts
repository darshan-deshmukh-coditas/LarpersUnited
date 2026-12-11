/**
 * Sunset screen checks S-1 to S-8 (M06.07-09, spec §7d), run against the dev server at 375 and
 * 1440 px. No human and no model: they read the DOM, the console, screenshots and axe.
 *
 * Sunset's warnings and provider errors only appear in development, so this check needs the dev
 * server. Failures already on the base branch go in the harness baseline (`mode: "baseline"`), and
 * only new ones fail a later run, per page and width: every finding's selector starts with the
 * width (`375px`), because a harness finding key has no width of its own.
 */
import { AxeBuilder } from "@axe-core/playwright";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { usesSystemOrDarkTheme } from "../gates/sunset-setup.js";
import { git } from "../orchestrator/git.js";
import { AXE_TAGS } from "./axe.js";
import { pageSlug } from "./context.js";
import { harness, type Check, type CheckContext, type CheckFinding } from "./registry.js";
import type { HarnessReport as Report } from "./report.js";
import { attachSunsetConsole, type ConsoleHit, type SunsetConsole } from "./sunset-console.js";

export type ScreenId = "S-1" | "S-2" | "S-3" | "S-4" | "S-5" | "S-6" | "S-7" | "S-8";

export interface ScreenResult {
  id: ScreenId;
  ok: boolean;
  detail: string;
  screenshot?: string;
}

export interface ScreensData {
  page: string;
  width: number;
  results: ScreenResult[];
}

export interface SunsetScreensOptions {
  /** The app being checked: its `package.json`, `node_modules/@coditas-ai/sunset-ui/tokens.json` and source. */
  repoDir?: string;
  /** The run's start commit, to find the dependencies the run added (S-3). */
  startCommit?: string;
  /** Dependencies some card lists in its allowed changes (S-3). */
  allowedDependencies?: readonly string[];
  /** Where login test 1 put `signin-375.png` and `signin-1440.png` (S-8). S-8 is skipped when unset. */
  screensDir?: string;
  /** Also assert that overlays open as a bottom drawer at 375 px (S-4). Off until the pinned docs confirm it. */
  drawerOnPhone?: boolean;
  /** Buttons clicked per page and width. Default 12. */
  maxTriggers?: number;
  /** Widths S-8 expects. Default 375 and 1440. */
  signinWidths?: readonly number[];
}

export const PHONE_MAX_WIDTH = 480;
const VIEWPORT_HEIGHT = 900;

// ---------- S-3: foreign kits ----------

/** Dependencies that are another UI kit or icon set. Sunset's own `@shadcn/react` and Phosphor are fine. */
export const FOREIGN_KIT =
  /^(@mui\/|@emotion\/|antd$|@ant-design\/|@chakra-ui\/|react-bootstrap|bootstrap$|@mantine\/|@radix-ui\/|@headlessui\/|@heroicons\/|@fortawesome\/|@tabler\/icons|@blueprintjs\/|@fluentui\/|lucide-react|react-icons|semantic-ui-react|primereact|evergreen-ui|rsuite|@nextui-org\/|@nextui\/)/;
const SUNSET_OWN = new Set(["@shadcn/react", "@coditas-ai/sunset-ui", "@phosphor-icons/react", "recharts"]);

function dependencyNames(json: string): Set<string> {
  const pkg = JSON.parse(json) as { dependencies?: object; devDependencies?: object };
  return new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
}

export interface DependencyProblem {
  name: string;
  reason: "foreign-kit" | "not-in-a-card";
}

/** Dependencies the run added to `package.json` that break S-3. */
export async function addedDependencyProblems(
  repoDir: string,
  startCommit: string,
  allowed: readonly string[],
): Promise<DependencyProblem[]> {
  const file = path.join(repoDir, "package.json");
  if (!existsSync(file)) return [];
  let before: Set<string>;
  try {
    before = dependencyNames(await git(repoDir, ["show", `${startCommit}:package.json`]));
  } catch {
    before = new Set();
  }
  const problems: DependencyProblem[] = [];
  for (const name of dependencyNames(readFileSync(file, "utf8"))) {
    if (before.has(name) || SUNSET_OWN.has(name)) continue;
    if (FOREIGN_KIT.test(name)) problems.push({ name, reason: "foreign-kit" });
    else if (!allowed.includes(name)) problems.push({ name, reason: "not-in-a-card" });
  }
  return problems;
}

// ---------- S-5: the font token ----------

/** The body font's first family from the package's `tokens.json`, or `undefined` when it has none. */
export function fontFromTokens(tokensFile: string): string | undefined {
  if (!existsSync(tokensFile)) return undefined;
  const tokens = JSON.parse(readFileSync(tokensFile, "utf8")) as {
    font?: Record<string, { $type?: string; $value?: unknown }>;
  };
  const fonts = Object.entries(tokens.font ?? {});
  const pick = (fonts.find(([name]) => name === "inter") ??
    fonts.find(([, t]) => t.$type === "fontFamily"))?.[1];
  const value = pick?.$value;
  const first = Array.isArray(value)
    ? (value[0] as unknown)
    : typeof value === "string"
      ? value.split(",")[0]
      : undefined;
  return typeof first === "string" ? first.replace(/["']/g, "").trim() : undefined;
}

export const firstFamily = (cssFamily: string): string =>
  (cssFamily.split(",")[0] ?? "").replace(/["']/g, "").trim().toLowerCase();

// ---------- S-8: the sign-in screenshots ----------

export function checkSigninScreenshots(
  screensDir: string,
  widths: readonly number[] = [375, 1440],
): { ok: boolean; missing: string[] } {
  const missing = widths
    .map((w) => `signin-${String(w)}.png`)
    .filter((f) => !existsSync(path.join(screensDir, f)));
  return { ok: missing.length === 0, missing };
}

// ---------- in-page scripts (plain source: no build step may rewrite them) ----------

const BUTTONS = "button, [role='button']";
const LINKS = "a[href]";

const LIST_CONTROLS = String.raw`((selector, internalOnly) => {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const label = (el) => (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60);
  return [...document.querySelectorAll(selector)].map((el, index) => ({ el, index })).filter(({ el }) => {
    if (!visible(el) || el.matches(":disabled") || el.closest("[data-harness-skip]") || el.closest("[role=dialog]")) return false;
    if (/sign.?in|log.?in|login/i.test(label(el))) return false;
    if (internalOnly) {
      if (el.origin !== location.origin || el.target === "_blank" || /^(mailto:|tel:|javascript:)/i.test(el.getAttribute("href") || "")) return false;
    }
    return true;
  }).map(({ el, index }) => ({ index, label: label(el), href: el.getAttribute("href") }));
})`;

const OVERLAYS = String.raw`((drawer) => {
  const vw = window.innerWidth, vh = window.innerHeight, slack = 1.5;
  const rectOf = (el) => el.getBoundingClientRect();
  const shown = (el) => { const r = rectOf(el); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const inside = (r) => r.left >= -slack && r.top >= -slack && r.right <= vw + slack && r.bottom <= vh + slack;
  const problems = [];
  let count = 0;
  for (const overlay of document.querySelectorAll("[role=dialog], [role=alertdialog]")) {
    if (!shown(overlay)) continue;
    count++;
    const box = rectOf(overlay);
    if (!inside(box)) problems.push("the overlay does not fit the viewport (" + Math.round(box.left) + "," + Math.round(box.top) + " to " + Math.round(box.right) + "," + Math.round(box.bottom) + " in " + vw + "x" + vh + ")");
    const ids = (overlay.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
    const title = ids.map((id) => document.getElementById(id)).find(Boolean) || overlay.querySelector("h1, h2, h3, [role=heading]");
    if (!title || !shown(title)) problems.push("the overlay has no visible title");
    else if (!inside(rectOf(title))) problems.push("the overlay's title is off-screen");
    for (const control of overlay.querySelectorAll("button, a[href], [role=button]")) {
      if (shown(control) && !inside(rectOf(control))) problems.push('the button "' + (control.getAttribute("aria-label") || control.textContent || "").trim().slice(0, 30) + '" is off-screen');
    }
    if (drawer && (Math.abs(box.bottom - vh) > 2 || box.width < vw - 2)) problems.push("the overlay is not a bottom drawer on a phone");
  }
  return { count, problems };
})`;

const BODY_FACTS = String.raw`(() => {
  const el = document.querySelector("main p, main li, p, li, h1, h2, label, span") || document.body;
  const kit = /^(Mui|ant-|chakra-|mantine-|bp\d-)/;
  const kits = new Set();
  for (const node of document.querySelectorAll("[class]")) for (const token of (node.getAttribute("class") || "").split(/\s+/)) if (kit.test(token)) kits.add(token);
  return {
    textLength: (document.body.innerText || "").trim().length,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    fontFamily: getComputedStyle(el).fontFamily,
    kitClasses: [...kits].slice(0, 5),
  };
})()`;

// ---------- screenshots ----------

/** Whether a PNG is one flat colour. Decoded in a page, so no image library is needed. */
export async function isFlatImage(browser: Browser, png: Buffer): Promise<boolean> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    return await page.evaluate(
      `(async () => {
        const blob = await (await fetch("data:image/png;base64,${png.toString("base64")}")).blob();
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width; canvas.height = bitmap.height;
        const g = canvas.getContext("2d");
        g.drawImage(bitmap, 0, 0);
        const d = g.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 4; i < d.length; i += 4) {
          if (Math.abs(d[i] - d[0]) > 6 || Math.abs(d[i + 1] - d[1]) > 6 || Math.abs(d[i + 2] - d[2]) > 6) return false;
        }
        return true;
      })()`,
    );
  } finally {
    await context.close();
  }
}

// ---------- the check ----------

interface Watched {
  page: Page;
  context: BrowserContext;
  console: SunsetConsole;
}

async function openWatched(ctx: CheckContext, colorScheme?: "dark"): Promise<Watched> {
  const context = await ctx.browser.newContext({
    viewport: { width: ctx.width, height: VIEWPORT_HEIGHT },
    ...(colorScheme === undefined ? {} : { colorScheme }),
  });
  const page = await context.newPage();
  const watched = attachSunsetConsole(page); // before the page loads: load-time warnings count
  await page.goto(ctx.url, { waitUntil: "load" });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
  return { page, context, console: watched };
}

interface BodyFacts {
  textLength: number;
  scrollWidth: number;
  innerWidth: number;
  fontFamily: string;
  kitClasses: string[];
}

interface Control {
  index: number;
  label: string;
  href: string | null;
}

const listControls = (page: Page, selector: string, internalOnly: boolean): Promise<Control[]> =>
  page.evaluate<Control[]>(`${LIST_CONTROLS}(${JSON.stringify(selector)}, ${String(internalOnly)})`);

export function createSunsetScreens(options: SunsetScreensOptions = {}): Check {
  let once: Promise<ScreenResult[]> | undefined; // S-3 and S-8 do not depend on the page or width

  /** S-3's package diff and S-8: run on the first call only. */
  const repoLevel = (): Promise<ScreenResult[]> => {
    once ??= (async () => {
      const results: ScreenResult[] = [];
      if (options.repoDir !== undefined && options.startCommit !== undefined) {
        const problems = await addedDependencyProblems(
          options.repoDir,
          options.startCommit,
          options.allowedDependencies ?? [],
        );
        results.push({
          id: "S-3",
          ok: problems.length === 0,
          detail:
            problems.length === 0
              ? "No dependency added outside the cards, and no other UI kit."
              : problems
                  .map((p) =>
                    p.reason === "foreign-kit"
                      ? `${p.name} is another UI kit or icon set`
                      : `${p.name} was added but no card lists it`,
                  )
                  .join("; "),
        });
      }
      if (options.screensDir !== undefined) {
        const signin = checkSigninScreenshots(options.screensDir, options.signinWidths);
        results.push({
          id: "S-8",
          ok: signin.ok,
          detail: signin.ok
            ? "Sign-in screenshots exist at both widths."
            : `Missing sign-in screenshot(s): ${signin.missing.join(", ")}`,
        });
      }
      return results;
    })();
    return once;
  };
  let repoReported = false;

  return {
    name: "sunset-screens",
    async run(_page, ctx) {
      const results: ScreenResult[] = [];
      const detailed: CheckFinding[] = [];
      const hits: ConsoleHit[] = [];
      const phone = ctx.width <= PHONE_MAX_WIDTH;
      const slug = `sunset-${pageSlug(ctx.pagePath)}-${String(ctx.width)}`;
      mkdirSync(ctx.shotsDir, { recursive: true });
      const fail = (
        id: ScreenId,
        detail: string,
        extra: { selector?: string; screenshot?: string } = {},
      ): void => {
        results.push({
          id,
          ok: false,
          detail,
          ...(extra.screenshot === undefined ? {} : { screenshot: extra.screenshot }),
        });
        detailed.push({
          rule: id,
          selector: `${String(ctx.width)}px${extra.selector === undefined ? "" : ` ${extra.selector}`}`,
          width: ctx.width,
          message: detail,
          ...(extra.screenshot === undefined ? {} : { evidence: { screenshot: extra.screenshot } }),
        });
      };
      const pass = (id: ScreenId, detail: string): void => {
        if (!results.some((r) => r.id === id && !r.ok)) results.push({ id, ok: true, detail });
      };

      // Repo-level checks (S-3 diff, S-8), once per run.
      const repo = await repoLevel();
      if (!repoReported) {
        repoReported = true;
        for (const r of repo) {
          if (r.ok) results.push(r);
          else fail(r.id, r.detail);
        }
      }

      let main: Watched;
      try {
        main = await openWatched(ctx);
      } catch (error) {
        fail(
          "S-1",
          `The page did not load: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
        );
        return {
          ok: false,
          findings: detailed,
          data: { page: ctx.pagePath, width: ctx.width, results } satisfies ScreensData,
        };
      }
      const watchers = [main];
      try {
        const facts = await main.page.evaluate<BodyFacts>(BODY_FACTS);

        // S-1, before any overlay opens.
        const shot = path.join(ctx.shotsDir, `${slug}-S-1.png`);
        const png = await main.page.screenshot({ path: shot });
        if (facts.textLength === 0) fail("S-1", "The page has no visible text.", { screenshot: shot });
        else if (await isFlatImage(ctx.browser, png))
          fail("S-1", "The page is one flat colour.", { screenshot: shot });

        // S-3, the DOM half.
        if (facts.kitClasses.length > 0)
          fail("S-3", `The page has class names of another UI kit: ${facts.kitClasses.join(", ")}`);
        else pass("S-3", "No class names of another UI kit.");

        // S-4, the page itself.
        if (phone) {
          if (facts.scrollWidth > facts.innerWidth) {
            fail(
              "S-4",
              `The page scrolls sideways at ${String(ctx.width)} px (scrollWidth ${String(facts.scrollWidth)} > ${String(facts.innerWidth)}).`,
              { screenshot: shot },
            );
          }
        }

        // S-5: base.css in effect.
        const tokenFont =
          options.repoDir === undefined
            ? undefined
            : fontFromTokens(
                path.join(options.repoDir, "node_modules", "@coditas-ai", "sunset-ui", "tokens.json"),
              );
        if (tokenFont === undefined) pass("S-5", "No tokens.json to compare with: skipped.");
        else if (firstFamily(facts.fontFamily) !== tokenFont.toLowerCase()) {
          fail(
            "S-5",
            `Body text uses "${facts.fontFamily}", not the Sunset font "${tokenFont}". Is base.css imported?`,
          );
        } else pass("S-5", `Body text uses ${tokenFont}.`);

        // S-1 and S-4 after each overlay trigger.
        const triggers = (await listControls(main.page, BUTTONS, false)).slice(0, options.maxTriggers ?? 12);
        for (const trigger of triggers) {
          const fresh = await openWatched(ctx);
          watchers.push(fresh);
          try {
            try {
              await fresh.page.locator(BUTTONS).nth(trigger.index).click({ timeout: 3_000 });
            } catch {
              continue; // not clickable: the crawler reports that
            }
            await fresh.page.waitForTimeout(400);
            const after = await fresh.page.evaluate<BodyFacts>(BODY_FACTS);
            const afterShot = path.join(ctx.shotsDir, `${slug}-S-1-after-${String(trigger.index)}.png`);
            const afterPng = await fresh.page.screenshot({ path: afterShot });
            const selector = `after "${trigger.label}"`;
            if (after.textLength === 0)
              fail(
                "S-1",
                `The page went blank after clicking "${trigger.label}". A missing SunsetProvider does this.`,
                { selector, screenshot: afterShot },
              );
            else if (await isFlatImage(ctx.browser, afterPng))
              fail("S-1", `The page is one flat colour after clicking "${trigger.label}".`, {
                selector,
                screenshot: afterShot,
              });
            if (phone) {
              const overlays = await fresh.page.evaluate<{ count: number; problems: string[] }>(
                `${OVERLAYS}(${String(options.drawerOnPhone === true)})`,
              );
              for (const problem of overlays.problems)
                fail("S-4", `After clicking "${trigger.label}": ${problem}.`, {
                  selector: `${selector} ${problem}`,
                  screenshot: afterShot,
                });
              if (after.scrollWidth > after.innerWidth)
                fail("S-4", `The page scrolls sideways after clicking "${trigger.label}".`, {
                  selector,
                  screenshot: afterShot,
                });
            }
          } finally {
            await fresh.context.close().catch(() => undefined);
          }
        }

        // S-6: links must not reload the page.
        const links = await listControls(main.page, LINKS, true);
        for (const link of links.slice(0, options.maxTriggers ?? 12)) {
          const fresh = await openWatched(ctx);
          watchers.push(fresh);
          try {
            const marker = `m-${Math.random().toString(36).slice(2)}`;
            await fresh.page.evaluate(`window.__factoryMarker = ${JSON.stringify(marker)}`);
            try {
              await fresh.page.locator(LINKS).nth(link.index).click({ timeout: 3_000 });
            } catch {
              continue;
            }
            await fresh.page.waitForTimeout(500);
            const kept = await fresh.page.evaluate("window.__factoryMarker").catch(() => undefined);
            if (kept !== marker)
              fail(
                "S-6",
                `Clicking the link "${link.label}" (${link.href ?? ""}) reloaded the page. Pass the router's navigate to SunsetProvider.`,
                { selector: `link "${link.label}"` },
              );
          } finally {
            await fresh.context.close().catch(() => undefined);
          }
        }
        pass("S-6", `${String(links.length)} internal link(s) navigate without a reload.`);

        // S-7: axe, in light mode and, when the app follows the system or dark, in dark mode.
        const runAxe = async (page: Page, mode: string): Promise<void> => {
          const wcag = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
          const headings = await new AxeBuilder({ page }).withRules(["heading-order"]).analyze();
          for (const violation of [...wcag.violations, ...headings.violations]) {
            for (const node of violation.nodes) {
              const target = node.target.map(String).join(" ");
              fail("S-7", `${mode}${violation.help} (${violation.impact ?? "unknown"}): ${target}`, {
                selector: `${mode}${violation.id} ${target}`,
              });
            }
          }
        };
        await runAxe(main.page, "");
        if (options.repoDir !== undefined && usesSystemOrDarkTheme(options.repoDir)) {
          const dark = await openWatched(ctx, "dark");
          watchers.push(dark);
          try {
            await runAxe(dark.page, "dark: ");
          } finally {
            await dark.context.close().catch(() => undefined);
          }
        }
        pass("S-7", "axe found no violations.");
      } finally {
        for (const watcher of watchers) hits.push(...watcher.console.messages());
        await Promise.all(watchers.map((w) => w.context.close().catch(() => undefined)));
      }

      // S-2: everything the console said during all those loads and clicks.
      const seen = new Set<string>();
      for (const hit of hits) {
        if (seen.has(hit.text)) continue;
        seen.add(hit.text);
        fail(
          "S-2",
          hit.kind === "sunset-ui"
            ? `Sunset reported (${hit.type}): ${hit.text}`
            : `Uncaught error: ${hit.text}`,
          { selector: hit.text.slice(0, 80) },
        );
      }
      pass("S-2", "No [sunset-ui] message and no uncaught error.");
      for (const id of ["S-1", "S-4"] as const)
        pass(id, id === "S-4" && !phone ? "Not a phone width: skipped." : "Fine.");

      results.sort((a, b) => a.id.localeCompare(b.id));
      const data: ScreensData = { page: ctx.pagePath, width: ctx.width, results };
      return { ok: detailed.length === 0, findings: detailed, data };
    },
  };
}

/** The default check: no repo, so no S-3 diff, S-5 or dark mode, and no S-8. Wiring options go through `registerSunsetScreens`. */
export const sunsetScreens: Check = createSunsetScreens();

/** Register the screen checks with the harness (M04). Returns a function that removes them. */
export function registerSunsetScreens(options: SunsetScreensOptions = {}): () => void {
  return harness.register(createSunsetScreens(options));
}

/** What the harness baseline holds, per page and width, as the Sunset baseline's `sunsetScreens`. */
export function screenEntries(report: Report): { id: string; page: string; width: number }[] {
  const section = report.sections["sunset-screens"];
  return (section?.findings ?? []).flatMap((f) =>
    f.width === undefined ? [] : [{ id: f.rule, page: f.page, width: f.width }],
  );
}
