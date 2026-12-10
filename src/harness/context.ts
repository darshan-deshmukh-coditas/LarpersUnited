/** Build the `CheckContext` for one page at one width, and run a check in it (M04.04+). */
import type { Browser } from "playwright";
import { openPage, newSession, type PageSession } from "./browser.js";
import type { Check, CheckContext, CheckResult } from "./registry.js";

export interface ContextOptions {
  baseUrl: string;
  apiUrl?: string | undefined;
  pagePath: string;
  width: number;
  shotsDir: string;
}

/** The absolute URL of a page path under a base URL. */
export function pageUrl(baseUrl: string, pagePath: string): string {
  return new URL(pagePath, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`).toString();
}

/** A file-name-safe name for a page path: `/dead-button.html` becomes `dead-button`. */
export function pageSlug(pagePath: string): string {
  const bare = (pagePath.split(/[?#]/)[0] ?? "").replace(/\.html?$/i, "");
  const slug = bare
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "index" : slug;
}

/** Open the page in a fresh context at `options.width`, run the check, and close the context. */
export async function runCheckOnPage(
  browser: Browser,
  check: Check,
  options: ContextOptions,
): Promise<CheckResult> {
  const url = pageUrl(options.baseUrl, options.pagePath);
  const session = await openPage(browser, { url, width: options.width });
  const extra: PageSession[] = [];
  try {
    const ctx: CheckContext = {
      baseUrl: options.baseUrl,
      apiUrl: options.apiUrl,
      pagePath: options.pagePath,
      url,
      width: options.width,
      shotsDir: options.shotsDir,
      browser,
      session,
      open: async () => {
        const next = await openPage(browser, { url, width: options.width });
        extra.push(next);
        return next;
      },
    };
    return await check.run(session.page, ctx);
  } finally {
    await Promise.allSettled([...extra.map((s) => s.close()), session.close()]);
  }
}

export { newSession };
