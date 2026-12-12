/**
 * Shared shapes that stations hand to each other (M01, spec §1 idea 5, §2, §3).
 *
 * The Zod schemas are the source of truth. Other modules import these and never redefine them.
 */
import { z } from "zod";

/** Station names use the briefing's words [S4], in pipeline order. */
export const STATION_NAMES = [
  "understand",
  "specify",
  "plan",
  "build",
  "test",
  "review",
  "deploy",
  "watch",
] as const;
export const StationNameSchema = z.enum(STATION_NAMES);
export type StationName = z.infer<typeof StationNameSchema>;

const nonEmpty = z.string().min(1);
const isoTime = z.iso.datetime({ offset: true });

/** A file:line pointer that backs a claim (reviewers must cite one, §2 station 5). */
export const CitationSchema = z.object({ file: nonEmpty, line: z.number().int().nonnegative() });
export type Citation = z.infer<typeof CitationSchema>;

/**
 * The written handoff: "who did what, and why" [S10]. Every agent output is wrapped in one.
 * `why` is one or two sentences on the decision, 1–300 characters.
 */
export const EnvelopeSchema = z.object({
  agent: nonEmpty,
  model: nonEmpty,
  station: StationNameSchema,
  cardId: nonEmpty.optional(),
  status: z.enum(["done", "failed", "blocked"]),
  why: z.string().min(1).transform((s) => (s.length > 300 ? `${s.slice(0, 297)}...` : s)),
  evidence: z.object({
    files: z.array(z.string()),
    testOutput: z.string().optional(),
    citations: z.array(CitationSchema).optional(),
  }),
  payload: z.unknown(),
});
export type Envelope = z.infer<typeof EnvelopeSchema>;

/** One task card from the planner (§2 station 3). */
export const CardSchema = z.object({
  id: nonEmpty,
  title: nonEmpty,
  kind: z.enum(["build", "fix", "setup"]),
  /** Criterion IDs from SPEC.md. */
  criteria: z.array(nonEmpty).min(1),
  layers: z.array(nonEmpty),
  allowedFiles: z.array(nonEmpty).min(1),
  targetSymbols: z.array(nonEmpty),
  nearestPattern: nonEmpty.optional(),
  sunsetComponents: z.array(nonEmpty).optional(),
  ruleIds: z.array(nonEmpty),
  testCommand: nonEmpty,
  dependsOn: z.array(nonEmpty),
  priority: z.number().int(),
  contextTier: z.enum(["S", "M", "L"]),
});
export type Card = z.infer<typeof CardSchema>;

/** A blocking question for a human (§5: only cases a, b and c). */
export const QuestionSchema = z.object({
  id: nonEmpty,
  station: StationNameSchema,
  cardId: nonEmpty.optional(),
  reason: z.enum(["spec-conflict", "ladder-exhausted", "missing-secret"]),
  text: nonEmpty,
  askedAt: isoTime,
  answer: z.string().optional(),
  answeredAt: isoTime.optional(),
  /** Cards paused until this is answered (M14 `ask`); every other card keeps going. */
  blocks: z.array(nonEmpty).optional(),
  /** The asking agent's recommended answer, applied when an unattended run waits too long (auto-answer). */
  defaultAnswer: z.string().optional(),
  /** True when `answer` is the default answer applied by the auto-answer watcher. */
  autoAnswered: z.boolean().optional(),
  /** A human answer that arrived after the auto-answer: recorded, not acted on. */
  lateAnswer: z.string().optional(),
});
export type Question = z.infer<typeof QuestionSchema>;

export const CardStateSchema = z.object({
  status: z.enum(["queued", "building", "review", "committed", "parked", "paused"]),
  attempts: z.number().int().nonnegative(),
  startCommit: z.string().optional(),
  model: z.string().optional(),
  parkedReason: z.string().optional(),
});
export type CardState = z.infer<typeof CardStateSchema>;

/**
 * A change request added while the run is going (`<run>/inbox/<id>.json`, see orchestrator/changes.ts).
 * absorbed: folded into PROBLEM.md before the spec; planning/planned: new criteria and `CR<n>-` cards;
 * rejected: not taken (freeze, loop cap, or it failed to plan), with a reason.
 */
export const ChangeRecordSchema = z.object({
  id: nonEmpty,
  at: isoTime,
  status: z.enum(["pending", "absorbed", "planning", "planned", "rejected"]),
  criteria: z.array(nonEmpty).optional(),
  cards: z.array(nonEmpty).optional(),
  reason: z.string().optional(),
  warnings: z.array(z.string()).optional(),
});
export type ChangeRecord = z.infer<typeof ChangeRecordSchema>;

/** `state.json`: everything needed to resume a run. */
export const RunStateSchema = z.object({
  runId: nonEmpty,
  /** Absolute path of the target repo. */
  target: nonEmpty,
  startedAt: isoTime,
  /** The station running now, or the last one that ran; "done" once the pipeline finished. */
  station: z.union([StationNameSchema, z.literal("done")]),
  /** Stations that have ended, in order. Resume skips these. */
  completed: z.array(StationNameSchema).default([]),
  cards: z.record(z.string(), CardStateSchema),
  /**
   * The latest result of each check this run. `tests` is how many tests the check ran, for checks
   * that run tests; the merge gate (M12) fails a test-running check that reports 0 ("green because deleted").
   */
  gates: z.record(
    z.string(),
    z.object({
      ok: z.boolean(),
      at: isoTime,
      log: z.string().optional(),
      tests: z.number().int().nonnegative().optional(),
    }),
  ),
  questions: z.array(QuestionSchema),
  clock: z.object({ windowMinutes: z.number().positive().optional(), startedAt: isoTime }),
  /** Change requests taken from the run's inbox, in arrival order. Absent until the first one. */
  changes: z.array(ChangeRecordSchema).optional(),
  /** Set when the target has a GitHub remote and the run published (src/github/publish.ts). */
  github: z
    .object({
      url: z.string(),
      owner: z.string(),
      repo: z.string(),
      base: z.string(),
      push: z.object({ ok: z.boolean(), at: isoTime, error: z.string().optional() }).optional(),
      pr: z
        .object({
          ok: z.boolean(),
          at: isoTime,
          url: z.string().optional(),
          draft: z.boolean().optional(),
          error: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});
export type RunState = z.infer<typeof RunStateSchema>;

/** One row of the event log (§6). */
export const FactoryEventSchema = z.object({
  ts: isoTime,
  runId: nonEmpty,
  station: StationNameSchema,
  cardId: nonEmpty.optional(),
  type: nonEmpty,
  data: z.unknown(),
});
export type FactoryEvent = z.infer<typeof FactoryEventSchema>;

/** Thrown when an agent's output isn't a valid envelope. `issues` feeds M02's one repair retry. */
export class EnvelopeError extends Error {
  readonly issues: z.core.$ZodIssue[];

  constructor(issues: z.core.$ZodIssue[]) {
    const summary = issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
    super(`Invalid envelope: ${summary}`);
    this.name = "EnvelopeError";
    this.issues = issues;
  }
}

/** Validate an agent's output (an object or a JSON string) as an Envelope. */
export function parseEnvelope(raw: unknown): Envelope {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new EnvelopeError([
        { code: "custom", path: [], message: `not valid JSON (${message})`, input: raw },
      ]);
    }
  }
  const result = EnvelopeSchema.safeParse(value);
  if (!result.success) throw new EnvelopeError(result.error.issues);
  return result.data;
}
