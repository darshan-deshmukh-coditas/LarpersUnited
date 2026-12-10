# M13 Status and dashboard: PLAN

## Goal

Make the factory report on itself, honestly and in the same shape as every other team [S20]:
- a separate reporter process writes the 6-line status block every 3 minutes;
- the run report and cost log make up the trail;
- a read-only dashboard serves as the "control screen" (judging criterion 8).

No number comes from a model.

## Spec references

- §6 Status and dashboard: the event log, the status block, "same shape for every team", "written by the factory; if it stops, that shows", "honest numbers", one template file, the dashboard panels
- [S4] station words: understand, specify, plan, build, test, review, deploy, watch
- [S20] status every few minutes, same shape, written by the factory
- §0 rules table: "Leave a trail" (commits, logs and cost for every run) [S19]; "Status every few minutes" [S20]
- §4 router point 5 (tokens and wall-clock per model and per station); §0 criterion 7 "Cost and time" [S18]
- §5 parked cards are listed as "not done" in the run report
- §9 Fri night: "status reporter + dashboard + run report". Done when "a status block in the exact shape appears every 3 min; killing the orchestrator shows up as 'no progress'"
- §9 cut list: dashboard (keep `status.md`)

## Depends on

- M01 (`events.openReadOnly`, `RunStore`, `state.json`)
- M02 (`<run>/cost.jsonl` usage records)

## Scope

**In**
- **`templates/status.md`:** the one template file holding the exact six labels from §6.
- **`src/status/snapshot.ts`:** builds a `StatusSnapshot` from files and the database only:
  - task N of M and the current card title come from `state.json`;
  - the station word comes from the last `station.start` event;
  - the tests line comes from the last real test-run event (M03 `gate.pass` / `gate.fail` (run-checks, with `{ passing, total }`) / M08 `integration.result`);
  - the commit count comes from `git rev-list --count <base>..HEAD` on the run branch;
  - cost comes from summing `cost.jsonl`;
  - "stuck on" comes from open questions, parked cards or staleness.
- **`src/status/render.ts`:** `renderStatus(snapshot)` fills the template. Extra detail goes below a `---` line: sealed vs regression tests, tokens and calls per model, minutes per station.
- **`src/status/reporter.ts`:** its own process (`node dist/status/reporter.js <target> <runId>`). Every 3 minutes it writes `<run>/status.md` and prints the block. If no event arrived in 4 minutes, it writes `stuck on: no progress for N min (last: <station>)` instead of repeating the last good block. The orchestrator spawns it detached at `run` and `resume`, and the reporter keeps a pid file.
- **`factory status [runId]`:** prints the same `renderStatus` output, replacing M01's raw dump.
- **`src/status/run-report.ts`:** `writeRunReport(run)` writes `RUN_REPORT.md` with:
  - each criterion: done, or "not done" for parked or uncovered ones, with the reason;
  - each card: model, attempts and commit;
  - tests before and after;
  - tokens, calls and minutes per model and per station;
  - total cost; human questions and answers; rollbacks; reviewer minor notes.
- **`dashboard/`** (**cut-3**): Vite + React, read-only, served by the orchestrator on `localhost:4317`, with:
  - a pipeline lane showing which station each card is in;
  - a live log tail;
  - per-model calls, 429s and remaining daily budget;
  - a test trend;
  - open human questions (read-only; answering stays in the CLI);
  - a cost table.

  The orchestrator serves `/api/snapshot`, `/api/events?since=` and `/api/models` from read-only database connections.

**Out**
- Answering questions from the dashboard. Hands off means the CLI's `answer` is the only input [S19].
- Writing events. Every station does that, through M01.

## Design

```ts
// src/status/snapshot.ts
type StatusSnapshot = {
  team: string; time: string;               // HH:MM local
  task: { index: number; total: number; title: string };
  station: StationName;                     // [S4] word
  tests: { passing: number; total: number; source: "gate" | "integration" | "none" };
  commits: number; costUsd: number;
  stuckOn: string;                          // "nothing" | question text | "no progress for N min (last: <station>)"
  detail: { sealed?: { passing: number; total: number }; regression?: { passing: number; total: number };
            perModel: { model: string; calls: number; tokens: number; r429: number; budgetLeft?: number }[];
            minutesPerStation: Record<StationName, number> }
}
buildSnapshot(target, runId, now): StatusSnapshot
renderStatus(s: StatusSnapshot): string
writeRunReport(run: RunStore): Promise<void>
```

The status block shape (from §6, kept in `templates/status.md`):

```
# status · team <name> · 14:45
task:      3 of 7 · RTK endpoint for risk filters
station:   review
tests:     14 of 16 passing
commits:   23 so far
cost:      $0.00 so far
stuck on:  nothing
```

## Done when

- A status block in the exact shape appears every 3 minutes (§9 Fri night). The test runs the reporter with a shortened interval and checks the timestamps and the shape.
- Killing the orchestrator shows up as "no progress" (§9 Fri night). After 4 minutes with no events, `status.md` says `stuck on: no progress for N min (last: <station>)`.
- Every number in the block traces to a file, the database or git, never a model. A test with the router stubbed to throw still renders.
- `RUN_REPORT.md` lists parked cards' criteria as "not done", and shows tokens, calls and minutes per model and per station [S18 #7].
- With cut-3 applied, `status.md` and `factory status` still work with no dashboard built.
- The dashboard shows all six panels from §6 and never writes to the run folder.

## Risks

- **The status format may change on the day** (the slide is a draft [S20]). Only `templates/status.md` changes, because `renderStatus` reads the labels from it.
- **SQLite locks** between the orchestrator and the readers. WAL plus read-only connections avoid writer blocking (M01).
- **Cost is $0.00** on free models. The router still logs tokens and minutes, which are what get judged.

## Fallback when a service is off

The status reporter and `RUN_REPORT.md` read `<run>/logs/services.json` (written by preflight, M14). The report header lists each service as full/stub/on/off with its note, so a left-out service shows as a choice, not an omission. `status.md` shows nothing for a service that is off.
