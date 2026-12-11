/**
 * `factory resume` (M14.09, spec §10 "models vanish": resume).
 *
 * Reopens `state.json`. Cards caught in `building` or `review` when the orchestrator died are reset
 * to their `startCommit` (their worktree is hard-reset and cleaned, or simply gone) and re-queued;
 * committed cards stay committed and are never built again. The state machine then skips the
 * stations already completed and continues from the one it was in.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import type { RunStore } from "../core/run-store.js";
import type { EventLog } from "../status/events.js";
import { DEFAULT_WORKTREES_ROOT, reset } from "./git.js";

export interface ResumeOptions {
  /** Where card worktrees live. Default `<factory>/var/worktrees`. */
  worktreesRoot?: string;
  /** Reset one card's worktree to its start commit. Default: git reset --hard + clean. */
  reset?: (dir: string, startCommit: string) => Promise<void>;
}

/** Reset interrupted cards and re-queue them. Returns their ids. */
export async function resetInterruptedCards(
  store: RunStore,
  events: Pick<EventLog, "append">,
  options: ResumeOptions = {},
): Promise<string[]> {
  const state = store.loadState();
  const root = options.worktreesRoot ?? DEFAULT_WORKTREES_ROOT;
  const doReset = options.reset ?? ((dir, startCommit) => reset({ dir, startCommit }));
  const interrupted = Object.entries(state.cards).filter(
    ([, card]) => card.status === "building" || card.status === "review",
  );
  for (const [id, card] of interrupted) {
    const dir = path.join(root, store.runId, id);
    if (card.startCommit !== undefined && existsSync(dir)) await doReset(dir, card.startCommit);
    events.append({
      runId: store.runId,
      station: "build",
      cardId: id,
      type: "card.reset",
      data: { startCommit: card.startCommit ?? null, reason: "resume" },
    });
  }
  if (interrupted.length > 0) {
    store.updateState((s) => ({
      ...s,
      cards: Object.fromEntries(
        Object.entries(s.cards).map(([id, card]) =>
          card.status === "building" || card.status === "review"
            ? [id, { ...card, status: "queued" }]
            : [id, card],
        ),
      ),
    }));
  }
  return interrupted.map(([id]) => id);
}
