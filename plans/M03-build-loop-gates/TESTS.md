# M03 Build loop and code gates: TESTS

These tests come from §1 ideas 4, 5 and 8, §2 station 4, §5 and the §9 Thu night "Done when". They are written before the code. Integration tests use the M00 sample app via `tmpRepo`, `fake-llm` and a fake `opencode` shim that applies scripted edits.

| ID | Asserts | Level | File |
|---|---|---|---|
| M03.T01 | `createWorktree` makes `var/worktrees/<runId>/<cardId>` from the run branch head and records `startCommit`. `reset` returns it to that commit with no untracked files | integration | `src/orchestrator/git.test.ts` |
| M03.T02 | `runGates` runs gates in registration order, stops at the first failure and returns that gate's `log` and `evidence`. A gate added with `register` runs too | unit | `src/gates/gate.test.ts` |
| M03.T03 | `scope`: changing a file outside `card.allowedFiles` fails and names the file. Changes inside it, including glob matches, pass (§2 station 4 "write scope") | integration | `src/gates/scope.test.ts` |
| M03.T04 | `protected-paths`: editing an existing test, `eslint.config.*`, `tsconfig*.json`, `.factory/**`, `rules/**` or `AGENTS.md` fails. Creating a new test file inside `allowedFiles` passes (§5 guards) | integration | `src/gates/protected-paths.test.ts` |
| M03.T05 | `no-silencing`: an added `// eslint-disable`, `it.skip(`, `describe.only(`, `@ts-ignore` or `@ts-nocheck` fails the card. The same text already on the base commit doesn't (§5 guards) | integration | `src/gates/no-silencing.test.ts` |
| M03.T06 | `tests-required`: a source change with no test file change fails. A source change with a changed test passes. A drop in test count below the baseline fails (§7b, [S12]) | integration | `src/gates/tests-required.test.ts` |
| M03.T07 | `gitleaks`: a diff that adds a fake AWS key fails with the finding. A clean diff passes (§7b) | integration | `src/gates/gitleaks.test.ts` |
| M03.T08 | `run-checks`: a type error fails at typecheck, a new lint error fails, a failing card test fails. A lint error already in `baseline.json` doesn't fail (§2 station 4, station 0 baseline) | integration | `src/gates/run-checks.test.ts` |
| M03.T09 | `baseline.capture` on the sample app writes `baseline.json` with `commit`, `testCount`, `passing`, `lintCount` and the commands used (§2 station 0) | integration | `src/gates/baseline.test.ts` |
| M03.T10 | A coder `done` envelope with an empty diff fails the attempt with reason `no-diff-after-done` (§1 idea 5, §5 stuck detector) | integration | `src/orchestrator/card-loop.test.ts` |
| M03.T11 | A malformed coder envelope is repaired once in place with no worktree reset. A second failure counts as a failed attempt (§1 idea 4 "format slips") | integration | `src/orchestrator/card-loop.test.ts` |
| M03.T12 | The failure note has at most 5 lines and names the gate, the first error line, the files and the attempt number (§1 idea 4) | unit | `src/orchestrator/failure-note.test.ts` |
| M03.T13 | `ladder.nextRung`: attempt 1 uses the primary model; attempt 2 the same model plus notes; attempt 3 a different family; attempt 4 calls `hooks.replan`; attempt 5 parks (§5 table) | unit | `src/orchestrator/ladder.test.ts` |
| M03.T14 | Stuck detectors: the same failing test 3 times, A→B→A edits of one file, and no card events for 4 minutes (fake clock) each skip to the next rung (§5) | unit | `src/orchestrator/stuck.test.ts` |
| M03.T15 | A card ceiling (tokens, minutes or attempts) reached mid-ladder parks the card (§5 "spend and time ceilings") | unit | `src/orchestrator/ladder.test.ts` |
| M03.T16 | **§9:** a hand-written good card against the sample app goes green and lands one commit on `factory/<runId>`, and the card state is `committed` | integration | `src/orchestrator/card-loop.test.ts` |
| M03.T17 | **§9:** a deliberately broken card (the coder always leaves a type error) climbs all rungs, ends `parked`, and the run branch head is unchanged (§5 "never forward", [S11]) | integration | `src/orchestrator/card-loop.test.ts` |
| M03.T18 | `hooks.review` returning "changes requested" counts as a failed attempt, and its findings become the failure note | integration | `src/orchestrator/card-loop.test.ts` |
| M03.T19 | Two cards land one after the other. The second is rebased on the first, its gates re-run, and the run branch passes typecheck, lint and tests after each merge (§1 idea 8) | integration | `src/orchestrator/card-loop.test.ts` |
| M03.T20 | `land()` is the only call site that commits to the run branch, and it throws if any gate result is `ok: false` (static check + unit test) | unit | `src/orchestrator/card-loop.test.ts` |
| M03.T21 | Every step emits a `card.*` event (`start`, `attempt`, `gate.fail`, `gate.pass`, `note`, `rung`, `committed`, `parked`) with `cardId` and the model | integration | `src/orchestrator/card-loop.test.ts` |
| M03.T22 | With `sunset: off`, the registered gate list has no `sunset-*` gate and a card still passes or fails on the core gates alone | unit | `src/gates/registry.test.ts` |
