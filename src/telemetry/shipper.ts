/**
 * The log shipper: sends new `verbose.jsonl` lines to `LOG_POST_URL` (event rule: logs are stored AND
 * transmitted over HTTP).
 *
 * - Batches: every `intervalMs` (5 s) or as soon as `batchLines` (200) new lines are written, whichever
 *   comes first. A batch is also capped at `batchBytes` (4 MB) so one huge model reply never makes a
 *   giant request (a single line is always sent, whatever its size).
 * - Nothing is lost: the position of the last line the endpoint accepted is kept in
 *   `<runDir>/logs/verbose.cursor` (`{ segment, offset, seq }`). A failed POST leaves the cursor where
 *   it was and retries with backoff (1 s, 2 s, 4 s ... 60 s). A new process resumes from the cursor.
 * - Never blocks or crashes the run: timers are unref'd, every error is caught, `flush` has a deadline.
 * - Each POST's outcome goes to `<runDir>/logs/log-posts.jsonl` (time, status, line count, ms, error;
 *   never the payload, never the URL).
 *
 * Formats (`LOG_POST_FORMAT`): `json-array` (default; `application/json`, `[line, line, ...]`) or
 * `jsonl` (`application/x-ndjson`, one line per object).
 */
import {
  appendFileSync,
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { ACTIVE_FILE, activeSegment, segmentFile } from "./verbose-log.js";

export const LOG_FORMATS = ["json-array", "jsonl"] as const;
export type LogFormat = (typeof LOG_FORMATS)[number];

export interface LogPostTarget {
  url: string;
  token?: string;
  format: LogFormat;
}

/** The ship target from env vars, or undefined when `LOG_POST_URL` is not set. */
export function logPostTarget(env: Readonly<Record<string, string | undefined>>): LogPostTarget | undefined {
  const url = env["LOG_POST_URL"]?.trim();
  if (!url) return undefined;
  const asked = env["LOG_POST_FORMAT"]?.trim().toLowerCase() ?? "";
  const format = (LOG_FORMATS as readonly string[]).includes(asked) ? (asked as LogFormat) : "json-array";
  const token = env["LOG_POST_TOKEN"]?.trim();
  return { url, format, ...(token ? { token } : {}) };
}

/** Request body and content type for a batch of already-serialised JSON lines. */
export function batchBody(
  format: LogFormat,
  lines: readonly string[],
): { body: string; contentType: string } {
  return format === "jsonl"
    ? { body: `${lines.join("\n")}\n`, contentType: "application/x-ndjson" }
    : { body: `[${lines.join(",")}]`, contentType: "application/json" };
}

export interface Cursor {
  segment: number;
  offset: number;
  /** The `seq` of the last line shipped (informational). */
  seq: number;
}

export const CURSOR_FILE = "verbose.cursor";
export const POSTS_FILE = "log-posts.jsonl";

export function readCursor(dir: string): Cursor {
  try {
    const raw = JSON.parse(readFileSync(path.join(dir, CURSOR_FILE), "utf8")) as Partial<Cursor>;
    if (typeof raw.segment === "number" && typeof raw.offset === "number") {
      return { segment: raw.segment, offset: raw.offset, seq: typeof raw.seq === "number" ? raw.seq : 0 };
    }
  } catch {
    /* missing or unreadable: start from the beginning */
  }
  return { segment: 1, offset: 0, seq: 0 };
}

export function writeCursor(dir: string, cursor: Cursor): void {
  const file = path.join(dir, CURSOR_FILE);
  const temp = `${file}.${String(process.pid)}.tmp`;
  writeFileSync(temp, `${JSON.stringify(cursor)}\n`);
  try {
    renameSync(temp, file);
  } catch {
    writeFileSync(file, `${JSON.stringify(cursor)}\n`); // Windows: a reader holds the file
  }
}

export interface Batch {
  lines: string[];
  next: Cursor;
}

/** Read up to `maxLines` complete lines after `cursor`, crossing rotated segments. */
export function readBatch(dir: string, cursor: Cursor, maxLines: number, maxBytes: number): Batch {
  let { segment, offset } = cursor;
  let seq = cursor.seq;
  for (let hops = 0; hops < 10_000; hops++) {
    const file = segmentFile(dir, segment);
    if (file === undefined) {
      // A segment that no longer exists (or never did) before the active one: skip it.
      if (segment < activeSegment(dir)) {
        segment += 1;
        offset = 0;
        continue;
      }
      return { lines: [], next: { segment, offset, seq } };
    }
    const lines = readLines(file, offset, maxLines, maxBytes);
    if (lines.lines.length > 0) {
      for (const line of lines.lines) {
        try {
          const s = (JSON.parse(line) as { seq?: unknown }).seq;
          if (typeof s === "number") seq = s;
        } catch {
          /* not ours to judge: ship it as is */
        }
      }
      return { lines: lines.lines, next: { segment, offset: offset + lines.bytes, seq } };
    }
    // Nothing new here. A rotated segment is finished: go on to the next one.
    if (path.basename(file) !== ACTIVE_FILE) {
      segment += 1;
      offset = 0;
      continue;
    }
    return { lines: [], next: { segment, offset, seq } };
  }
  return { lines: [], next: { segment, offset, seq } };
}

function readLines(
  file: string,
  offset: number,
  maxLines: number,
  maxBytes: number,
): { lines: string[]; bytes: number } {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    return { lines: [], bytes: 0 };
  }
  if (size <= offset) return { lines: [], bytes: 0 };
  const fd = openSync(file, "r");
  try {
    let chunk = Math.min(size - offset, Math.max(maxBytes, 1024 * 1024));
    for (;;) {
      const buffer = Buffer.alloc(chunk);
      const read = readSync(fd, buffer, 0, chunk, offset);
      const text = buffer.subarray(0, read);
      const lines: string[] = [];
      let bytes = 0;
      let start = 0;
      for (let i = 0; i < text.length && lines.length < maxLines; i++) {
        if (text[i] !== 0x0a) continue;
        const lineBytes = i + 1 - start;
        if (lines.length > 0 && bytes + lineBytes > maxBytes) break;
        const line = text.subarray(start, i).toString("utf8").replace(/\r$/, "");
        bytes += lineBytes;
        start = i + 1;
        if (line.trim() !== "") lines.push(line);
      }
      if (bytes > 0 || offset + read >= size) return { lines, bytes };
      // One line longer than the chunk: read more.
      chunk = Math.min(size - offset, chunk * 2);
      if (chunk > 256 * 1024 * 1024) return { lines: [], bytes: 0 };
    }
  } finally {
    closeSync(fd);
  }
}

