/**
 * The verbose log: `<runDir>/logs/verbose.jsonl`, one redacted JSON object per line.
 *
 * Line schema (`VerboseLine`):
 *   { ts, runId, seq, pid, level, kind, station?, cardId?, agent?, model?, provider?, msg, data, truncated? }
 *
 * - `seq` grows by one per line within a run (it continues from the last line on disk when a new
 *   process opens the log). Two processes writing at once may repeat a number; `ts` + `pid` tell them apart.
 * - Every string longer than the entry cap (default 64 KB) is cut, with `truncated: true` on the line.
 * - The active file rotates at `maxBytes` (default 50 MB): `verbose.jsonl` is renamed to
 *   `verbose.<n>.jsonl` (n = 1, 2, ...) and a fresh `verbose.jsonl` starts. The shipper reads the
 *   segments in order, so rotation never loses a line.
 *
 * Writing is synchronous (append) and never throws: a failed write is counted in `dropped`.
 */
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  statSync,
} from "node:fs";
import path from "node:path";
import type { Redactor } from "./redact.js";

export type Level = "debug" | "info" | "warn" | "error";

export interface VerboseInput {
  level?: Level;
  kind: string;
  station?: string | undefined;
  cardId?: string | undefined;
  agent?: string | undefined;
  model?: string | undefined;
  provider?: string | undefined;
  msg?: string;
  data?: unknown;
  /** Per-string cap for this entry, in bytes. Default: the log's `entryCap`. */
  cap?: number;
  /** Override the time (tests, or mirroring an event with its own ts). */
  ts?: string;
}

export interface VerboseLine {
  ts: string;
  runId: string;
  seq: number;
  pid: number;
  level: Level;
  kind: string;
  station?: string;
  cardId?: string;
  agent?: string;
  model?: string;
  provider?: string;
  msg: string;
  data: unknown;
  truncated?: true;
}

export interface VerboseLogOptions {
  /** The run's `logs/` folder. */
  dir: string;
  runId: string;
  redactor: Redactor;
  /** Rotate the active file past this size. Default 50 MB. */
  maxBytes?: number;
  /** Per-string cap, in bytes. Default 64 KB. */
  entryCap?: number;
  /**
   * A second folder that gets the same (already redacted) lines, e.g. the factory repo's
   * `logs/runs/<runId>/`. It rotates on its own. Failures there never affect the main file.
   */
  mirrorDir?: string | undefined;
  /** Called after each line is written (the shipper counts lines). */
  onWrite?: () => void;
  now?: () => Date;
}

export const ACTIVE_FILE = "verbose.jsonl";
export const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
export const DEFAULT_ENTRY_CAP = 64 * 1024;
const SEGMENT = /^verbose\.(\d+)\.jsonl$/;

