# M13 Status and dashboard: integration log

M13 was built before M11, M12 and M14 merged, against stubs marked `STUB(<module>)`. All are now
replaced; no `STUB(` marker remains in `src/status/`.

| Former stub | Where | Now |
|---|---|---|
| `REVIEW_NOTES_FILE = "review/notes.jsonl"` | `src/status/trail.ts` | `= NOTES_FILE` imported from M11 `src/agents/reviewers/fix-cards.ts` |
| `ROLLBACK_EVENT_TYPES` (guessed names) | `src/status/trail.ts` | `["deploy.rolled_back"]`, the event M12's `rollback.ts` appends |
| `ServicesFile` / `readServices` (`logs/services.json`) | `src/status/trail.ts` | `SERVICES_FILE` exported here; M14 preflight writes M01's `Services` to it |
| `spawnReporter` / `maybeStartDashboard` not called | `src/status/reporter.ts`, `server.ts` | Called by `BINARY_DEPS` in `src/cli.ts` |
| `writeRunReport` not called | `src/status/run-report.ts` | Called by the `watch` station (`line.ts`) and the CLI; preflight seeds `RUN_REPORT.md` for M12's merge gate |

## Notes

- `test/fixtures/runs/sample/` keeps its events as `events.json`; `test/support/run-fixture.ts` seeds
  `events.db` from it at test time, so no binary SQLite file lives in git.
- The card loop emits gate events as `card.gate.pass` / `card.gate.fail` (prefixed by `emit`); the
  snapshot accepts both those and the bare `gate.pass` / `gate.fail` named in the plan.
- Config gained `team` (the status header) and `dashboard.port` / `dashboard.intervalSeconds`
  next to the existing `dashboard.enabled`.
