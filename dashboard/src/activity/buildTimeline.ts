// Groups a card's (or a run's) raw events into the Activity timeline (Multica's process blocks):
// agent cards with content, small handoff rows between agents, and "N routine events" folds.
// Failures are never folded. Pure: no React, no fetching, so it is unit tested on its own.
import type { CardDetail, FactoryEvent } from "../api";

type Data = Record<string, unknown>;
export type Review = CardDetail["reviews"][number];

/** One gate result as a ✓/✗ pill on the commit card. */
export type GatePill = { label: string; ok: boolean };

export type TimelineItem =
  | { kind: "spec"; event: FactoryEvent; criteria: number; questions: number }
  | { kind: "plan"; event: FactoryEvent; steps: string[]; cards: number; warnings: string[] }
  | { kind: "commit"; event: FactoryEvent; sha: string; attempts: number; gates: GatePill[] }
  | { kind: "review"; review: Review }
  | { kind: "failure"; event: FactoryEvent; actor: string; output?: string }
  | { kind: "handoff"; from: string; to: string; ts: string }
  | { kind: "event"; event: FactoryEvent; actor: string }
  | { kind: "routine"; events: FactoryEvent[] };

/** Events that only say "the line moved on": shown inline when 1–2 in a row, folded when 3 or more. */
const ROUTINE = new Set([
  "station.start",
  "station.end",
  "queue.start",
  "card.start",
  "card.rung",
  "card.attempt",
  "card.gate.pass",
  "gate.pass",
  "card.note",
  "card.reset",
  "preflight.step",
  "model.start",
  "model.call",
  "model.429",
  "harness.start",
  "harness.finding",
  "sealed.waiting_model",
  "review.waiting_budget",
  "review.finding_dropped",
  "github.sync",
]);

const FAIL_WORDS =
  /(fail|failed|error|refused|parked|stuck|rejected|blocked|broken|down|rolled_back|problem|app-failed|schema_invalid|next_after_invalid)$/;

const data = (e: FactoryEvent): Data =>
  e.data !== null && typeof e.data === "object" ? (e.data as Data) : {};
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strs = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .map((x) =>
          typeof x === "string"
            ? x
            : x && typeof x === "object" && typeof (x as Data).title === "string"
              ? String((x as Data).title)
              : "",
        )
        .filter((s) => s.trim() !== "")
    : [];

export function isFailure(e: FactoryEvent): boolean {
  if (e.type === "station.end") return data(e).ok === false;
  if (e.type === "deploy.smoke") return data(e).ok === false;
  return FAIL_WORDS.test(e.type);
}

export function isRoutine(e: FactoryEvent): boolean {
  return ROUTINE.has(e.type) && !isFailure(e);
}

/** Who did it, in words: the agent's name on the row. */
export function actorOf(e: FactoryEvent): string {
  const t = e.type;
  if (t.startsWith("spec.") || t === "question.asked" || t === "question.auto_answered") return "Spec Agent";
  if (t.startsWith("plan.") || t.startsWith("change.")) return "Plan Agent";
  if (t.startsWith("sealed.") || t.startsWith("integration.")) return "Test Agent";
  if (t.includes("gate")) return "Gate";
  if (t.startsWith("review") || t.startsWith("acceptance") || t.startsWith("harness.")) return "Review Agent";
  if (t.startsWith("card.") || t === "fix.created") return "Coder Agent";
  if (t.startsWith("github.")) return "GitHub";
  if (t.startsWith("deploy.") || t.startsWith("watch.")) return "Deploy Agent";
  if (t.startsWith("model.")) return "Model call";
  if (t === "question.answered") return "You";
  return "Factory";
}

const AGENTS = new Set([
  "Spec Agent",
  "Plan Agent",
  "Test Agent",
  "Coder Agent",
  "Review Agent",
  "Deploy Agent",
]);

