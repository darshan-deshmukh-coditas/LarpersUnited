/**
 * Detect whether an action did anything (M04.05, M04.06): a navigation, a DOM change, a network
 * request, a dialog or a popup within a short window. An action with none of those is a dead click.
 */
import type { Page } from "playwright";

export type Effect = "navigation" | "dom-change" | "network-request" | "dialog" | "popup";

export const EFFECT_WINDOW_MS = 1_000;
/** How long to wait for requests started by the action to finish once an effect is seen. */
const SETTLE_MS = 5_000;

/**
 * Run `action`, then watch for up to `windowMs` and return the first effect seen, or undefined.
 * Dialogs are accepted so that they do not block the page.
 */
export async function observeEffect(
  page: Page,
  action: () => Promise<void>,
  windowMs = EFFECT_WINDOW_MS,
): Promise<Effect | undefined> {
  let seen: Effect | undefined;
  const mark = (effect: Effect) => (): void => {
    seen ??= effect;
  };
  let pending = 0;
  const onRequest = (): void => {
    pending += 1;
    seen ??= "network-request";
  };
  const onDone = (): void => {
    pending -= 1;
  };
  const onDialog = (dialog: { accept(): Promise<void> }): void => {
    seen ??= "dialog";
    void dialog.accept().catch(() => undefined);
  };
  const onPopup = mark("popup");
  const onNavigated = mark("navigation");
  const startUrl = page.url();

  await page.evaluate(`(() => {
    window.__harnessMutations = 0;
    new MutationObserver(() => { window.__harnessMutations += 1; })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  })()`);

  page.on("request", onRequest);
  page.on("requestfinished", onDone);
  page.on("requestfailed", onDone);
  page.on("dialog", onDialog);
  page.on("popup", onPopup);
  page.on("framenavigated", onNavigated);
  try {
    await action();
    const deadline = Date.now() + windowMs;
    while (seen === undefined && Date.now() < deadline) {
      if (page.url() !== startUrl) seen = "navigation";
      else {
        const mutations = await page.evaluate<number>("window.__harnessMutations ?? 0").catch(() => 1); // the page went away mid-check: it navigated
        if (mutations > 0) seen = "dom-change";
      }
      if (seen === undefined) await page.waitForTimeout(50);
    }
    // Let requests the action started finish, so that a 5xx or a console error that follows the
    // request is still seen. Bounded: a long poll must not hold the crawler.
    const settleUntil = Date.now() + SETTLE_MS;
    while (pending > 0 && Date.now() < settleUntil) await page.waitForTimeout(50);
    await page.waitForTimeout(50);
  } finally {
    page.off("request", onRequest);
    page.off("requestfinished", onDone);
    page.off("requestfailed", onDone);
    page.off("dialog", onDialog);
    page.off("popup", onPopup);
    page.off("framenavigated", onNavigated);
  }
  return seen;
}