export interface ShipResult {
  ok: boolean;
  status?: number;
  error?: string;
  ms: number;
}

/** POST one batch. Never throws. */
export async function postBatch(
  target: LogPostTarget,
  lines: readonly string[],
  doFetch: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<ShipResult> {
  const { body, contentType } = batchBody(target.format, lines);
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const response = await doFetch(target.url, {
      method: "POST",
      headers: {
        "content-type": contentType,
        ...(target.token ? { authorization: `Bearer ${target.token}` } : {}),
      },
      body,
      signal: controller.signal,
    });
    await response.arrayBuffer().catch(() => undefined); // free the socket
    const ms = Date.now() - started;
    return response.ok
      ? { ok: true, status: response.status, ms }
      : { ok: false, status: response.status, error: `HTTP ${String(response.status)}`, ms };
  } catch (error) {
    const reason = controller.signal.aborted
      ? `no answer within ${String(timeoutMs)} ms`
      : error instanceof Error
        ? error.message
        : String(error);
    return { ok: false, error: reason, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

export interface ShipperOptions {
  /** The run's `logs/` folder (holds verbose*.jsonl, the cursor and log-posts.jsonl). */
  dir: string;
  target: LogPostTarget;
  intervalMs?: number;
  batchLines?: number;
  batchBytes?: number;
  backoffMs?: number;
  maxBackoffMs?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
  /** Put in each log-posts.jsonl record. */
  runId?: string;
  /** A second log-posts.jsonl (the factory repo's `logs/log-posts.jsonl`). */
  extraPostsFile?: string | undefined;
}

export class Shipper {
  readonly dir: string;
  private readonly target: LogPostTarget;
  private readonly intervalMs: number;
  private readonly batchLines: number;
  private readonly batchBytes: number;
  private readonly backoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly timeoutMs: number;
  private readonly doFetch: typeof fetch;
  private readonly now: () => number;
  private readonly runId: string | undefined;
  private readonly extraPostsFile: string | undefined;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private pending = 0;
  private failures = 0;
  private nextAttemptAt = 0;
  private stopped = false;
  /** Lines the endpoint accepted, in this process. */
  shipped = 0;

  constructor(options: ShipperOptions) {
    this.dir = options.dir;
    this.target = options.target;
    this.intervalMs = options.intervalMs ?? 5_000;
    this.batchLines = options.batchLines ?? 200;
    this.batchBytes = options.batchBytes ?? 4 * 1024 * 1024;
    this.backoffMs = options.backoffMs ?? 1_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 60_000;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.doFetch = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.runId = options.runId;
    this.extraPostsFile = options.extraPostsFile;
  }

  start(): this {
    if (this.timer) return this;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref();
    return this;
  }

  /** A line was written; ship at once when a full batch is waiting. */
  noteWrite(): void {
    this.pending += 1;
    if (this.pending >= this.batchLines && !this.stopped) void this.tick();
  }

  /** One shipping pass: send batches until caught up, a POST fails, or backoff applies. */
  tick(ignoreBackoff = false): Promise<void> {
    if (this.running) return this.running;
    if (!ignoreBackoff && this.now() < this.nextAttemptAt) return Promise.resolve();
    this.running = this.drain()
      .catch(() => undefined)
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  /** True when the last pass ended on a failed POST. */
  get failing(): boolean {
    return this.failures > 0;
  }

  private async drain(): Promise<void> {
    for (;;) {
      const cursor = readCursor(this.dir);
      const batch = readBatch(this.dir, cursor, this.batchLines, this.batchBytes);
      if (batch.lines.length === 0) {
        if (batch.next.segment !== cursor.segment) writeCursor(this.dir, batch.next);
        this.pending = 0;
        return;
      }
      const result = await postBatch(this.target, batch.lines, this.doFetch, this.timeoutMs);
      this.record(result, batch.lines.length);
      if (!result.ok) {
        this.failures += 1;
        const wait = Math.min(this.maxBackoffMs, this.backoffMs * 2 ** (this.failures - 1));
        this.nextAttemptAt = this.now() + wait;
        return;
      }
      this.failures = 0;
      this.nextAttemptAt = 0;
      this.shipped += batch.lines.length;
      this.pending = Math.max(0, this.pending - batch.lines.length);
      writeCursor(this.dir, batch.next);
    }
  }

  private record(result: ShipResult, count: number): void {
    const line = `${JSON.stringify({
      ts: new Date(this.now()).toISOString(),
      ...(this.runId === undefined ? {} : { runId: this.runId }),
      ok: result.ok,
      ...(result.status === undefined ? {} : { status: result.status }),
      count,
      ms: result.ms,
      format: this.target.format,
      // A fetch error can echo the URL, which may carry a token: never write it.
      ...(result.error === undefined ? {} : { error: this.scrub(result.error) }),
    })}\n`;
    for (const file of [path.join(this.dir, POSTS_FILE), this.extraPostsFile]) {
      if (file === undefined) continue;
      try {
        appendFileSync(file, line);
      } catch {
        /* the record is best effort */
      }
    }
  }

  private scrub(error: string): string {
    let out = error;
    for (const secret of [this.target.url, this.target.token]) {
      if (secret) out = out.split(secret).join("[REDACTED]");
    }
    return out.slice(0, 300);
  }

  /**
   * Stop the timer and send everything left, retrying failed POSTs with backoff until `deadlineMs`.
   * Whatever is still unsent stays on disk behind the cursor for the next process.
   */
  async flush(deadlineMs = 20_000): Promise<{ shipped: number; left: boolean }> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    const end = Date.now() + deadlineMs;
    try {
      while (Date.now() < end) {
        await this.tick(true);
        const left = readBatch(this.dir, readCursor(this.dir), 1, this.batchBytes).lines.length > 0;
        if (!left) return { shipped: this.shipped, left: false };
        const wait = Math.min(this.nextAttemptAt - this.now(), end - Date.now());
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      }
    } catch {
      /* never let a flush break the run's exit */
    }
    const left =
      existsSync(this.dir) && readBatch(this.dir, readCursor(this.dir), 1, this.batchBytes).lines.length > 0;
    return { shipped: this.shipped, left };
  }
}
