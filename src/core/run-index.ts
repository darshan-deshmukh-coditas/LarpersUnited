/**
 * The factory-side run index, `<factory>/var/runs.json` (M01).
 *
 * Run folders live in the target repo, but `status`, `answer` and `resume` take no target path.
 * `run` records `runId -> target` here so the other commands can find a run; `--target`
 * overrides the lookup.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { FACTORY_ROOT } from "./config.js";

export const DEFAULT_INDEX_FILE = path.join(FACTORY_ROOT, "var", "runs.json");

const EntrySchema = z.object({ runId: z.string().min(1), target: z.string().min(1), startedAt: z.string() });
const IndexSchema = z.object({ runs: z.array(EntrySchema) });
export type RunIndexEntry = z.infer<typeof EntrySchema>;

export class RunIndex {
  constructor(readonly file: string = DEFAULT_INDEX_FILE) {}

  /** Every recorded run, oldest first. */
  list(): RunIndexEntry[] {
    if (!existsSync(this.file)) return [];
    return IndexSchema.parse(JSON.parse(readFileSync(this.file, "utf8"))).runs;
  }

  record(entry: RunIndexEntry): void {
    const runs = [...this.list().filter((run) => run.runId !== entry.runId), entry];
    runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${String(process.pid)}.tmp`;
    writeFileSync(temp, `${JSON.stringify({ runs }, null, 2)}\n`);
    renameSync(temp, this.file);
  }

  find(runId: string): RunIndexEntry | undefined {
    return this.list().find((run) => run.runId === runId);
  }

  latest(): RunIndexEntry | undefined {
    return this.list().at(-1);
  }
}
