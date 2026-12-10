# M13 Status and dashboard: TESTS

These tests come from §6, [S20] and §9 Fri night. The fixtures are a run folder with a seeded `events.db`, `state.json` and `cost.jsonl` under `test/fixtures/runs/`.

| ID | Asserts | Level | File |
|---|---|---|---|
| M13.T01 | `renderStatus` output matches the §6 block exactly: header line `# status · team <name> · HH:MM`, then the six labels in order (`task:`, `station:`, `tests:`, `commits:`, `cost:`, `stuck on:`) with the template's alignment | unit | `src/status/render.test.ts` |
| M13.T02 | Labels come from `templates/status.md`: changing a label in a temp copy of the template changes the output with no code change [§6 "one file"] | unit | `src/status/render.test.ts` |
| M13.T03 | Extra detail (sealed/regression split, per-model calls and tokens, minutes per station) appears only below a `---` line, never inside the six lines | unit | `src/status/render.test.ts` |
| M13.T04 | `station:` is always one of the eight [S4] words; an internal station name is mapped (e.g. ship → deploy) | unit | `src/status/snapshot.test.ts` |
| M13.T05 | Honest numbers: tests come from the last M03 `gate.pass` / `gate.fail` (run-checks, with `{ passing, total }`) / M08 `integration.result` event; commits from `git rev-list --count`; cost from summing `cost.jsonl` (seeded values give exact expected numbers) [§6] | integration | `src/status/snapshot.test.ts` |
| M13.T06 | The snapshot never calls a model: with the router replaced by one that throws, `buildSnapshot` and `renderStatus` still succeed | unit | `src/status/snapshot.test.ts` |
| M13.T07 | `stuck on:` shows an open human question's text when one is open, and `nothing` otherwise | unit | `src/status/snapshot.test.ts` |
| M13.T08 | Staleness: with the last event 5 minutes old, `stuck on:` reads `no progress for 5 min (last: build)` [§6, S20] | unit | `src/status/snapshot.test.ts` |
| M13.T09 | **§9 check:** the reporter process, run with a 2 s interval, writes `status.md` at least 3 times with increasing timestamps, each in the exact shape | integration | `src/status/reporter.test.ts` |
| M13.T10 | **§9 check:** start a fake orchestrator that appends events, kill it, and advance the clock past 4 minutes; the next `status.md` says `no progress for N min (last: <station>)` | integration | `src/status/reporter.test.ts` |
| M13.T11 | `factory status <runId>` prints the same text as `renderStatus(buildSnapshot(...))` | integration | `src/cli.status.test.ts` |
| M13.T12 | `RUN_REPORT.md` lists every criterion from `SPEC.md` as done or "not done", and a parked card's criteria are "not done" with the parked reason [§5] | integration | `src/status/run-report.test.ts` |
| M13.T13 | `RUN_REPORT.md` has tokens, calls and minutes per model and per station, and total cost, matching `cost.jsonl` [§4, S18 #7] | integration | `src/status/run-report.test.ts` |
| M13.T14 | The dashboard API (`/api/snapshot`, `/api/events?since=`, `/api/models`) returns data from read-only connections; a write attempt through any route is impossible (no POST/PUT routes exist) | integration | `src/status/server.test.ts` |
| M13.T15 | (cut-3) The dashboard renders the six panels: pipeline lane, log tail, per-model calls/429s/budget, test trend, open questions, cost table (Vitest + Testing Library against a fixture snapshot) | unit | `dashboard/src/App.test.tsx` |
| M13.T16 | cut-3: with `dashboard.enabled = false`, `run` starts no server on 4317, and `status.md` is still written | integration | `src/status/server.test.ts` |
