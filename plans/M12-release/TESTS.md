# M12 Release: TESTS

These tests come from §2 stations 8–10, the §0 rules table and §8 Deploy. Integration tests use the sample app (`test/fixtures/sample-app/`) in a temp repo.

| ID | Asserts | Level | File |
|---|---|---|---|
| M12.T01 | Merge gate passes on a run with every required check green, test count ≥ baseline and all trail files present | integration | `src/release/merge-gate.test.ts` |
| M12.T02 | Merge gate fails when `events.db`, `cost.jsonl` or `RUN_REPORT.md` is missing (one case each), and the failure names the file [§0 "Leave a trail", S19] | unit | `src/release/merge-gate.test.ts` |
| M12.T03 | Merge gate fails when a required check has no result this run, or reports 0 tests ("green because deleted") [§2 station 8] | unit | `src/release/merge-gate.test.ts` |
| M12.T04 | Merge gate fails when the total test count drops below `baseline.json` [S8 "Broke nothing"] | unit | `src/release/merge-gate.test.ts` |
| M12.T05 | Merge gate fails when a card commit changes source files with no test files changed [S12] | integration | `src/release/merge-gate.test.ts` |
| M12.T06 | Merge gate fails when a parked card's commit is reachable from the branch head [§5] | integration | `src/release/merge-gate.test.ts` |
| M12.T07 | `deployStation` tags the baseline commit `factory/good/<runId>/0` before the first deploy | integration | `src/release/deploy.test.ts` |
| M12.T08 | `deployStation` builds the sample app, starts it on the preview port, passes `smoke`, promotes it and tags `factory/good/<runId>/1` | integration | `src/release/deploy.test.ts` |
| M12.T09 | `smoke` reports each check by name; a 500 on the health route gives `ok: false` with that check failing | integration | `src/release/smoke.test.ts` |
| M12.T10 | **§9 check:** a deliberately broken build (health returns 500) is not promoted; `rollback` restores the last good tag, the preview serves the old build (health 200), and a fix card is queued | integration | `src/release/rollback.test.ts` |
| M12.T11 | `rollback` stops only the pid the factory started (a second process on another port survives) | integration | `src/release/rollback.test.ts` |
| M12.T12 | Watch: an injected 5xx during the window triggers a rollback and a fix card whose failure note came from the fast pool (fake LLM) [§2 station 10] | integration | `src/release/watch.test.ts` |
| M12.T13 | Watch: a quiet window ends with `ok: true` and a `watch.quiet` event | integration | `src/release/watch.test.ts` |
| M12.T14 | cut-6: with `release.watch.enabled = false`, the pipeline goes from promote to report with no watch events | unit | `src/release/watch.test.ts` |
| M12.T15 | Docker adapter: the build command passes `--secret id=npm` and never `--build-arg NPM_THERIXAI_PASSWORD`; given an image built by a fixture Dockerfile, `docker history` and `docker inspect` env don't contain the password (skipped if Docker is absent) [§8] | integration | `src/release/docker.test.ts` |
| M12.T16 | Deploy uses non-production Potato settings (stub URL or the non-production app); production credentials make it stop with a missing-secret question [AUTH-09] | unit | `src/release/deploy.test.ts` |
| M12.T17 | With `sunset: off` the Docker build is run without the registry secret, and with `potato: off` no Potato settings are injected | integration | `src/release/docker.test.ts` |
