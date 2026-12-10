/**
 * Screenshots at each width and a horizontal-scroll check (M04.04, spec §0 "Looks right on
 * desktop and on a phone").
 */
import path from "node:path";
import { mkdirSync } from "node:fs";
import { pageSlug } from "./context.js";
import type { Check, CheckFinding } from "./registry.js";

export interface ScreenshotRecord {
  page: string;
  width: number;
  path: string;
  horizontalScroll: boolean;
}

export const screenshotsCheck: Check = {
  name: "screenshots",
  async run(page, ctx) {
    mkdirSync(ctx.shotsDir, { recursive: true });
    const file = path.join(ctx.shotsDir, `${pageSlug(ctx.pagePath)}-${String(ctx.width)}.png`);
    await page.screenshot({ path: file, fullPage: true });
    const horizontalScroll = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    const record: ScreenshotRecord = { page: ctx.pagePath, width: ctx.width, path: file, horizontalScroll };
    const findings: CheckFinding[] = horizontalScroll
      ? [
          {
            rule: "horizontal-scroll",
            width: ctx.width,
            message: `The page scrolls sideways at ${String(ctx.width)} px wide.`,
            evidence: { screenshot: file },
          },
        ]
      : [];
    return { ok: findings.length === 0, findings, data: record };
  },
};