/** Gate name (and run-checks step) to the pills a person reads: tests, lint, types, secrets. */
function pillsFor(e: FactoryEvent): GatePill[] {
  const d = data(e);
  const ok = e.type.endsWith("pass");
  const gate = typeof d.gate === "string" ? d.gate : "gate";
  const headline = typeof d.headline === "string" ? d.headline : "";
  if (gate === "run-checks") {
    if (ok)
      return [
        { label: "types", ok },
        { label: "lint", ok },
        { label: "tests", ok },
      ];
    const step = /run-checks: (\w+) failed/.exec(headline)?.[1] ?? "";
    if (step === "typecheck") return [{ label: "types", ok: false }];
    if (step === "lint")
      return [
        { label: "types", ok: true },
        { label: "lint", ok: false },
      ];
    return [
      { label: "types", ok: true },
      { label: "lint", ok: true },
      { label: "tests", ok: false },
    ];
  }
  if (gate === "gitleaks") return [{ label: "secrets", ok }];
  return [{ label: gate, ok }];
}

/** For a failed check: the test counts and the first output line, so a person sees why. */
function outputOf(e: FactoryEvent): string | undefined {
  const d = data(e);
  const parts: string[] = [];
  if (num(d.total) > 0) parts.push(`${String(num(d.passing))} of ${String(num(d.total))} tests passing`);
  const failed = strs(d.failedTests);
  if (failed.length > 0) parts.push(...failed.slice(0, 6).map((t) => `✗ ${t}`));
  for (const key of ["output", "tail", "log"]) {
    if (typeof d[key] === "string" && d[key].trim() !== "") parts.push(d[key].trim());
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}

export function buildTimeline(events: FactoryEvent[], reviews: Review[] = []): TimelineItem[] {
  const out: TimelineItem[] = [];
  let routine: FactoryEvent[] = [];
  let gates = new Map<string, GatePill>();
  let lastAgent: string | undefined;
  let reviewsPlaced = reviews.length === 0;
  // plan.warnings is written just before plan.written: hold it and show it on the plan card.
  let warnings: string[] = [];

  const flush = () => {
    if (routine.length >= 3) out.push({ kind: "routine", events: routine });
    else for (const e of routine) out.push({ kind: "event", event: e, actor: actorOf(e) });
    routine = [];
  };
  const handoff = (to: string, ts: string) => {
    if (!AGENTS.has(to)) return;
    if (lastAgent !== undefined && lastAgent !== to) out.push({ kind: "handoff", from: lastAgent, to, ts });
    lastAgent = to;
  };
  const placeReviews = (ts: string) => {
    if (reviewsPlaced) return;
    reviewsPlaced = true;
    handoff("Review Agent", ts);
    for (const review of reviews) out.push({ kind: "review", review });
  };

  for (const e of events) {
    const d = data(e);
    if (e.type === "card.attempt") gates = new Map();
    if (e.type.endsWith("gate.pass") || e.type.endsWith("gate.fail")) {
      for (const p of pillsFor(e)) gates.set(p.label, p);
    }
    if (isRoutine(e)) {
      routine.push(e);
      continue;
    }
    flush();
    const actor = actorOf(e);
    if (e.type === "card.committed") {
      placeReviews(e.ts);
      handoff("Coder Agent", e.ts);
      out.push({
        kind: "commit",
        event: e,
        sha: String(d.commit ?? d.sha ?? ""),
        attempts: num(d.attempts) || 1,
        gates: [...gates.values()],
      });
      continue;
    }
    handoff(actor, e.ts);
    if (isFailure(e)) {
      const output = outputOf(e);
      out.push({ kind: "failure", event: e, actor, ...(output === undefined ? {} : { output }) });
    } else if (e.type === "spec.written") {
      out.push({ kind: "spec", event: e, criteria: num(d.criteria), questions: num(d.questions) });
    } else if (e.type === "plan.written") {
      const steps = strs(d.cards).length > 0 ? strs(d.cards) : strs(d.titles);
      out.push({
        kind: "plan",
        event: e,
        steps,
        cards: Array.isArray(d.cards) ? d.cards.length : num(d.cards),
        warnings,
      });
      warnings = [];
    } else if (e.type === "plan.warnings" && events.some((x) => x.type === "plan.written" && x.ts >= e.ts)) {
      warnings.push(...strs(d.problems));
    } else {
      out.push({ kind: "event", event: e, actor });
    }
  }
  flush();
  placeReviews(events.at(-1)?.ts ?? "");
  return out;
}
