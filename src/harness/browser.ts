/**
 * Playwright launch and per-page setup (M04.03).
 *
 * Every page the harness opens gets listeners for console errors, uncaught page errors and 5xx
 * responses. They fill `session.issues`, which the checks turn into findings.
 */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

export type IssueRule = "console-error" | "page-error" | "http-5xx";

export interface PageIssue {
  rule: IssueRule;
  message: string;
  /** The URL of the page, or of the response for `http-5xx`. */
  url?: string;
}

export interface PageSession {
  page: Page;
  context: BrowserContext;
  /** Everything collected since the page was opened or `clearIssues()` was last called. */
  issues: PageIssue[];
  clearIssues(): void;
  /** Mouse clicks seen so far (only when opened with `trackMouse`). Keyboard activation is not counted. */
  mouseClicks(): number;
  close(): Promise<void>;
}

export interface OpenPageOptions {
  url: string;
  width: number;
  height?: number;
  /** Count real mouse clicks, to prove a journey used only the keyboard. */
  trackMouse?: boolean;
}

export async function launchBrowser(): Promise<Browser> {
  return chromium.launch({ headless: true });
}

/** Open a fresh browser context at `width`, attach the listeners and go to `url`. */
export async function openPage(browser: Browser, options: OpenPageOptions): Promise<PageSession> {
  const session = await newSession(browser, options);
  await session.page.goto(options.url, { waitUntil: "load" });
  // Let late requests (fetch on mount) finish, but never fail on a page that keeps polling.
  await session.page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
  return session;
}

/** Like `openPage`, but does not navigate. */
export async function newSession(
  browser: Browser,
  options: Pick<OpenPageOptions, "width" | "height" | "trackMouse">,
): Promise<PageSession> {
  const context = await browser.newContext({
    viewport: { width: options.width, height: options.height ?? 900 },
  });
  let mouse = 0;
  if (options.trackMouse === true) {
    await context.exposeFunction("__harnessMouseClick", () => {
      mouse += 1;
    });
    await context.addInitScript(() => {
      window.addEventListener(
        "click",
        (event) => {
          // Keyboard activation and `element.click()` have detail 0; a real mouse click has 1 or more.
          if (event.detail > 0) {
            const notify = (window as unknown as { __harnessMouseClick: () => void }).__harnessMouseClick;
            notify();
          }
        },
        true,
      );
    });
  }
  const page = await context.newPage();
  const issues: PageIssue[] = [];

  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    // Chrome logs every failed resource as a console error. 5xx responses are reported on their
    // own below, and a missing favicon is not a finding.
    if (text.startsWith("Failed to load resource")) return;
    issues.push({ rule: "console-error", message: text, url: page.url() });
  });
  page.on("pageerror", (error) => {
    issues.push({ rule: "page-error", message: error.message, url: page.url() });
  });
  page.on("response", (response) => {
    if (response.status() >= 500) {
      issues.push({
        rule: "http-5xx",
        message: `${String(response.status())} ${response.request().method()} ${response.url()}`,
        url: response.url(),
      });
    }
  });

  return {
    page,
    context,
    issues,
    clearIssues: () => {
      issues.length = 0;
    },
    mouseClicks: () => mouse,
    close: () => context.close(),
  };
}
