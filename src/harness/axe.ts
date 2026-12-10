/** Accessibility check with axe, WCAG 2.2 AA, zero violations (M04.07, spec §0 "Accessible"). */
import { AxeBuilder } from "@axe-core/playwright";
import type { Check, CheckFinding } from "./registry.js";

export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];

export const axeCheck: Check = {
  name: "axe",
  async run(page, ctx) {
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    const findings: CheckFinding[] = [];
    for (const violation of results.violations) {
      for (const node of violation.nodes) {
        findings.push({
          rule: violation.id,
          selector: node.target.map(String).join(" "),
          width: ctx.width,
          message:
            `${violation.help} (${violation.impact ?? "unknown"}): ${node.failureSummary?.split("\n").slice(1).join(" ").trim() ?? ""}`.trim(),
        });
      }
    }
    return { ok: findings.length === 0, findings, data: { violations: results.violations.length } };
  },
};
