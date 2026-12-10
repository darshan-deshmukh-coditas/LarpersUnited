/**
 * The generic console check (M04, "Fallback when a service is off"): any console error, uncaught
 * page error or 5xx response while the page loads is a finding. It does not look for
 * `[sunset-ui]`; M06's `sunset-console` adds that match on top.
 */
import type { Check, CheckFinding } from "./registry.js";

export const consoleCheck: Check = {
  name: "console",
  async run(page, ctx) {
    // Give scripts that run after load a moment to fail.
    await page.waitForTimeout(250);
    const findings: CheckFinding[] = ctx.session.issues.map((issue) => ({
      rule: issue.rule,
      width: ctx.width,
      message: issue.message,
    }));
    return { ok: findings.length === 0, findings };
  },
};
