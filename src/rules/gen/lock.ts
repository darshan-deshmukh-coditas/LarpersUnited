/**
 * Stable rule ids (M09.03). `ids.lock.json` remembers which id each rule text got, so rewording a
 * rule keeps its id, a new rule takes the next free number for its stem, and an id is never reused.
 */
import { existsSync, readFileSync } from "node:fs";

export interface LockEntry {
  id: string;
  /** The rule text as last seen, normalised. */
  text: string;
}
export interface Lock {
  entries: LockEntry[];
}

export const EMPTY_LOCK: Lock = { entries: [] };

/** Reworded text still matches an entry when at least this share of its words are shared. */
const SAME_RULE = 0.4;

export const normalise = (text: string): string =>
  text.toLowerCase().replace(/[`*_]/g, "").replace(/\s+/g, " ").trim();

const words = (text: string): Set<string> =>
  new Set(
    (normalise(text).match(/[a-z0-9]+(?:[.-][a-z0-9]+)*/g) ?? []).map((word) => word.replace(/s$/, "")),
  );

function similarity(a: string, b: string): number {
  const left = words(a);
  const right = words(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}

const numberOf = (id: string): number => Number(/(\d+)$/.exec(id)?.[1] ?? 0);
const stemOf = (id: string): string => id.replace(/-\d+$/, "");
const pad = (n: number): string => String(n).padStart(2, "0");

export interface Wanted {
  /** `BE-ROUTE`: the id without its number. */
  stem: string;
  text: string;
}

/**
 * An id for each wanted rule, in order, and the updated lock. Exact text first, then the closest
 * reworded text of the same stem, then a new number. `reserved` ids (taken by hand-written rules)
 * are never handed out.
 */
export function assignIds(
  lock: Lock,
  wanted: readonly Wanted[],
  reserved: readonly string[] = [],
): { ids: string[]; lock: Lock } {
  const entries = lock.entries.map((entry) => ({ ...entry }));
  const claimed = new Set<number>();
  const ids: (string | undefined)[] = wanted.map(() => undefined);

  const claim = (at: number, index: number, text: string): void => {
    const entry = entries[index];
    if (entry === undefined) return;
    entry.text = normalise(text);
    claimed.add(index);
    ids[at] = entry.id;
  };

  wanted.forEach((rule, at) => {
    const index = entries.findIndex(
      (entry, i) => !claimed.has(i) && stemOf(entry.id) === rule.stem && entry.text === normalise(rule.text),
    );
    if (index >= 0) claim(at, index, rule.text);
  });

  wanted.forEach((rule, at) => {
    if (ids[at] !== undefined) return;
    let best = -1;
    let bestScore = SAME_RULE;
    entries.forEach((entry, i) => {
      if (claimed.has(i) || stemOf(entry.id) !== rule.stem) return;
      const score = similarity(entry.text, rule.text);
      if (score >= bestScore) {
        best = i;
        bestScore = score;
      }
    });
    if (best >= 0) claim(at, best, rule.text);
  });

  const highest = new Map<string, number>();
  for (const id of [...entries.map((entry) => entry.id), ...reserved]) {
    highest.set(stemOf(id), Math.max(highest.get(stemOf(id)) ?? 0, numberOf(id)));
  }
  wanted.forEach((rule, at) => {
    if (ids[at] !== undefined) return;
    const next = (highest.get(rule.stem) ?? 0) + 1;
    highest.set(rule.stem, next);
    const id = `${rule.stem}-${pad(next)}`;
    entries.push({ id, text: normalise(rule.text) });
    ids[at] = id;
  });

  entries.sort((a, b) => a.id.localeCompare(b.id));
  return { ids: ids as string[], lock: { entries } };
}

export function readLock(file: string): Lock {
  if (!existsSync(file)) return EMPTY_LOCK;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Lock;
  return { entries: parsed.entries.map(({ id, text }) => ({ id, text })) };
}

export const lockText = (lock: Lock): string => `${JSON.stringify(lock, null, 2)}\n`;
