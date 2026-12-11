# M14 stubs

M14 wires every station into one line, but M10–M13 were not on `main` when it was built. Each
unfinished dependency has a thin stub that matches the interface in its PLAN (and, where a branch
existed, the real signatures on that branch). Every stub file starts with `STUB(Mnn)` and every
import of one is marked `// STUB(Mnn)`. To swap one out, point the imports at the real module and
delete the stub; `grep -rn "STUB(M1" src test` lists every place.

| Stub | File | Stands in for | Real code (branch, path) | Imported by |
|---|---|---|---|---|
| `buildRepoMap(target)` | `src/orchestrator/stubs/m10-context.ts` | M10 repo map (lists tracked files only) | `m10-context-packer`: `src/context/repo-map.ts` `buildRepoMap(target, options?)` | `preflight.ts` |
| `writeAgentsMd(worktree, baseline)` | same | M10 generated `AGENTS.md` (baseline commands between the factory markers) | `m10-context-packer`: `src/context/agents-md.ts` `writeAgentsMd(worktree, baseline, options?)` | `preflight.ts` |
| `createAcceptanceStation(deps)` | `src/orchestrator/stubs/m11-reviewers.ts` | M11 acceptance reviewer (station `review`); passes unless a test injects gaps; gaps go through `fixer.fromFailures` | `m11-reviewers`: `src/agents/reviewers/acceptance.ts` (`AcceptanceDeps` there also needs `router` and `coderModel`) | `line.ts`, tests |
| `installReviewer({ ui })` | same | M11 `installReviewer(deps)` registering `reviewCard` as `hooks.review`; the stub approves every card and records whether the UI reviewer (cut-2) is on | `m11-reviewers`: `src/agents/reviewers/review-card.ts` | `line.ts` |
| `createMergeGate`, `createDeployStation`, `createWatchStation`, `goodTag` | `src/orchestrator/stubs/m12-release.ts` | M12 merge gate (checks `state.gates`), deploy (tags the run-branch tip `factory/good/<runId>/<n>`, writes `release/deploy.json` as promoted), watch window (clean unless a test injects a rollback) | M12 PLAN design (`mergeGate`, `deployStation`, `watchStation`, `rollback`); branch `claude/m12-stub-development-116b59` had no code yet | `line.ts`, tests |
| `spawnReporter(store)` | `src/orchestrator/stubs/m13-status.ts` | M13 reporter process; the stub runs in-process on an unref'd timer and writes `status.md` | M13 PLAN `src/status/reporter.ts` + `spawnReporter(ctx)`; branch `claude/m13-status-dashboard-4a6886` (being built) | `cli.ts` |
| `startDashboard(store, port)` | same | M13 dashboard on `localhost:4317` (cut-3); the stub serves the snapshot as JSON | M13 PLAN `dashboard/` | `cli.ts` |
| `writeRunReport(store)` | same | M13 `RUN_REPORT.md`: services head, criteria done / not done, cards, questions, cost | M13 PLAN `writeRunReport(run)` | `line.ts`, `cli.ts`, tests |
| `buildSnapshot`, `renderStatus`, `readCards` | same | M13 status snapshot (a cut-down `StatusSnapshot`) | M13 PLAN `src/status/snapshot.ts` | the stub reporter |

Not stubbed: M09 (rules registry) is used by M10 and M11 only, so M14 needs nothing from it
directly. The M03 `hooks.pack` stub (`stubPack`) stays in place until M10's `installPacker` is
called in `line.ts`.

## Swap checklist

1. M10 merges: in `preflight.ts` import `buildRepoMap` and `writeAgentsMd` from `../context/index.js`;
   call `installPacker()` in `defaultLine`.
2. M11 merges: in `line.ts` use the real `createAcceptanceStation({ router, fixer, coderModel })` and
   `installReviewer({ router, store, events, services, config: { ui } })`.
3. M12 merges: in `line.ts` use the real merge gate, deploy and watch stations. They must still hand a
   rollback back as `{ rolledBack: { reason, restoredTag, failures } }` (or adapt `fromRollback` in
   `stations.ts`).
4. M13 merges: in `cli.ts` use the real `spawnReporter` and dashboard; in `line.ts` and `cli.ts` the
   real `writeRunReport`. Keep the "not done" lines for parked criteria (M14.T16).
