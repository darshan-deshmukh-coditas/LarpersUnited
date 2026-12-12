# Change intake (mid-run tasks) — progress notes

## Done
- src/core/schemas.ts: `ChangeRecordSchema` {id, at, status pending|absorbed|planning|planned|rejected, criteria?, cards?, reason?, warnings?}; `RunState.changes?`.
- src/agents/spec.ts: `amendSpec(ctx, spec, text)` -> {spec, added, model}; verbatim check, one re-ask, sentence fallback; AC numbering continues.
- src/orchestrator/changes.ts: `ChangeIntake` (receive/pending/absorb/reject/rejectPending/planPending/poll/busy/drain), `createChangePlanner`, `prefixCards` (CR<n>-), `appendProblem`. Events change.received / change.planned / change.rejected.
- src/orchestrator/queue.ts: `QueueOptions.intake {poll, busy}`; polled each pass; queue waits while busy; event `queue.added`.
- src/orchestrator/stations.ts: intake per run; specify absorbs; build queue polls; test/review/deploy/watch wrapped in `withChanges` (own cap, logs/change-loops.json, default 5); `LineDeps.planChange`, `maxChangeLoops`.

## Left
- close parens of withChanges stations, wire planChange in line.ts, tests (changes.test.ts, queue), tsc.

## Tests
- not run yet
