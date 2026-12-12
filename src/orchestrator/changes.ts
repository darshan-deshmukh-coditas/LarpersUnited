/**
 * Change requests during a run: the user keeps adding tasks while the line is going, and the live run
 * picks them up without a restart.
 *
 * The server drops each one at `<run>/inbox/<taskId>.json` (`{ id, projectId, title, text, createdAt }`).
 * `ChangeIntake` reads the inbox and records every task it has seen in `state.changes`, so a resumed run
 * never takes one twice (the inbox files stay where they are).
 *
 * - Before the spec is written, pending changes are appended to PROBLEM.md (status `absorbed`): the spec
 *   writers simply see a longer problem.
 * - After the spec, a change is planned on its own (status `planning` → `planned`): `amendSpec` adds new
 *   criteria (numbering continues), `planCards` plans only those criteria, and the cards get a `CR<n>-`
 *   prefix. The build queue polls the intake on every pass; the stations after build loop back to build.
 * - In focus or freeze a change is rejected with a reason (its cards could not start). A change that fails
 *   to plan is rejected with the error; the run carries on.
 *
 * Sealed tests: the test author is a whole station (`createTestAuthorStation`) with no mode for a subset of
 * criteria, so change criteria get no sealed test; the record carries a warning saying so.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { checkPlan, type CheckOptions } from "../agents/plan-checker.js";
import { hardProblems, problemLines, type PlanProblem } from "../agents/plan-types.js";
import { CARD_BUDGET_SHARE, planCards } from "../agents/plan.js";
import { repoView } from "../agents/repo-view.js";
import { parseSpecMd, renderSpecMd } from "../agents/spec-doc.js";
import { amendSpec, PROBLEM_FILE } from "../agents/spec.js";
import { loadSunsetInfo } from "../agents/sunset-info.js";
import { resolveServices } from "../core/services.js";
import type { Card, ChangeRecord, StationName } from "../core/schemas.js";
import type { RunContext } from "../core/station.js";
import type { Router } from "../router/router.js";
import { markMergedIntoRun } from "../tasks/store.js";
import type { Phase } from "./clock.js";

export const INBOX = "inbox";
export const CHANGE_LOOPS_FILE = "logs/change-loops.json";
/** Rounds back to build for change requests, counted apart from `run.maxFixLoops`. */
export const MAX_CHANGE_LOOPS = 5;
export const NO_SEALED_TESTS_WARNING =
  "no sealed tests for the change's criteria: the test author has no mode for a subset of criteria";

export const InboxTaskSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9._-]+$/),
  projectId: z.string().optional(),
  title: z.string().default(""),
  text: z.string().default(""),
  createdAt: z.string().optional(),
});
export type InboxTask = z.infer<typeof InboxTaskSchema>;

/** What the change is about: its text, or its title when the text is empty. */
export const changeText = (task: InboxTask): string =>
  (task.text.trim() !== "" ? task.text : task.title).trim();

export interface PlannedChange {
  /** The new criterion ids. */
  criteria: string[];
  /** The cards, ids already prefixed `CR<n>-`. */
  cards: Card[];
  warnings?: string[];
}

/** Turns one change into criteria and cards. `n` is its 1-based place in `state.changes`. */
export type ChangePlanner = (
  ctx: RunContext,
  change: { id: string; text: string; n: number },
) => Promise<PlannedChange>;

export interface ChangeIntakeOptions {
  /** Plans a change after the spec. Absent: changes after the spec are rejected. */
  planner?: ChangePlanner;
  /** The line phase; focus and freeze reject changes. Default normal. */
  phase?: () => Phase;
  /** Called once per newly seen task. Default: mark the task `merged-into-run` in `.factory/tasks.json`. */
  onTaken?: (task: InboxTask) => void;
}

const stationOf = (ctx: RunContext): StationName => {
  const s = ctx.store.loadState().station;
  return s === "done" ? "watch" : s;
};

export class ChangeIntake {
  private readonly ctx: RunContext;
  private readonly opts: ChangeIntakeOptions;
  private inFlight: Promise<void> | undefined;
  private buffer: Card[] = [];

  constructor(ctx: RunContext, options: ChangeIntakeOptions = {}) {
    this.ctx = ctx;
    this.opts = options;
    // A run killed while planning a change plans it again.
    if ((ctx.store.loadState().changes ?? []).some((c) => c.status === "planning")) {
      ctx.store.updateState((s) => ({
        ...s,
        changes: (s.changes ?? []).map((c) => (c.status === "planning" ? { ...c, status: "pending" } : c)),
      }));
    }
  }

