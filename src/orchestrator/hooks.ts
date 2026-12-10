/**
 * Plug-in points of the build loop (M03, plans README "Plug-in points"): `pack` (M10),
 * `review` (M11) and `replan` (M07). Each starts as a stub so M03 can be tested alone; later
 * modules replace them with `setHook`, never by editing this file.
 */
import type { Card } from "../core/schemas.js";
import type { ModelEntry } from "../router/models.js";
import type { Diff, Worktree } from "./git.js";

export interface PackContext {
  /** Failure notes from earlier attempts, oldest first. */
  notes: readonly string[];
  attempt: number;
  worktree: Worktree;
}

/** `fits: false` sends the card straight to rung 4 (replan) without spending a coder call. */
export type PackResult = { fits: true; prompt: string } | { fits: false; reason: string };

export interface ReviewContext {
  worktree: Worktree;
  /** The coder model, so reviewers can pick a different family. */
  model: ModelEntry;
  attempt: number;
}

export type ReviewResult = { approved: true; note?: string } | { approved: false; findings: string[] };

export type ReplanResult =
  /** Give up on this card: it parks. */
  | { action: "park"; reason: string }
  /** Try again with a changed card (wider tier or context). */
  | { action: "widen"; card: Card; reason: string }
  /** Replace the card with smaller ones; M14 queues them and this card is parked as split. */
  | { action: "split"; cards: Card[]; reason: string };

export interface Hooks {
  pack(card: Card, model: ModelEntry, context: PackContext): Promise<PackResult>;
  review(card: Card, diff: Diff, context: ReviewContext): Promise<ReviewResult>;
  replan(card: Card, notes: readonly string[]): Promise<ReplanResult>;
}

/** What the coder must print at the end of its session. The factory fills agent, model, station and card. */
export const ENVELOPE_INSTRUCTIONS = [
  "When you are finished, print one JSON object on its own, and nothing after it:",
  '{"status": "done" | "failed" | "blocked", "why": "<one or two sentences, at most 300 characters>", "evidence": {"files": ["<files you changed>"]}}',
  'Use "done" only if you changed files and the card\'s tests pass.',
].join("\n");

/** The stub packer: a plain role prompt, the card as JSON and the failure notes. M10 replaces it. */
export function stubPack(card: Card, _model: ModelEntry, context: PackContext): Promise<PackResult> {
  const parts = [
    "You are a careful coder working on one task card in this repository.",
    "Edit only the files listed in allowedFiles. Add or update tests for every change.",
    "Never edit lint, tsconfig or test-runner config, rules files or AGENTS.md, and never add eslint-disable, .skip, .only, @ts-ignore or @ts-nocheck.",
    "",
    "## Card",
    JSON.stringify(card, null, 2),
  ];
  if (context.notes.length > 0) {
    parts.push(
      "",
      "## Earlier attempts failed",
      ...context.notes.map((note, i) => `### Note ${String(i + 1)}\n${note}`),
    );
  }
  parts.push("", "## When you finish", ENVELOPE_INSTRUCTIONS);
  return Promise.resolve({ fits: true, prompt: parts.join("\n") });
}

const STUBS: Hooks = {
  pack: stubPack,
  review: () => Promise.resolve({ approved: true, note: "stub reviewer (M11 not installed)" }),
  replan: () => Promise.resolve({ action: "park", reason: "stub replanner (M07 not installed)" }),
};

/** The hooks the build loop calls. */
export const hooks: Hooks = { ...STUBS };

export function setHook<K extends keyof Hooks>(name: K, fn: Hooks[K]): void {
  hooks[name] = fn;
}

/** Put every hook back to its stub (tests). */
export function resetHooks(): void {
  Object.assign(hooks, STUBS);
}
