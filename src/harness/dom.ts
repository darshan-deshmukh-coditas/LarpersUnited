/**
 * Small in-page helpers shared by the crawler and the keyboard check (M04.05, M04.06).
 *
 * They are plain source strings so that no build step can rewrite them before they reach the
 * browser. `installHelpers(page)` defines `window.__harness`.
 */
import type { Page } from "playwright";

const HELPERS = `(() => {
  const selectorOf = (el) => {
    const tag = (node) => node.tagName.toLowerCase();
    if (el.id) return tag(el) + "#" + CSS.escape(el.id);
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body && parts.length < 5) {
      if (node.id) { parts.unshift(tag(node) + "#" + CSS.escape(node.id)); break; }
      const same = node.parentElement
        ? [...node.parentElement.children].filter((c) => c.tagName === node.tagName)
        : [node];
      parts.unshift(same.length > 1 ? tag(node) + ":nth-of-type(" + (same.indexOf(node) + 1) + ")" : tag(node));
      node = node.parentElement;
    }
    return parts.join(" > ");
  };
  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  };
  const label = (el) => (el.getAttribute("aria-label") || el.textContent || el.getAttribute("value") || "").trim().replace(/\\s+/g, " ").slice(0, 60);
  window.__harness = { selectorOf, isVisible, label };
})()`;

export async function installHelpers(page: Page): Promise<void> {
  await page.evaluate(HELPERS);
}

/** Controls the crawler clicks. */
export const CLICKABLE = "button, a[href], [role='button'], [role='link']";

/** Controls the keyboard check expects Tab to reach. */
export const INTERACTIVE =
  "button, a[href], input:not([type='hidden']), select, textarea, summary, [role='button'], [role='link'], [tabindex]";