  get inboxDir(): string {
    return path.join(this.ctx.store.dir, INBOX);
  }

  private emit(type: string, data: unknown): void {
    this.ctx.events.append({ runId: this.ctx.store.runId, station: stationOf(this.ctx), type, data });
  }

  /** Every readable task in the inbox, oldest first. A file that does not parse (yet) is skipped this pass. */
  private inbox(): InboxTask[] {
    if (!existsSync(this.inboxDir)) return [];
    const tasks: InboxTask[] = [];
    for (const name of readdirSync(this.inboxDir)
      .filter((n) => n.endsWith(".json"))
      .sort()) {
      try {
        const parsed = InboxTaskSchema.safeParse(
          JSON.parse(readFileSync(path.join(this.inboxDir, name), "utf8")),
        );
        if (parsed.success) tasks.push(parsed.data);
      } catch {
        // half-written or broken: try again next pass
      }
    }
    return tasks.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  }

  private task(id: string): InboxTask | undefined {
    return this.inbox().find((t) => t.id === id);
  }

  private records(): ChangeRecord[] {
    return this.ctx.store.loadState().changes ?? [];
  }

  private patch(id: string, change: Partial<ChangeRecord>): void {
    this.ctx.store.updateState((s) => ({
      ...s,
      changes: (s.changes ?? []).map((c) => (c.id === id ? { ...c, ...change } : c)),
    }));
  }

  /** Record inbox tasks not seen before as `pending` (event `change.received`). Returns the new records. */
  receive(): ChangeRecord[] {
    const seen = new Set(this.records().map((c) => c.id));
    const fresh = this.inbox().filter((t) => !seen.has(t.id) && changeText(t) !== "");
    if (fresh.length === 0) return [];
    const at = this.ctx.clock.now().toISOString();
    const added: ChangeRecord[] = fresh.map((t) => ({ id: t.id, at, status: "pending" }));
    this.ctx.store.updateState((s) => ({ ...s, changes: [...(s.changes ?? []), ...added] }));
    for (const task of fresh) {
      this.emit("change.received", { changeId: task.id, text: changeText(task).slice(0, 200) });
      try {
        (this.opts.onTaken ?? ((t) => markMergedIntoRun(this.ctx.store.target, t.id, this.ctx.store.runId)))(
          task,
        );
      } catch {
        // the task list is the server's; a task it does not know is fine
      }
    }
    return added;
  }

  /** Changes waiting to be absorbed or planned, oldest first (reads the inbox first). */
  pending(): { record: ChangeRecord; task: InboxTask; n: number }[] {
    this.receive();
    const records = this.records();
    return records.flatMap((record, i) => {
      if (record.status !== "pending") return [];
      const task = this.task(record.id);
      return task ? [{ record, task, n: i + 1 }] : [];
    });
  }

  reject(id: string, reason: string): void {
    this.patch(id, { status: "rejected", reason });
    this.emit("change.rejected", { changeId: id, reason });
  }

  rejectPending(reason: string): number {
    const list = this.pending();
    for (const { record } of list) this.reject(record.id, reason);
    return list.length;
  }

  /** Before the spec: append pending changes to PROBLEM.md. Returns how many were absorbed. */
  absorb(): number {
    const list = this.pending();
    if (list.length === 0) return 0;
    appendProblem(
      this.ctx,
      list.map((p) => changeText(p.task)),
    );
    for (const { record } of list) this.patch(record.id, { status: "absorbed" });
    return list.length;
  }

  private phaseReason(): string | undefined {
    const now = this.opts.phase?.() ?? "normal";
    if (now === "freeze") return "freeze: the run clock froze, no new cards start";
    if (now === "focus") return "focus: only fixes for failing sealed tests start now";
    return undefined;
  }

