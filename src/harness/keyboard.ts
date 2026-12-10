/**
 * The keyboard check (M04.06, spec §7b "Works with a keyboard").
 *
 * Tabs through the page and checks that every interactive element is reached and shows a visible
 * focus, then presses Enter on the primary action and expects the effect of a click.
 */
import type { Page } from "playwright";
import { INTERACTIVE, installHelpers } from "./dom.js";
import { observeEffect, type Effect } from "./effects.js";
import type { Check, CheckFinding } from "./registry.js";

export interface KeyboardData {
  page: string;
  width: number;
  interactive: number;
  reached: number;
  /** The primary action and what Enter did to it; absent when the page has no button. */
  primary?: { selector: string; enter: Effect | "none" };
}

interface Interactive {
  selector: string;
  label: string;
  /** The ring signature before focus: outline and box-shadow. */
  signature: string;
}

interface HarnessWindow {
  __harness: {
    selectorOf(el: Element): string;
    isVisible(el: Element): boolean;
    label(el: Element): string;
  };
}

async function listInteractive(page: Page): Promise<Interactive[]> {
  await installHelpers(page);
  return page.evaluate((selector) => {
    const h = (window as unknown as HarnessWindow).__harness;
    const seen = new Set<string>();
    const out: Interactive[] = [];
    for (const el of document.querySelectorAll(selector)) {
      if (!h.isVisible(el) || el.matches(":disabled")) continue;
      // A bare [tabindex] on a container (tabindex=-1 for scripted focus) is not a control.
      const natural = el.matches(
        "button, a[href], input, select, textarea, summary, [role='button'], [role='link']",
      );
      if (!natural) continue;
      const id = h.selectorOf(el);
      if (seen.has(id)) continue;
      seen.add(id);
      const style = getComputedStyle(el);
      out.push({
        selector: id,
        label: h.label(el),
        signature: [style.outlineStyle, style.outlineWidth, style.outlineColor, style.boxShadow].join("|"),
      });
    }
    return out;
  }, INTERACTIVE);
}

/** What has focus now: its selector and whether it shows a ring. */
async function focused(
  page: Page,
): Promise<{ selector: string; ring: string; hasRing: boolean } | undefined> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return undefined;
    const style = getComputedStyle(el);
    const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
    const shadow = style.boxShadow !== "none";
    return {
      selector: (window as unknown as HarnessWindow).__harness.selectorOf(el),
      ring: [style.outlineStyle, style.outlineWidth, style.outlineColor, style.boxShadow].join("|"),
      hasRing: outline || shadow,
    };
  });
}

/** The primary action: `[data-primary]`, else a submit button, else the first visible button. */
async function primarySelector(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).__harness;
    const candidates = [
      ...document.querySelectorAll("[data-primary]"),
      ...document.querySelectorAll("button[type='submit'], input[type='submit']"),
      ...document.querySelectorAll("button"),
    ].filter((el) => h.isVisible(el) && !el.matches(":disabled") && !el.closest("[data-harness-skip]"));
    const first = candidates[0];
    return first === undefined ? undefined : h.selectorOf(first);
  });
}

export const keyboardCheck: Check = {
  name: "keyboard",
  async run(page, ctx) {
    const controls = await listInteractive(page);
    const bySelector = new Map(controls.map((c) => [c.selector, c]));
    const reached = new Set<string>();
    const noRing = new Set<string>();
    const findings: CheckFinding[] = [];

    // Tab around once. Past the last control focus leaves the page (body) and wraps to the first.
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    let first: string | undefined;
    for (let step = 0; step < controls.length + 3; step++) {
      await page.keyboard.press("Tab");
      const now = await focused(page);
      if (now === undefined) continue;
      if (first === undefined) first = now.selector;
      else if (now.selector === first) break;
      reached.add(now.selector);
      const control = bySelector.get(now.selector);
      if (control !== undefined && (!now.hasRing || now.ring === control.signature)) noRing.add(now.selector);
    }

    for (const control of controls) {
      if (!reached.has(control.selector)) {
        findings.push({
          rule: "not-reachable",
          selector: control.selector,
          width: ctx.width,
          message: `"${control.label}" cannot be reached with the Tab key.`,
        });
      } else if (noRing.has(control.selector)) {
        findings.push({
          rule: "no-visible-focus",
          selector: control.selector,
          width: ctx.width,
          message: `"${control.label}" shows no visible focus (outline or box-shadow) when focused.`,
        });
      }
    }

    const data: KeyboardData = {
      page: ctx.pagePath,
      width: ctx.width,
      interactive: controls.length,
      reached: controls.filter((c) => reached.has(c.selector)).length,
    };

    const primary = await primarySelector(page);
    if (primary !== undefined) {
      const enter = await pressEnter(ctx, primary);
      data.primary = { selector: primary, enter: enter ?? "none" };
      if (enter === undefined) {
        const click = await clickEffect(ctx, primary);
        if (click !== undefined) {
          findings.push({
            rule: "enter-no-effect",
            selector: primary,
            width: ctx.width,
            message: `Pressing Enter on the primary action does nothing, but clicking it gives a ${click}.`,
          });
        }
      }
    }
    return { ok: findings.length === 0, findings, data };
  },
};

async function pressEnter(ctx: Parameters<Check["run"]>[1], selector: string): Promise<Effect | undefined> {
  const fresh = await ctx.open();
  try {
    await fresh.page.focus(selector);
    return await observeEffect(fresh.page, () => fresh.page.keyboard.press("Enter"));
  } finally {
    await fresh.close().catch(() => undefined);
  }
}

async function clickEffect(ctx: Parameters<Check["run"]>[1], selector: string): Promise<Effect | undefined> {
  const fresh = await ctx.open();
  try {
    return await observeEffect(fresh.page, () => fresh.page.click(selector, { timeout: 3_000 }));
  } finally {
    await fresh.close().catch(() => undefined);
  }
}
