import { describe, expect, it } from "vitest";
import { FindingSchema, VerdictSchema, verdictOf, type Finding } from "./types.js";

const finding = (over: Partial<Finding> = {}): Finding => ({
  reviewer: "security",
  severity: "blocker",
  file: "src/a.ts",
  line: 3,
  message: "hard-coded secret",
  ...over,
});

describe("M11.T01 verdict schema", () => {
  it("accepts a valid verdict", () => {
    expect(VerdictSchema.parse({ approved: false, findings: [finding()] }).findings).toHaveLength(1);
  });

  it("rejects a finding with no message", () => {
    const rest: Record<string, unknown> = { ...finding() };
    delete rest.message;
    expect(FindingSchema.safeParse(rest).success).toBe(false);
  });

  it("rejects a severity outside blocker/major/minor", () => {
    expect(FindingSchema.safeParse({ ...finding(), severity: "critical" }).success).toBe(false);
  });

  it("verdictOf approves only when no blocker or major is left", () => {
    expect(verdictOf([finding({ severity: "minor" })]).approved).toBe(true);
    expect(verdictOf([finding({ severity: "major" })]).approved).toBe(false);
    expect(verdictOf([]).approved).toBe(true);
  });
});