  /** Plan every pending change, one after another. Never throws; returns the cards of planned changes. */
  async planPending(): Promise<Card[]> {
    const out: Card[] = [];
    for (;;) {
      const next = this.pending()[0];
      if (!next) return out;
      const { record, task, n } = next;
      const why = this.phaseReason() ?? (this.opts.planner ? undefined : "no change planner in this line");
      if (why !== undefined || !this.opts.planner) {
        this.reject(record.id, why ?? "no change planner");
        continue;
      }
      this.patch(record.id, { status: "planning" });
      try {
        const planned = await this.opts.planner(this.ctx, { id: record.id, text: changeText(task), n });
        if (planned.cards.length === 0) throw new Error("the planner returned no cards");
        this.patch(record.id, {
          status: "planned",
          criteria: planned.criteria,
          cards: planned.cards.map((c) => c.id),
          ...(planned.warnings && planned.warnings.length > 0 ? { warnings: planned.warnings } : {}),
        });
        this.emit("change.planned", {
          changeId: record.id,
          criteria: planned.criteria,
          cards: planned.cards.map((c) => c.id),
        });
        out.push(...planned.cards);
      } catch (error) {
        this.reject(
          record.id,
          `failed to plan: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500),
        );
      }
    }
  }

  /** For the build queue: start planning in the background and hand over the cards planned so far. */
  poll(): Card[] {
    if (this.inFlight === undefined && this.pending().length > 0) {
      this.inFlight = this.planPending()
        .then((cards) => {
          this.buffer.push(...cards);
        })
        .finally(() => {
          this.inFlight = undefined;
        });
    }
    const cards = this.buffer;
    this.buffer = [];
    return cards;
  }

  /** True while a change is planning, waiting, or its cards are not handed over yet. */
  busy(): boolean {
    return this.inFlight !== undefined || this.buffer.length > 0 || this.pending().length > 0;
  }

  /** Wait for any background planning, plan what is left, and return every card not handed over yet. */
  async drain(): Promise<Card[]> {
    await this.inFlight;
    const cards = [...this.buffer, ...(await this.planPending())];
    this.buffer = [];
    return cards;
  }
}

/** Append change texts to PROBLEM.md, so the problem stays the verbatim source of every criterion. */
export function appendProblem(ctx: RunContext, texts: readonly string[]): void {
  const file = path.join(ctx.store.dir, PROBLEM_FILE);
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  const sep = current === "" ? "" : current.endsWith("\n") ? "\n" : "\n\n";
  ctx.store.writeText(PROBLEM_FILE, `${current}${sep}${texts.map((t) => t.trim()).join("\n\n")}\n`);
}

/** `C-1` → `CR2-C-1`; dependencies inside the plan follow, dependencies outside it are dropped. */
export function prefixCards(cards: readonly Card[], n: number): Card[] {
  const prefix = `CR${String(n)}-`;
  const ids = new Set(cards.map((c) => c.id));
  return cards.map((c) => ({
    ...c,
    id: `${prefix}${c.id}`,
    dependsOn: c.dependsOn.filter((d) => ids.has(d)).map((d) => `${prefix}${d}`),
  }));
}

export interface ChangePlannerDeps {
  router: Router;
}

/**
 * The production planner: amend SPEC.md, plan the new criteria alone (no setup card, one re-plan on hard
 * problems), prefix the cards. SPEC.md and PROBLEM.md are only written once the plan is good.
 */
export function createChangePlanner(deps: ChangePlannerDeps): ChangePlanner {
  return async (ctx, change) => {
    const agent = { router: deps.router, store: ctx.store };
    const spec = parseSpecMd(readFileSync(path.join(ctx.store.dir, "SPEC.md"), "utf8"));
    const amended = await amendSpec(agent, spec, change.text);
    const only = { ...amended.spec, criteria: amended.added };
    const services = resolveServices(ctx.config);
    const view = repoView(ctx.store.target);
    // The run's setup card (if any) is planned already: never plan another.
    const sunset =
      services.sunset === "on" ? { ...loadSunsetInfo(ctx.store.target), notInstalled: false } : undefined;
    const check: CheckOptions = {
      budgetTokens: Math.floor(deps.router.poolContext("code-S") * CARD_BUDGET_SHARE),
      fileTokens: (file) => {
        const size = view.size(file);
        return size === undefined ? undefined : Math.ceil(size / 4);
      },
      services,
      setupNeeded: false,
    };
    let problems: PlanProblem[] = [];
    let cards: Card[] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const planned = await planCards(agent, only, view, {
        services,
        sunset,
        ...(attempt > 1 ? { problems } : {}),
      });
      cards = planned.cards.filter((c) => c.kind !== "setup");
      problems = hardProblems([...planned.problems, ...checkPlan(cards, only, check)]);
      if (problems.length === 0) break;
    }
    if (problems.length > 0) throw new Error(`the plan has problems: ${problemLines(problems).join(" ")}`);
    ctx.store.writeText("SPEC.md", renderSpecMd(amended.spec));
    appendProblem(ctx, [change.text]);
    return {
      criteria: amended.added.map((c) => c.id),
      cards: prefixCards(cards, change.n),
      warnings: [NO_SEALED_TESTS_WARNING],
    };
  };
}
