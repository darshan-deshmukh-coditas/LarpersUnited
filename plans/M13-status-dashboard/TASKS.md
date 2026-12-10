# M13 Status and dashboard: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M13.01 Status template and renderer
- [ ] Status
- **Files:** `templates/status.md`, `src/status/render.ts`, `src/status/render.test.ts`
- **Tests:** M13.T01, M13.T02, M13.T03
- **Steps:**
  1. Write the template with the six labels exactly as §6 shows them, plus a `---` detail section.
  2. Write `renderStatus(snapshot)`, which fills the placeholders and reads the labels from the template file.
- **Done when:** M13.T01–T03 pass.

### M13.02 Snapshot from files, DB and git
- [ ] Status
- **Files:** `src/status/snapshot.ts`, `src/status/snapshot.test.ts`, `test/fixtures/runs/sample/`
- **Tests:** M13.T04, M13.T05, M13.T06, M13.T07
- **Steps:**
  1. Write `buildSnapshot(target, runId, now)`. It reads `state.json`, the last `station.start` event, the last test-run event, `git rev-list --count` and the `cost.jsonl` sum.
  2. Map station names to the [S4] words.
  3. It imports no router code.
- **Done when:** M13.T04–T07 pass.

### M13.03 Staleness
- [ ] Status
- **Files:** `src/status/snapshot.ts`, tests
- **Tests:** M13.T08
- **Steps:** If `now - lastEvent.ts` is 4 minutes or more, set `stuckOn` to `no progress for N min (last: <station>)`.
- **Done when:** M13.T08 passes.

### M13.04 Reporter process
- [ ] Status
- **Files:** `src/status/reporter.ts`, `src/status/reporter.test.ts`
- **Tests:** M13.T09, M13.T10
- **Steps:**
  1. Write a standalone entry that takes the target, run ID and an interval (default 180 s).
  2. On each tick it builds the snapshot, renders it, writes `<run>/status.md` atomically and prints it.
  3. It keeps a pid file.
  4. Write the `spawnReporter(ctx)` helper. It starts the reporter detached and is called by `run` and `resume` (M14 wires it).
- **Done when:** M13.T09 and M13.T10 pass. These are the two §9 Fri night checks.

### M13.05 `factory status`
- [ ] Status
- **Files:** `src/cli.ts`, `src/cli.status.test.ts`
- **Tests:** M13.T11
- **Steps:** Replace M01's raw dump with `renderStatus(buildSnapshot(...))`. With no run ID, use the latest run.
- **Done when:** M13.T11 passes.

### M13.06 Run report
- [ ] Status
- **Files:** `src/status/run-report.ts`, `src/status/run-report.test.ts`
- **Tests:** M13.T12, M13.T13
- **Steps:**
  1. Write `writeRunReport(run)` to produce `<run>/RUN_REPORT.md` with these sections: criteria (done or not done), cards (model, attempts, commit), tests before and after, usage per model and per station (tokens, calls, minutes), cost, questions and answers, rollbacks, reviewer notes.
  2. M14 calls it at freeze and at the end. M12's merge gate checks that it exists.
- **Done when:** M13.T12 and M13.T13 pass.

### M13.07 Dashboard API
- [ ] Status
- **Files:** `src/status/server.ts`, `src/status/server.test.ts`
- **Tests:** M13.T14, M13.T16
- **Steps:**
  1. Write a small HTTP server on `localhost:4317` with GET only: `/api/snapshot`, `/api/events?since=` and `/api/models` (calls, 429s and budget left, from `cost.jsonl` and the router's budget file).
  2. Serve the built `dashboard/dist`.
  3. Add the config switch `dashboard.enabled` for cut-3.
- **Done when:** M13.T14 and M13.T16 pass.

### M13.08 (cut-3) Dashboard app
- [ ] Status
- **Files:** `dashboard/` (Vite + React + TS), `dashboard/src/App.tsx`, `dashboard/src/App.test.tsx`
- **Tests:** M13.T15
- **Steps:**
  1. Build six panels: pipeline lane by station, log tail (polling `/api/events`), model table, test trend, open questions (read-only, showing the `factory answer <id>` command to run), and the cost table.
  2. Poll every 5 seconds.
  3. Add no input that changes the run.
- **Done when:** M13.T15 passes, and the dashboard opens on `localhost:4317` during a fixture run.
