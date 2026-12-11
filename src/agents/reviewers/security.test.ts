import { describe, expect, it } from "vitest";
import { loadRules } from "../../rules/load.js";
import { seededCard, seededDiff, seededText } from "../../../test/support/review-fixture.js";
import { scannerLogs, securityPrompt, securityRules } from "./security.js";

const textOf = (content: unknown): string => {
  if (typeof content !== "string") throw new Error("expected a text message");
  return content;
};
const userText = (prompt: ReturnType<typeof securityPrompt>): string => textOf(prompt.messages[1]?.content);

const RULES = loadRules();

describe("M11.T08 security reviewer inputs", () => {
  it("holds the gitleaks and semgrep output from the gate logs", () => {
    const scanners = scannerLogs([
      { gate: "scope", log: "scope: ok" },
      { gate: "gitleaks", log: seededText("gitleaks.log") },
      { gate: "codisoc", log: "codisoc: src/repos/users.ts:3 codisoc/raw-sql" },
    ]);
    const text = userText(securityPrompt({ card: seededCard(), diff: seededDiff(), scanners, rules: RULES }));
    expect(text).toContain("src/routes/users.ts:5 generic-api-key");
    expect(text).toContain("codisoc/raw-sql");
    expect(text).not.toContain("scope: ok");
  });

  it("says a scanner did not run rather than leaving it out", () => {
    const text = userText(securityPrompt({ card: seededCard(), diff: seededDiff(), rules: RULES }));
    expect(text).toMatch(/### gitleaks\n\(not run\)/);
  });

  it("gets every security card, AUTH-POTATO included, and no other rules", () => {
    const ids = securityRules({ rules: RULES }).map((rule) => rule.id);
    for (const id of ["NO-SECRETS-01", "CS-BOLA-01", "AUTH-03", "AUTH-05", "AUTH-08"])
      expect(ids).toContain(id);
    expect(ids.some((id) => /^(?:UI|BE-ROUTE|FE-FORM)-/.test(id))).toBe(false);
  });

  it("checks secrets, BOLA on :id routes and injection", () => {
    const system = textOf(
      securityPrompt({ card: seededCard(), diff: seededDiff(), rules: RULES }).messages[0]?.content,
    );
    for (const word of ["Secrets", "BOLA", ":id", "Injection", "OWASP", "AUTH-03", "AUTH-05", "AUTH-08"])
      expect(system).toContain(word);
  });
});

describe("M11.T18 security reviewer with potato off", () => {
  it("sends no AUTH card", () => {
    const ids = securityRules({ rules: RULES, potato: "off" }).map((rule) => rule.id);
    expect(ids.some((id) => id.startsWith("AUTH-"))).toBe(false);
    expect(ids).toContain("NO-SECRETS-01");
    const text = userText(
      securityPrompt({ card: seededCard(), diff: seededDiff(), rules: RULES, potato: "off" }),
    );
    expect(text).not.toMatch(/AUTH-\d/);
  });
});
