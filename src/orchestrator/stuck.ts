/**
 * Stuck detectors (M03, spec §5): signals from the attempt history that a weak model is looping.
 * A signal on rung 1 skips the same-model retry (see `nextRung`).
 *
 * - `same-test`: one test failed in each of the last 3 attempts;
 * - `ping-pong`: one file went A -> B -> A (content hash) over the last 3 attempts;
 * - `no-diff-after-done`: the last attempt said done and changed nothing;
 * - `stall`: the last attempt timed out, or the card has had no event for 4 minutes.
 */
import { createHash } from "node:crypto";

export type StuckSignal = "same-test" | "ping-pong" | "no-diff-after-done" | "stall";

/** What the loop keeps of one failed attempt. */
export interface AttemptRecord {
  attempt: number;
  model: string;
  /** The gate or step that failed. */
  gate: string;
  /** `file > test name` of every failed test (run-checks `data.failedTests`). */
  failedTests: readonly string[];
  /** Content hash of each file the attempt left in the diff (`hashContent`). */
  fileHashes: Readonly<Record<string, string>>;
  noDiffAfterDone: boolean;
  timedOut: boolean;
}

export const STALL_MS = 4 * 60_000;
export const SAME_TEST_STREAK = 3;

export function hashContent(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}

export interface StallInput {
  /** Epoch ms of the newest event for this card (`EventReader.lastFor`), if any. */
  lastEventAt?: number | undefined;
  /** Injectable clock; default `Date.now`. */
  now?: () => number;
  stallMs?: number;
}

export function sameFailingTest(history: readonly AttemptRecord[]): string | undefined {
  const last = history.slice(-SAME_TEST_STREAK);
  if (last.length < SAME_TEST_STREAK) return undefined;
  const [first, ...rest] = last;
  return first?.failedTests.find((name) => rest.every((record) => record.failedTests.includes(name)));
}

export function pingPongFile(history: readonly AttemptRecord[]): string | undefined {
  if (history.length < 3) return undefined;
  const [a, b, c] = history.slice(-3);
  if (!a || !b || !c) return undefined;
  return Object.keys(c.fileHashes).find((file) => {
    const [x, y, z] = [a.fileHashes[file], b.fileHashes[file], c.fileHashes[file]];
    return x !== undefined && y !== undefined && z !== undefined && x === z && x !== y;
  });
}

export function isStalled(last: AttemptRecord | undefined, input: StallInput = {}): boolean {
  if (last?.timedOut) return true;
  if (input.lastEventAt === undefined) return false;
  return (input.now ?? Date.now)() - input.lastEventAt >= (input.stallMs ?? STALL_MS);
}

/** The strongest signal after the latest failed attempt, or undefined when the card is not stuck. */
export function detectStuck(
  history: readonly AttemptRecord[],
  stall: StallInput = {},
): { signal: StuckSignal; detail: string } | undefined {
  const last = history.at(-1);
  if (!last) return undefined;
  if (last.noDiffAfterDone) {
    return { signal: "no-diff-after-done", detail: "the coder said done but changed nothing" };
  }
  if (isStalled(last, stall)) {
    return {
      signal: "stall",
      detail: last.timedOut ? "the session timed out" : "no card event for 4 minutes",
    };
  }
  const test = sameFailingTest(history);
  if (test !== undefined) {
    return { signal: "same-test", detail: `${test} failed in the last ${String(SAME_TEST_STREAK)} attempts` };
  }
  const file = pingPongFile(history);
  if (file !== undefined) return { signal: "ping-pong", detail: `${file} went A -> B -> A` };
  return undefined;
}
