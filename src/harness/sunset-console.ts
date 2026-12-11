/**
 * S-2 (M06.06, spec §7d): no `[sunset-ui]` message and no uncaught error for a whole journey.
 *
 * Sunset's dropped-prop warnings and provider errors only appear in development, so this runs
 * against the dev server. The generic console check (M04) only looks at console errors; this
 * one also reads warnings and logs, because `[sunset-ui] <Button> doesn't accept className`
 * is a warning.
 */
import type { Page } from "playwright";
import { harness, type CheckFinding, type CheckResult } from "./registry.js";

export const SUNSET_MARKER = "[sunset-ui]";

export interface ConsoleHit {
  kind: "sunset-ui" | "page-error";
  /** The console method (`warn`, `error` ...), or `pageerror`. */
  type: string;
  text: string;
  /** The page URL when it happened. */
  url: string;
}

export interface SunsetConsole {
  messages(): ConsoleHit[];
  /** `ok` is false when any hit was recorded. Findings use rule `S-2`. */
  assertClean(): CheckResult;
}

export function attachSunsetConsole(page: Page): SunsetConsole {
  const hits: ConsoleHit[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (text.includes(SUNSET_MARKER))
      hits.push({ kind: "sunset-ui", type: message.type(), text, url: page.url() });
  });
  page.on("pageerror", (error) => {
    hits.push({ kind: "page-error", type: "pageerror", text: error.message, url: page.url() });
  });
  return {
    messages: () => [...hits],
    assertClean() {
      const findings: CheckFinding[] = hits.map((hit) => ({
        rule: "S-2",
        message:
          hit.kind === "sunset-ui"
            ? `Sunset reported (${hit.type}): ${hit.text}`
            : `Uncaught error on ${hit.url}: ${hit.text}`,
      }));
      return { ok: findings.length === 0, findings, data: { hits: hits.length } };
    },
  };
}

/** Listen to every harness journey with `sunset-console`. Returns a function that removes it. */
export function registerSunsetConsole(): () => void {
  return harness.listen({
    name: "sunset-console",
    attach(page) {
      const sunsetConsole = attachSunsetConsole(page);
      return { findings: () => sunsetConsole.assertClean().findings };
    },
  });
}
