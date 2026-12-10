// A journey file for the harness tests: default export is the journey function.
import type { Page } from "playwright";

export const name = "click-boom";

export default async function journey(page: Page, ctx: { url(path: string): string }): Promise<void> {
  await page.goto(ctx.url("/console-error.html"));
  await page.click("#boom");
}