/** The rotated segment numbers in a logs folder, ascending. */
export function rotatedSegments(dir: string): number[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((name) => SEGMENT.exec(name)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
}

/** The segment number the active `verbose.jsonl` will get when it rotates. */
export function activeSegment(dir: string): number {
  return (rotatedSegments(dir).at(-1) ?? 0) + 1;
}

/** The file holding segment `n`, or undefined when it does not exist (yet). */
export function segmentFile(dir: string, n: number): string | undefined {
  const rotated = path.join(dir, `verbose.${String(n)}.jsonl`);
  if (existsSync(rotated)) return rotated;
  const active = path.join(dir, ACTIVE_FILE);
  return n === activeSegment(dir) && existsSync(active) ? active : undefined;
}

export class VerboseLog {
  readonly dir: string;
  readonly runId: string;
  readonly file: string;
  readonly mirrorDir: string | undefined;
  /** Lines that could not be written. */
  dropped = 0;
  private seq: number;
  private readonly redactor: Redactor;
  private readonly maxBytes: number;
  private readonly entryCap: number;
  private readonly now: () => Date;
  onWrite: (() => void) | undefined;

  constructor(options: VerboseLogOptions) {
    this.dir = options.dir;
    this.runId = options.runId;
    this.file = path.join(this.dir, ACTIVE_FILE);
    this.redactor = options.redactor;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.entryCap = options.entryCap ?? DEFAULT_ENTRY_CAP;
    this.now = options.now ?? (() => new Date());
    this.onWrite = options.onWrite;
    this.mirrorDir = options.mirrorDir;
    for (const dir of [this.dir, this.mirrorDir]) {
      if (dir === undefined) continue;
      try {
        mkdirSync(dir, { recursive: true });
      } catch {
        /* write() will count the drop */
      }
    }
    this.seq = lastSeq(this.dir);
  }

  /** The last `seq` written (0 before the first line). */
  get lastSeq(): number {
    return this.seq;
  }

  /** Redact, cap, number and append one line. Never throws. Returns the line (or undefined if dropped). */
  write(input: VerboseInput): VerboseLine | undefined {
    try {
      const cap = input.cap ?? this.entryCap;
      const state = { truncated: false };
      const data = capDeep(this.redactor.redactDeep(input.data ?? null), cap, state);
      const msg = capString(this.redactor.redact(input.msg ?? input.kind), cap, state);
      const line: VerboseLine = {
        ts: input.ts ?? this.now().toISOString(),
        runId: this.runId,
        seq: this.seq + 1,
        pid: process.pid,
        level: input.level ?? "info",
        kind: this.redactor.redact(input.kind),
        ...optional("station", input.station),
        ...optional("cardId", input.cardId),
        ...optional("agent", input.agent),
        ...optional("model", input.model),
        ...optional("provider", input.provider),
        msg,
        data,
        ...(state.truncated ? { truncated: true as const } : {}),
      };
      const text = `${JSON.stringify(line)}\n`;
      this.rotateIfNeeded(this.dir, Buffer.byteLength(text));
      appendFileSync(this.file, text);
      this.seq = line.seq;
      if (this.mirrorDir !== undefined) {
        try {
          this.rotateIfNeeded(this.mirrorDir, Buffer.byteLength(text));
          appendFileSync(path.join(this.mirrorDir, ACTIVE_FILE), text);
        } catch {
          /* the repo copy is best effort */
        }
      }
      try {
        this.onWrite?.();
      } catch {
        /* a listener never breaks logging */
      }
      return line;
    } catch {
      this.dropped += 1;
      return undefined;
    }
  }

  private rotateIfNeeded(dir: string, incoming: number): void {
    const file = path.join(dir, ACTIVE_FILE);
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      return; // no active file yet
    }
    if (size === 0 || size + incoming <= this.maxBytes) return;
    const next = path.join(dir, `verbose.${String(activeSegment(dir))}.jsonl`);
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(file, next);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt >= 10 || !(code === "EPERM" || code === "EACCES" || code === "EBUSY")) return;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
  }
}

function optional<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  return value === undefined || value === "" ? {} : ({ [key]: value } as Record<K, string>);
}

/** Cut a string to `cap` bytes (UTF-8), noting how much was dropped. */
export function capString(text: string, cap: number, state: { truncated: boolean }): string {
  if (text.length * 3 <= cap || Buffer.byteLength(text) <= cap) return text;
  state.truncated = true;
  const bytes = Buffer.from(text);
  // Back off to a UTF-8 boundary so the cut never splits a character.
  let end = cap;
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end--;
  return `${bytes.subarray(0, end).toString("utf8")}…[truncated ${String(bytes.length - end)} bytes]`;
}

function capDeep(value: unknown, cap: number, state: { truncated: boolean }): unknown {
  if (typeof value === "string") return capString(value, cap, state);
  if (Array.isArray(value)) return value.map((item) => capDeep(item, cap, state));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, capDeep(inner, cap, state)]));
  }
  return value;
}

/** The highest `seq` on disk: the last line of the active file, else of the newest rotated segment. */
function lastSeq(dir: string): number {
  const files = [
    path.join(dir, ACTIVE_FILE),
    ...rotatedSegments(dir)
      .reverse()
      .map((n) => path.join(dir, `verbose.${String(n)}.jsonl`)),
  ];
  for (const file of files) {
    const seq = lastSeqIn(file);
    if (seq !== undefined) return seq;
  }
  return 0;
}

function lastSeqIn(file: string): number | undefined {
  if (!existsSync(file)) return undefined;
  let fd: number | undefined;
  try {
    const size = statSync(file).size;
    if (size === 0) return undefined;
    const length = Math.min(size, 4 * 1024 * 1024);
    const buffer = Buffer.alloc(length);
    fd = openSync(file, "r");
    readSync(fd, buffer, 0, length, size - length);
    const lines = buffer.toString("utf8").split("\n").reverse();
    for (const line of lines) {
      if (!line.trim().startsWith("{")) continue;
      try {
        const seq = (JSON.parse(line) as { seq?: unknown }).seq;
        if (typeof seq === "number") return seq;
      } catch {
        /* a partial first line in the window */
      }
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
