// M01.T01–T04: envelope and card schemas.
import { describe, expect, it } from "vitest";
import {
  CardSchema,
  EnvelopeError,
  parseEnvelope,
  RunStateSchema,
  type Card,
  type Envelope,
} from "./schemas.js";

function validEnvelope(): Record<string, unknown> {
  return {
    agent: "backend-coder",
    model: "zen/qwen3-coder",
    station: "build",
    cardId: "C01",
    status: "done",
    why: "Added the items route because criterion AC-1 needs a list endpoint.",
    evidence: {
      files: ["server/app.ts"],
      testOutput: "1 passed",
      citations: [{ file: "server/app.ts", line: 12 }],
    },
    payload: { diffStat: "+12 -0" },
  };
}

function validCard(): Record<string, unknown> {
  return {
    id: "C01",
    title: "List items endpoint",
    kind: "build",
    criteria: ["AC-1"],
    layers: ["route"],
    allowedFiles: ["server/app.ts"],
    targetSymbols: ["createApp"],
    ruleIds: ["BE-ROUTE-01"],
    testCommand: "npm test",
    dependsOn: [],
    priority: 1,
    contextTier: "S",
  };
}

function issuePaths(fn: () => unknown): string[] {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(EnvelopeError);
    return (error as EnvelopeError).issues.map((issue) => issue.path.join("."));
  }
  throw new Error("expected parseEnvelope to throw");
}

describe("M01.T01 parseEnvelope accepts a valid envelope", () => {
  it("returns the typed value", () => {
    const env: Envelope = parseEnvelope(validEnvelope());
    expect(env.agent).toBe("backend-coder");
    expect(env.station).toBe("build");
    expect(env.evidence.citations?.[0]?.line).toBe(12);
  });

  it("accepts a JSON string too", () => {
    expect(parseEnvelope(JSON.stringify(validEnvelope())).model).toBe("zen/qwen3-coder");
  });
});

describe("M01.T02 parseEnvelope rejects missing why, agent or model", () => {
  for (const field of ["why", "agent", "model"] as const) {
    it(`rejects a missing ${field} and names the path`, () => {
      const raw = Object.fromEntries(Object.entries(validEnvelope()).filter(([key]) => key !== field));
      expect(issuePaths(() => parseEnvelope(raw))).toContain(field);
    });
  }

  it("puts the missing path in the error message", () => {
    const raw = validEnvelope();
    delete raw.why;
    expect(() => parseEnvelope(raw)).toThrow(/why/);
  });

  it("rejects malformed JSON as an EnvelopeError", () => {
    expect(() => parseEnvelope("{not json")).toThrow(EnvelopeError);
  });
});

describe("M01.T03 why must be 1–300 characters", () => {
  it("rejects an empty why", () => {
    expect(issuePaths(() => parseEnvelope({ ...validEnvelope(), why: "" }))).toContain("why");
  });

  it("rejects a why longer than 300 characters", () => {
    expect(issuePaths(() => parseEnvelope({ ...validEnvelope(), why: "x".repeat(301) }))).toContain("why");
  });

  it("accepts exactly 300 characters", () => {
    expect(parseEnvelope({ ...validEnvelope(), why: "x".repeat(300) }).why).toHaveLength(300);
  });
});

describe("M01.T04 Card validation", () => {
  it("accepts a valid card", () => {
    const card: Card = CardSchema.parse(validCard());
    expect(card.contextTier).toBe("S");
  });

  it("rejects an empty allowedFiles list", () => {
    expect(CardSchema.safeParse({ ...validCard(), allowedFiles: [] }).success).toBe(false);
  });

  it("rejects an empty criteria list", () => {
    expect(CardSchema.safeParse({ ...validCard(), criteria: [] }).success).toBe(false);
  });

  it("rejects a contextTier outside S/M/L", () => {
    expect(CardSchema.safeParse({ ...validCard(), contextTier: "XL" }).success).toBe(false);
  });
});

describe("RunState", () => {
  it("accepts a fresh state with station 'done'", () => {
    const now = new Date().toISOString();
    const state = RunStateSchema.parse({
      runId: "r1",
      target: "/tmp/x",
      startedAt: now,
      station: "done",
      completed: [],
      cards: {},
      gates: {},
      questions: [],
      clock: { startedAt: now },
    });
    expect(state.station).toBe("done");
  });
});
