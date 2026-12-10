# M08 Sealed tests and integration: TESTS

These tests come from §1 idea 2, §2 stations 2 and 6, §4 and the §9 Fri AM row. They are written before the code. The fixture problem is `test/fixtures/problems/items-filter.md` (add a `?q=` filter to `GET /api/items` and a search box on the page), run against the M00 sample app.

| ID | Asserts | Level | File |
|---|---|---|---|
| M08.T01 | The test author is picked from `think-M` with a family different from every `code-S` model; with a config where all think-M models share a coder family, the station fails with "no test-author family distinct from coder" | unit | `src/agents/test-author/station.test.ts` |
| M08.T02 | The test author's prompt contains `SPEC.md` and the public contracts only; it contains no diff, no file under `src/` of the target beyond the contract excerpts, and nothing from `var/worktrees/` | unit | `src/agents/test-author/station.test.ts` |
| M08.T03 | `writeVault` puts files under `var/vault/<runId>/`, never under the target repo, and writes `manifest.json` with sha256 and criterion IDs per file | integration | `src/gates/sealed-tests.test.ts` |
| M08.T04 | `verifyVault` fails when a vault file's content no longer matches its manifest hash | unit | `src/gates/sealed-tests.test.ts` |
| M08.T05 | `assertRed` keeps a test that fails on an assertion against the base commit, drops one that passes (logged "proves nothing") and reports one with an import error as `broken` | integration | `src/gates/sealed-tests.test.ts` |
| M08.T06 | After the red check, a criterion left with no sealed test triggers a second author call for that criterion only, at most 2 rounds | unit | `src/agents/test-author/station.test.ts` |
| M08.T07 | When `SPEC.md` marks sign-in as touched, the 7 login tests from M05 are in the vault with `source: "login"` | integration | `src/gates/sealed-tests.test.ts` |
| M08.T08 | `integrationStation` runs in a copy under `var/integration/<runId>/`; the target worktree is unchanged afterwards (`git status` clean, no `.sealed/` dir) and the copy is deleted | integration | `src/orchestrator/integration.test.ts` |
| M08.T09 | Integration fails with `counts.now < counts.baseline` when a regression test was deleted on the branch | integration | `src/orchestrator/integration.test.ts` |
| M08.T10 | `Failure.message` contains the assertion message and is masked and truncated; it contains no line of the sealed test's source (checked by searching for every vault file's non-trivial lines) | integration | `src/orchestrator/integration.test.ts` |
| M08.T11 | Failures are handed to `fixer.fromFailures` and the resulting cards are `kind: "fix"` with the failure's criterion IDs; no card field contains vault paths or test source | unit | `src/orchestrator/integration.test.ts` |
| M08.T12 | **§9 done-when:** on the fixture problem, with fake-LLM responses, the sealed tests run red on the base commit and green after a hand-applied correct implementation | integration | `test/m08/red-green.test.ts` |
| M08.T13 | **live:** the real test author, on a free model, writes tests for the fixture problem that pass the red check and cover every criterion | live | `test/live/test-author.live.test.ts` |
