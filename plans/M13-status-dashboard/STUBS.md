# M13 Status and dashboard: STUBS

M13 was built before M11, M12 and M14 merged. Each stub below is marked in the code with
`STUB(<module>)` and matches the interface in that module's PLAN.md (and, where the branch exists,
its code). Replace each one when its module merges.

| Stub | Where | Stands in for | Replace with |
|---|---|---|---|
| `REVIEW_NOTES_FILE = "review/notes.jsonl"` and `readReviewNotes` | `src/status/trail.ts` | M11's `NOTES_FILE` and the note shape `{ cardId?, ...Finding }` (branch `m11-reviewers`, `src/agents/reviewers/fix-cards.ts`) | Import `NOTES_FILE` and the `Finding` type from `src/agents/reviewers/` once `m11-reviewers` merges |
| `ROLLBACK_EVENT_TYPES` and `isRollback` | `src/status/trail.ts` | M12's rollback event (`rollback(ctx, reason) -> { restoredTag }`, PLAN only; branch `claude/m12-stub-development-116b59` has no event type yet) | M12's actual event type constant |
| `ServicesFile` and `readServices` (`<run>/logs/services.json`) | `src/status/trail.ts` | M14 preflight writing M01's `Services` to `logs/services.json` | Nothing to change if M14 writes `Services` as planned; otherwise match its shape |
| `spawnReporter(ctx)` and `maybeStartDashboard(ctx)` are not called yet | `src/status/reporter.ts`, `src/status/server.ts` | M14 wiring them into `run` and `resume` | M14 calls both after creating or opening the run |
| `writeRunReport(run)` is not called yet | `src/status/run-report.ts` | M14 calling it at freeze and at the end; M12's merge gate checking the file exists | M14 / M12 call it |

## Notes

- `test/fixtures/runs/sample/` keeps its events as `events.json`; `test/support/run-fixture.ts` seeds
  `events.db` from it at test time, so no binary SQLite file lives in git.
- The card loop emits gate events as `card.gate.pass` / `card.gate.fail` (prefixed by `emit`); the
  snapshot accepts both those and the bare `gate.pass` / `gate.fail` named in the plan.
- Config gained `team` (the status header) and `dashboard.port` / `dashboard.intervalSeconds`
  next to the existing `dashboard.enabled`.
