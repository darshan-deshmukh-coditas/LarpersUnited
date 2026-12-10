/**
 * The check registry (M04.03). A check is a name and a function that looks at one page at one
 * width. Its name becomes its own section in the report. M05 registers the login tests and M06
 * registers S-1 to S-8 through `harness.register`.
 */
import type { Browser, Page } from "playwright";
import type { PageSession } from "./browser.js";

/** What a check reports. The harness adds the key, section, page and status. */
export interface CheckFinding {
  rule: string;
  message: string;
  selector?: string | undefined;
  width?: number | undefined;
  evidence?: { screenshot?: string | undefined; log?: string | undefined } | undefined;
}

export interface CheckResult {
  ok: boolean;
  findings: CheckFinding[];
  /** What the check measured; the harness keeps it in the section's `data`, one entry per page and width. */
  data?: unknown;
}

export interface CheckContext {
  baseUrl: string;
  apiUrl?: string | undefined;
  /** The page's path, as given to `runHarness` (`/items`). */
  pagePath: string;
  /** The absolute URL of the page. */
  url: string;
  width: number;
  /** Where screenshots go: `<run>/harness/shots/`. */
  shotsDir: string;
  browser: Browser;
  /** The session `page` belongs to, with its collected console, page and response issues. */
  session: PageSession;
  /** Open another page in a fresh browser context at this width (the crawler does this per click). */
  open(): Promise<PageSession>;
}

export interface Check {
  name: string;
  run(page: Page, ctx: CheckContext): Promise<CheckResult>;
}

/** Sections the harness fills itself, in the order they run. `perf` and `journeys` are not per page. */
export const BUILT_IN_CHECKS = ["console", "screenshots", "crawler", "keyboard", "axe"] as const;
const RESERVED = new Set<string>([...BUILT_IN_CHECKS, "perf", "journeys"]);

const registered = new Map<string, Check>();

/** Add a check. Returns a function that removes it again. */
function register(check: Check): () => void {
  if (!/^[a-z][a-z0-9_-]*$/i.test(check.name)) {
    throw new Error(
      `Bad check name "${check.name}": use letters, digits, - and _ (it becomes a report section).`,
    );
  }
  if (RESERVED.has(check.name)) throw new Error(`"${check.name}" is a built-in section name.`);
  if (registered.has(check.name)) throw new Error(`A check named "${check.name}" is already registered.`);
  registered.set(check.name, check);
  return () => {
    if (registered.get(check.name) === check) registered.delete(check.name);
  };
}

export const harness = { register };

export function registeredChecks(): Check[] {
  return [...registered.values()];
}

/** Remove every registered check (tests). */
export function resetRegistry(): void {
  registered.clear();
}
