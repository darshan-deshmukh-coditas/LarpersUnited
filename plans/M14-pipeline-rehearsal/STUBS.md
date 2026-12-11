# M14 stubs: integration log

M14 was built while M10–M13 were not on `main`, against thin stubs in `src/orchestrator/stubs/`
(marked `STUB(Mnn)`). All four modules have merged (PRs #13, #14, #15, 11 Dec 2026) and the stubs
are deleted. The current wiring is in [docs/FACTORY_GUIDE.md](../../docs/FACTORY_GUIDE.md) §4 "Module wiring".

| Stub (deleted) | Replaced by | Where it is wired |
|---|---|---|
| `stubs/m10-context.ts` `buildRepoMap`, `writeAgentsMd` | M10 `src/context/repo-map.ts`, `src/context/agents-md.ts` | `preflight.ts` |
| M03 `stubPack` as the live `hooks.pack` | M10 `installPacker` (`src/context/index.ts`) | `defaultLine` in `line.ts` |
| `stubs/m11-reviewers.ts` `createAcceptanceStation`, `installReviewer` | M11 `src/agents/reviewers/acceptance.ts`, `review-card.ts` | `line.ts` |
| `stubs/m12-release.ts` merge gate, deploy, watch | M12 `src/release/` (`createMergeGate`, `createDeployStation`, `createWatchStation`) | `line.ts`; rollbacks via `fromRollback` in `stations.ts` |
| `stubs/m13-status.ts` reporter, dashboard, `writeRunReport`, snapshot | M13 `src/status/reporter.ts`, `server.ts` (`maybeStartDashboard`), `run-report.ts`, `snapshot.ts` | `cli.ts` `BINARY_DEPS`, `line.ts`, `preflight.ts` (`RUN_REPORT_FILE`, `SERVICES_FILE`) |

Still a stub in the line: `hooks.replan` (M03's parking stub). M07's `registerReplanHook` exists
but `defaultLine` does not call it. Other open gaps are listed under "Known gaps" in the guide.

Stubs that stay on purpose: M05's local Potato OIDC stub (`services.potato: stub`), the default
hooks in `src/orchestrator/hooks.ts` (M03 unit tests), and `noopStations` (M01 CLI tests).
