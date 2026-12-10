/**
 * The run folder `<target>/.factory/runs/<runId>/` (M01, spec §3 "Handoffs are files").
 *
 * Holds `state.json` (written atomically), `cards/`, `envelopes/` and `logs/`. Every text it
 * writes passes through `mask` first, so no secret reaches the trail.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { mask } from "../context/truncate.js";
import {
  CardSchema,
  EnvelopeSchema,
  RunStateSchema,
  type Card,
  type Envelope,
  type RunState,
} from "./schemas.js";

export const FACTORY_DIR = ".factory";

/** `<target>/.factory/runs` */
export function runsDir(target: string): string {
  return path.join(path.resolve(target), FACTORY_DIR, "runs");
}

/** A sortable, unique run id: `YYYYMMDD-HHMMSS-<6 hex>` (UTC). */
export function newRunId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `${stamp}-${randomBytes(3).toString("hex")}`;
}

export interface CreateOptions {
  runId?: string;
  now?: Date;
  /** Length of the run window in minutes, for the run clock (§5). */
  windowMinutes?: number;
}

export interface SaveOptions {
  /** Test hook: runs after the temp file is written and synced, before the rename. */
  beforeRename?: () => void;
}

const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

export class RunStore {
  readonly target: string;
  readonly runId: string;
  readonly dir: string;

  private constructor(target: string, runId: string) {
    this.target = path.resolve(target);
    this.runId = runId;
    this.dir = path.join(runsDir(this.target), runId);
  }

  /** Create a new run folder with a fresh `state.json`. */
  static create(target: string, options: CreateOptions = {}): RunStore {
    const now = options.now ?? new Date();
    const runId = options.runId ?? newRunId(now);
    if (!SAFE_SEGMENT.test(runId)) throw new Error(`Bad run id: ${runId}`);

    const store = new RunStore(target, runId);
    if (existsSync(store.dir)) throw new Error(`Run ${runId} already exists in ${store.target}`);
    for (const sub of ["cards", "envelopes", "logs"])
      mkdirSync(path.join(store.dir, sub), { recursive: true });
    excludeFromGit(store.target);

    const startedAt = now.toISOString();
    store.saveState({
      runId,
      target: store.target,
      startedAt,
      station: "understand",
      completed: [],
      cards: {},
      gates: {},
      questions: [],
      clock: {
        startedAt,
        ...(options.windowMinutes === undefined ? {} : { windowMinutes: options.windowMinutes }),
      },
    });
    return store;
  }

  /** Open an existing run. Throws if it has no `state.json`. */
  static open(target: string, runId: string): RunStore {
    if (!SAFE_SEGMENT.test(runId)) throw new Error(`Bad run id: ${runId}`);
    const store = new RunStore(target, runId);
    if (!existsSync(store.stateFile)) throw new Error(`No run ${runId} in ${store.target}`);
    return store;
  }

  get stateFile(): string {
    return path.join(this.dir, "state.json");
  }

  get eventsFile(): string {
    return path.join(this.dir, "events.db");
  }

  get logsDir(): string {
    return path.join(this.dir, "logs");
  }

  loadState(): RunState {
    return RunStateSchema.parse(JSON.parse(readFileSync(this.stateFile, "utf8")));
  }

  /** Validate, write to a temp file, fsync, then rename over `state.json`. */
  saveState(state: RunState, options: SaveOptions = {}): void {
    const valid = RunStateSchema.parse(state);
    const temp = `${this.stateFile}.${String(process.pid)}.${randomBytes(4).toString("hex")}.tmp`;
    const fd = openSync(temp, "w");
    try {
      writeSync(fd, `${mask(JSON.stringify(valid, null, 2))}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    options.beforeRename?.();
    renameWithRetry(temp, this.stateFile);
  }

  /** Load, change and save the state in one step. */
  updateState(change: (state: RunState) => RunState): RunState {
    const next = change(this.loadState());
    this.saveState(next);
    return next;
  }

  /** `cards/<id>.json` */
  writeCard(card: Card): string {
    const valid = CardSchema.parse(card);
    return this.writeText(`cards/${safeName(valid.id)}.json`, `${JSON.stringify(valid, null, 2)}\n`);
  }

  /** `envelopes/<seq>-<station>-<agent>[-<cardId>].json`, numbered in write order. */
  writeEnvelope(envelope: Envelope): string {
    const valid = EnvelopeSchema.parse(envelope);
    const dir = path.join(this.dir, "envelopes");
    const seq = String(readdirSync(dir).length + 1).padStart(4, "0");
    const parts = [seq, valid.station, valid.agent, ...(valid.cardId ? [valid.cardId] : [])].map(safeName);
    return this.writeText(`envelopes/${parts.join("-")}.json`, `${JSON.stringify(valid, null, 2)}\n`);
  }

  /** `logs/<name>`; `append` adds to the file instead of replacing it. */
  writeLog(name: string, text: string, options: { append?: boolean } = {}): string {
    return this.writeText(`logs/${name}`, text, options);
  }

  /** Write a masked text file at a path inside the run folder (e.g. `PROBLEM.md`). */
  writeText(relativePath: string, text: string, options: { append?: boolean } = {}): string {
    const segments = relativePath.split(/[\\/]/);
    if (segments.some((segment) => !SAFE_SEGMENT.test(segment) || segment === "." || segment === "..")) {
      throw new Error(`Not a safe path inside the run folder: ${relativePath}`);
    }
    const file = path.join(this.dir, ...segments);
    mkdirSync(path.dirname(file), { recursive: true });
    const masked = mask(text);
    if (options.append) appendFileSync(file, masked);
    else writeFileAtomic(file, masked);
    return file;
  }
}

function safeName(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_");
}

function writeFileAtomic(file: string, text: string): void {
  const temp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  const fd = openSync(temp, "w");
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
  renameWithRetry(temp, file);
}

/** On Windows a rename can fail briefly while a reader holds the file open. */
function renameWithRetry(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 10 || !(code === "EPERM" || code === "EACCES" || code === "EBUSY")) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

/** Add `.factory/` to the target's `.git/info/exclude` (worktrees included). No-op outside git. */
function excludeFromGit(target: string): void {
  let excludeFile: string;
  try {
    const out = execFileSync("git", ["rev-parse", "--git-path", "info/exclude"], {
      cwd: target,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    excludeFile = path.resolve(target, out);
  } catch {
    return;
  }
  const line = `${FACTORY_DIR}/`;
  const current = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : "";
  if (current.split(/\r?\n/).includes(line)) return;
  mkdirSync(path.dirname(excludeFile), { recursive: true });
  appendFileSync(excludeFile, `${current === "" || current.endsWith("\n") ? "" : "\n"}${line}\n`);
}
