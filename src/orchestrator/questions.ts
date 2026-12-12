/**
 * Human questions that don't stop the line (M14.04, spec §5 "a human is asked only when").
 *
 * - (a) the spec has a real conflict the repo can't settle;
 * - (b) a card climbed the whole escalation ladder;
 * - (c) a secret or service is missing.
 *
 * `ask` refuses anything else. It writes the question to `state.json` and a `question.asked` event,
 * and pauses only the cards it blocks; the queue keeps building every other card. `answerQuestion`
 * (the `factory answer` CLI) records the answer and puts the paused cards back in the queue.
 */
import { randomBytes } from "node:crypto";
import type { RunStore } from "../core/run-store.js";
import type { Question, StationName } from "../core/schemas.js";
import type { EventLog } from "../status/events.js";

export const QUESTION_CASES = ["a", "b", "c"] as const;
export type QuestionCase = (typeof QUESTION_CASES)[number];

const REASONS: Record<QuestionCase, Question["reason"]> = {
  a: "spec-conflict",
  b: "ladder-exhausted",
  c: "missing-secret",
};

export interface AskContext {
  store: RunStore;
  events: Pick<EventLog, "append">;
  clock?: { now(): Date };
}

export interface AskInput {
  case: QuestionCase;
  text: string;
  /** Card ids paused until the answer. Empty for a run-wide question (case c in preflight). */
  blocks: readonly string[];
  station?: StationName;
  /** The asking agent's recommended answer; the first option when it offered some. */
  defaultAnswer?: string;
  /** Options the agent offered; the first one is the default when `defaultAnswer` is not given. */
  options?: readonly string[];
}

/** Applied when a question has no recommended answer and an unattended run stops waiting. */
export const FALLBACK_DEFAULT_ANSWER =
  "No human answered in time. Proceed with the simplest reasonable assumption and note that assumption in the spec.";

/** The default answer for a question: the recommended one, else the first option, else the fallback text. */
export function defaultAnswerFor(input: {
  defaultAnswer?: string | undefined;
  options?: readonly string[] | undefined;
}): string {
  const recommended = input.defaultAnswer?.trim();
  if (recommended) return recommended;
  const first = input.options?.find((o) => o.trim() !== "")?.trim();
  return first ?? FALLBACK_DEFAULT_ANSWER;
}

export class QuestionCaseError extends Error {
  constructor(value: unknown) {
    super(`ask: a human is asked only in cases a, b and c (spec §5); got ${JSON.stringify(value)}`);
    this.name = "QuestionCaseError";
  }
}

export function newQuestionId(): string {
  return `Q-${randomBytes(3).toString("hex")}`;
}

/** Write a question, pause its blocked cards (not ones already committed or parked), emit `question.asked`. */
export function ask(ctx: AskContext, input: AskInput): Question {
  if (!(QUESTION_CASES as readonly unknown[]).includes(input.case)) throw new QuestionCaseError(input.case);
  if (input.text.trim() === "") throw new Error("ask: the question needs text");

  const station = input.station ?? ctx.store.loadState().station;
  const question: Question = {
    id: newQuestionId(),
    station: station === "done" ? "watch" : station,
    reason: REASONS[input.case],
    text: input.text,
    askedAt: (ctx.clock?.now() ?? new Date()).toISOString(),
    blocks: [...input.blocks],
    ...(input.blocks.length === 1 ? { cardId: input.blocks[0] } : {}),
    defaultAnswer: defaultAnswerFor(input),
  };

  ctx.store.updateState((state) => {
    const cards = { ...state.cards };
    for (const id of input.blocks) {
      const card = cards[id];
      if (card && (card.status === "queued" || card.status === "building" || card.status === "review")) {
        cards[id] = { ...card, status: "paused" };
      } else if (!card) {
        cards[id] = { status: "paused", attempts: 0 };
      }
    }
    return { ...state, cards, questions: [...state.questions, question] };
  });
  ctx.events.append({
    runId: ctx.store.runId,
    station: question.station,
    ...(question.cardId ? { cardId: question.cardId } : {}),
    type: "question.asked",
    data: {
      questionId: question.id,
      case: input.case,
      text: input.text,
      blocks: input.blocks,
      defaultAnswer: question.defaultAnswer,
    },
  });
  return question;
}

/** Record an answer and re-queue the cards it paused. Returns the cards put back. */
export function answerQuestion(
  ctx: AskContext,
  questionId: string,
  text: string,
): { question: Question; requeued: string[] } {
  const answeredAt = (ctx.clock?.now() ?? new Date()).toISOString();
  let found: Question | undefined;
  const requeued: string[] = [];
  ctx.store.updateState((state) => {
    const questions = state.questions.map((q) => {
      if (q.id !== questionId) return q;
      found = { ...q, answer: text, answeredAt };
      return found;
    });
    if (!found) throw new Error(`No question ${questionId} in run ${state.runId}`);
    const stillBlocked = new Set(
      questions.filter((q) => q.answer === undefined).flatMap((q) => q.blocks ?? []),
    );
    const cards = { ...state.cards };
    for (const id of found.blocks ?? []) {
      const card = cards[id];
      if (card?.status === "paused" && !stillBlocked.has(id)) {
        cards[id] = { ...card, status: "queued" };
        requeued.push(id);
      }
    }
    return { ...state, questions, cards };
  });
  const question = found as Question;
  ctx.events.append({
    runId: ctx.store.runId,
    station: question.station,
    type: "question.answered",
    data: { questionId, text, requeued },
  });
  return { question, requeued };
}

/** Open questions (no answer yet). */
export function openQuestions(store: RunStore): Question[] {
  return store.loadState().questions.filter((q) => q.answer === undefined);
}
