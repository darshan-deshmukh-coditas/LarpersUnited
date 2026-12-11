/**
 * Loading, empty and error states on every data view (M09.09, spec §7e and §7d open items): "a data
 * view shows a Sunset component and words in each state". This is the cut-7 check; the UI reviewer
 * still looks at these states.
 *
 * The spec names MSW. MSW only intercepts inside the app's own test runner, which would need React,
 * jsdom and Testing Library in the factory just to test this. The same idea runs here through
 * Playwright route mocks: the page's data request is held (loading), answered with an empty list
 * (empty) and answered with a 500 (error), and each state must show a Sunset component and text of
 * its own, words the other states do not have.
 */
import type { Browser } from "playwright";
import type { ProbeResult } from "./bola.js";

export type ViewState = "loading" | "empty" | "error";
export const VIEW_STATES: readonly ViewState[] = ["loading", "empty", "error"];

/** Sunset components carry `data-slot`; the provider's own portal nodes do not count. */
export const SUNSET_SELECTOR = '[data-slot]:not([data-slot^="sunset-portal"])';

export interface StatesTarget {
  baseUrl: string;
  /** The page: `/items`. */
  pagePath: string;
  /** The data request the page makes: a glob or regex, as Playwright's `page.route` takes it. */
  api: string | RegExp;
  /** What "no data" looks like for this API. Default `[]`. */
  emptyBody?: unknown;
  /** Viewport width. Default 375, the harder one. */
  width?: number;
  sunsetSelector?: string;
}

export interface StateSeen {
  /** Visible text lines. */
  lines: string[];
  /** Sunset components on the page. */
  sunset: number;
}

export interface StatesResult extends ProbeResult {
  seen: Record<ViewState, StateSeen>;
}

async function look(browser: Browser, target: StatesTarget, state: ViewState): Promise<StateSeen> {
  const context = await browser.newContext({ viewport: { width: target.width ?? 375, height: 800 } });
  try {
    const page = await context.newPage();
    await page.route(target.api, async (route) => {
      if (state === "loading") return; // held: the request never answers
      if (state === "error") {
        await route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' });
      } else {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(target.emptyBody ?? []),
        });
      }
    });
    await page.goto(new URL(target.pagePath, target.baseUrl).toString(), { waitUntil: "domcontentloaded" });
    if (state === "loading") await page.waitForTimeout(500);
    else await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(150);
    return await page.evaluate((selector) => {
      const lines = document.body.innerText
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "");
      return { lines, sunset: document.querySelectorAll(selector).length };
    }, target.sunsetSelector ?? SUNSET_SELECTOR);
  } finally {
    await context.close();
  }
}

export async function probeStates(browser: Browser, target: StatesTarget): Promise<StatesResult> {
  const seen = {} as Record<ViewState, StateSeen>;
  for (const state of VIEW_STATES) seen[state] = await look(browser, target, state);

  // Text every state shares is the page's chrome (title, navigation): it does not count as a state.
  const [first, ...rest] = VIEW_STATES.map((state) => new Set(seen[state].lines));
  const chrome = new Set([...(first ?? [])].filter((line) => rest.every((other) => other.has(line))));

  const problems: string[] = [];
  for (const state of VIEW_STATES) {
    const { lines, sunset } = seen[state];
    if (lines.length === 0) problems.push(`${state}: no visible text`);
    else if (lines.every((line) => chrome.has(line))) problems.push(`${state}: shows no text of its own`);
    if (sunset === 0) problems.push(`${state}: no Sunset component on the page`);
  }
  return {
    ok: problems.length === 0,
    message:
      problems.length === 0
        ? `${target.pagePath}: loading, empty and error each show a Sunset component and text of their own.`
        : `${target.pagePath}: ${problems.join("; ")}. Every data view needs loading, empty and error states built from Sunset components.`,
    seen,
  };
}
