# M12 Release: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M12.01 Merge gate: checks exist and ran
- [x] Status
  > Built while M10/M11 were in progress; M12 does not depend on them. `state.json.gates` gained an optional `tests` count (M01 schema, additive). At the time nothing wrote check results, so `release/checks.ts` `recordCheck` was the stub interface. Integrated: M14's line writes `integration` and `acceptance` to `state.gates` itself and passes `required: ["integration", "acceptance"]` to the merge gate; per-card gate names are not recorded run-wide and `recordCheck` is used only by tests. Required checks are the registry's names (services on) plus `integration`; `run-checks` and `integration` must report tests.
- **Files:** `src/release/merge-gate.ts`, `src/release/merge-gate.test.ts`
- **Tests:** M12.T01, M12.T03, M12.T04
- **Steps:**
  1. Read the required check names from the M03 gate registry and the M08 integration results.
  2. Compare them with `state.json.gates`. Fail on any missing result, any result with 0 tests, or a test count below `baseline.json`.
- **Done when:** M12.T01, M12.T03 and M12.T04 pass.

### M12.02 Merge gate: trail, tests-required, parked cards
- [x] Status
  > `RUN_REPORT.md` is a placeholder file in M12's tests (`test/support/release-fixture.ts`); in the line, M14 preflight writes it with M13's `RUN_REPORT_FILE` and M13's `writeRunReport` fills it at the end. gitleaks runs over `diffBetween(base, tip)` (new helper in `orchestrator/git.ts`). Card commits are matched by the build loop's `<cardId>: <title>` subject.
- **Files:** `src/release/merge-gate.ts`, tests
- **Tests:** M12.T02, M12.T05, M12.T06
- **Steps:**
  1. Assert that `events.db`, `cost.jsonl` and `RUN_REPORT.md` exist in the run folder.
  2. For each card commit, check that a commit changing source also changes tests.
  3. Run gitleaks across the whole branch diff.
  4. Check that no parked card's commit is reachable from the branch head.
- **Done when:** M12.T02, M12.T05 and M12.T06 pass.

### M12.03 Release target and process control
- [x] Status
  > Uses `node:child_process` like M03/M04 instead of `execa` (not a dependency). `ReleaseTarget` and the preview settings live in `factory.config.yaml` under `release.*`. Tested by M12.T11 in `src/release/process.test.ts`.
- **Files:** `src/release/types.ts`, `src/release/process.ts`
- **Tests:** M12.T11 (part)
- **Steps:**
  1. Define `ReleaseTarget` as config, with `local-preview` as the default.
  2. Start processes with `execa` and write a pid file under `<run>/release/`.
  3. Write `stop()`, which kills only the recorded pid.
  4. Check that the preview port is free before starting.
- **Done when:** a started preview can be stopped and the pid file is removed.

### M12.04 Smoke tests
- [x] Status
  > Built before M09: `keyJourneys` reads backticked journey paths under a "Key journeys" heading in `rules/coditas/JOURNEYS.md`, plus `release.journeys` from config. M09 has landed and the file exists, but it holds rule card JOURNEY-01 and no "Key journeys" section, so only `release.journeys` contributes. Open: agree a format or add the section.
- **Files:** `src/release/smoke.ts`, `src/release/smoke.test.ts`
- **Tests:** M12.T09
- **Steps:** Check the health route, then that each key page returns 200. Then run the key journeys from `rules/coditas/JOURNEYS.md` with `runHarness({ baseUrl: previewUrl, journeys, journeysOnly: true })`.
- **Done when:** M12.T09 passes.

### M12.05 Deploy station and promotion
- [x] Status
  > The preview is built in a release worktree at `var/release/<runId>/preview`. With `potato: stub` the deploy needs the M05 stub's settings passed in (`potatoStub`). Open: `defaultLine` does not pass them yet, so a stub-mode deploy asks a missing-secret question.
- **Files:** `src/release/deploy.ts`, `src/release/deploy.test.ts`
- **Tests:** M12.T07, M12.T08, M12.T16
- **Steps:**
  1. Tag `factory/good/<runId>/0` at the baseline if it doesn't exist.
  2. Run the target's own `build` script and start it on the preview.
  3. Point it at non-production Potato.
  4. Run `smoke`. If it passes, promote and tag `factory/good/<runId>/<n+1>`.
  5. Emit `deploy.*` events.
- **Done when:** M12.T07, M12.T08 and M12.T16 pass.

### M12.06 Rollback
- [x] Status
  > The fix card goes through `fixer.fromFailures` with SPEC.md; with no SPEC.md the rollback still happens and a `deploy.no_fix_card` event is emitted.
- **Files:** `src/release/rollback.ts`, `src/release/rollback.test.ts`
- **Tests:** M12.T10, M12.T11
- **Steps:**
  1. Stop the preview.
  2. Check out the last `factory/good/*` tag into the release worktree, rebuild and restart.
  3. Pass the failure output to `fixer.fromFailures` and queue the fix card.
  4. Emit `deploy.rolled_back`.
- **Done when:** M12.T10 (the §9 "deliberately broken deploy rolls itself back") and M12.T11 pass.

### M12.07 (cut-6) Watch station
- [x] Status
  > The triage note comes from the fast pool, with the raw first lines as a fallback when no model answers. A log line counts as a 5xx when it has a 5xx code and an HTTP word.
- **Files:** `src/release/watch.ts`, `src/release/watch.test.ts`
- **Tests:** M12.T12, M12.T13, M12.T14
- **Steps:**
  1. Poll health every 10 seconds and tail the app log for the window (default 3 minutes, from config).
  2. A 5xx or failed health check triggers `rollback`, with a failure note triaged by the fast pool.
  3. Add the config switch `release.watch.enabled`.
- **Done when:** M12.T12, M12.T13 and M12.T14 pass.

### M12.08 Docker build secret
- [x] Status
  > The Docker daemon was not running on the build machine, so the image half of M12.T15 is skipped there; the command and env half runs.
- **Files:** `src/release/docker.ts`, `src/release/docker.test.ts`, `test/fixtures/docker/Dockerfile`
- **Tests:** M12.T15
- **Steps:**
  1. Write the `docker` `ReleaseTarget` adapter: `docker build --secret id=npm,env=NPM_THERIXAI_PASSWORD`.
  2. The fixture Dockerfile reads `/run/secrets/npm` in `npm-login`.
- **Done when:** M12.T15 passes, or is skipped with a reason when Docker isn't installed.

### M12.09 Register the stations
- [x] Status
- **Files:** `src/release/index.ts`
- **Steps:** Export `mergeGate`, `deployStation` and `watchStation` for M14 to wire in after acceptance. A failure in any of them returns `{ ok: false }` and queues the fix card; it never commits [S11].
- **Done when:** M14 can import the three stations. There is no new test; they are covered by M14's end-to-end test.

### Fallback notes (services off)

- **M12.05** (deploy: the non-production Potato settings step) is skipped when `potato` is `off`. **M12.08** (Docker adapter) passes the `npm` build secret only when `sunset` is `on`.
