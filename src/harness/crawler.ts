/**
 * The click-crawler (M04.05, spec §7b "Every button does something").
 *
 * Clicks every visible button and link on a page, each in a fresh browser context so that a
 * destructive button cannot change what the next click sees. A click fails on a console error, a
 * page error, a 5xx response, or a dead click: no navigation, no DOM change, no network request
 * and no dialog within 1 s.
 */
import type { Page } from "playwright";
import { CLICKABLE, installHelpers } from "./dom.js";
import { observeEffect } from "./effects.js";
import type { Check, CheckFinding } from "./registry.js";

export interface CrawlerData {
  page: string;
  width: number;
  /** Controls found, clicked and skipped. */
  controls: number;
  clicked: number;
  skipped: { selector: string; reason: "external-link" | "data-harness-skip" | "limit" | "click-failed" }[];
}

/** Controls clicked per page. A page with more is cut here so one page cannot eat the run. */
const MAX_CONTROLS = 60;

interface Control {
  index: number;
  selector: string;
  label: string;
  skip?: "external-link" | "data-harness-skip";
}

/** The helpers `installHelpers` defines on `window`. */
interface Helpers {
  selectorOf(el: Element): string;
  isVisible(el: Element): boolean;
  label(el: Element): string;
}
interface HarnessWindow {
  __harness: Helpers;
  __harnessControls: Element[];
}

async function listControls(page: Page): Promise<Control[]> {
  await installHelpers(page);
  return page.evaluate((selector) => {
    const w = window as unknown as HarnessWindow;
    const h = w.__harness;
    w.__harnessControls = [...document.querySelectorAll(selector)].filter(
      (el) => h.isVisible(el) && !el.matches(":disabled"),
    );
    return w.__harnessControls.map((el, index): Control => {
      const base = { index, selector: h.selectorOf(el), label: h.label(el) };
      if (el.closest("[data-harness-skip]")) return { ...base, skip: "data-harness-skip" };
      if (el instanceof HTMLAnchorElement) {
        const href = el.getAttribute("href") ?? "";
        if (/^(mailto:|tel:|javascript:)/i.test(href) || el.origin !== location.origin) {
          return { ...base, skip: "external-link" };
        }
      }
      return base;
    });
  }, CLICKABLE);
}

export const crawlerCheck: Check = {
  name: "crawler",
  async run(page, ctx) {
    const controls = await listControls(page);
    const data: CrawlerData = {
      page: ctx.pagePath,
      width: ctx.width,
      controls: controls.length,
      clicked: 0,
      skipped: [],
    };
    const findings: CheckFinding[] = [];

    let budget = MAX_CONTROLS;
    for (const control of controls) {
      if (control.skip !== undefined) {
        data.skipped.push({ selector: control.selector, reason: control.skip });
        continue;
      }
      if (budget-- <= 0) {
        data.skipped.push({ selector: control.selector, reason: "limit" });
        continue;
      }

      const fresh = await ctx.open();
      try {
        await listControls(fresh.page); // the same list, in the same order, in the fresh page
        fresh.clearIssues(); // load-time problems belong to the console check
        const handle = await fresh.page.evaluateHandle(
          (index) => (window as unknown as HarnessWindow).__harnessControls[index],
          control.index,
        );
        let effect: Awaited<ReturnType<typeof observeEffect>>;
        try {
          effect = await observeEffect(
            fresh.page,
            () => handle.asElement()?.click({ timeout: 3_000 }) ?? Promise.reject(new Error("no element")),
          );
        } catch {
          data.skipped.push({ selector: control.selector, reason: "click-failed" });
          continue;
        }
        data.clicked += 1;

        for (const issue of fresh.issues) {
          findings.push({
            rule: issue.rule,
            selector: control.selector,
            width: ctx.width,
            message: `Clicking "${control.label}": ${issue.message}`,
          });
        }
        if (fresh.issues.length === 0 && effect === undefined) {
          findings.push({
            rule: "dead-click",
            selector: control.selector,
            width: ctx.width,
            message: `Clicking "${control.label}" did nothing: no navigation, DOM change, request or dialog within 1 s.`,
          });
        }
      } finally {
        await fresh.close().catch(() => undefined);
      }
    }
    return { ok: findings.length === 0, findings, data };
  },
};
