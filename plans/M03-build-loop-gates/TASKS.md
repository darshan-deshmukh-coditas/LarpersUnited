# M03 Build loop and code gates: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M03.01 Git helpers and worktrees
- [ ] Status
- **Files:** `src/orchestrator/git.ts`, `src/orchestrator/git.test.ts`
- **Tests:** M03.T01
- **Steps:**
  1. Write `ensureRunBranch(target, runId)`.
  2. Write `createWorktree(runId, cardId)` → `{ dir, startCommit }`.
  3. Write `diff(dir, startCommit)`, which returns the changed files plus added lines per file.
  4. Write `reset(dir, startCommit)`, which runs `reset --hard` and `clean -fdx`, but keeps `node_modules` through an exclude.
  5. Write `removeWorktree`.
- **Done when:** M03.T01 passes on Windows.

### M03.02 Gate interface and registry
- [ ] Status
- **Files:** `src/gates/gate.ts`, `src/gates/gate.test.ts`
- **Tests:** M03.T02
- **Steps:**
  1. Write the `Gate` and `GateResult` types.
  2. Write `register(gate)` and `runGates(input)`, which runs in order, stops at the first failure, and truncates and masks the logs (M01).
- **Done when:** M03.T02 passes.

### M03.03 Scope and protected-paths gates
- [ ] Status
- **Files:** `src/gates/scope.ts`, `src/gates/protected-paths.ts`, their tests
- **Tests:** M03.T03, M03.T04
- **Steps:**
  1. Write `scope`: glob-match every changed path against `card.allowedFiles` (picomatch).
  2. Write `protected-paths`: keep a list of protected globs, and allow only new test files that sit inside `allowedFiles`.
- **Done when:** M03.T03 and M03.T04 pass.

### M03.04 No-silencing gate
- [ ] Status
- **Files:** `src/gates/no-silencing.ts`, `src/gates/no-silencing.test.ts`
- **Tests:** M03.T05
- **Steps:** scan only the added lines in the diff for the banned patterns.
- **Done when:** M03.T05 passes.

### M03.05 Baseline capture and run-checks gate
- [ ] Status
- **Files:** `src/gates/baseline.ts`, `src/gates/run-checks.ts`, their tests
- **Tests:** M03.T08, M03.T09
- **Steps:**
  1. Find the typecheck, lint and test commands from the target's `package.json` scripts.
  2. Run them on the base commit.
  3. Parse the test count (Vitest/Jest JSON reporter) and lint counts per file (ESLint JSON).
  4. Write `baseline.json`.
  5. Write `run-checks`, which runs typecheck, lint and `card.testCommand`, and compares lint with the baseline per file.
- **Done when:** M03.T08 and M03.T09 pass.

### M03.06 Tests-required and gitleaks gates
- [ ] Status
- **Files:** `src/gates/tests-required.ts`, `src/gates/gitleaks.ts`, their tests
- **Tests:** M03.T06, M03.T07
- **Steps:**
  1. `tests-required`: classify changed files as source or test by glob, and require a test change when source changed. Compare the test count with the baseline.
  2. `gitleaks`: run `gitleaks detect --no-git --source <changed files>` (or `protect --staged`) and parse its JSON report.
- **Done when:** M03.T06 and M03.T07 pass.

### M03.07 Hooks, failure note and coder step
- [ ] Status
- **Files:** `src/orchestrator/hooks.ts`, `src/orchestrator/failure-note.ts`, `src/orchestrator/coder-step.ts`, tests, `test/support/fake-opencode.js` (extends the M02 shim to apply scripted edits)
- **Tests:** M03.T10, M03.T11, M03.T12
- **Steps:**
  1. Add the hooks `pack`, `review` and `replan`, with stubs and setters.
  2. The coder step: pack → `runOpenCode` → `parseEnvelope`. On a format slip, make one repair through the M02 repair path.
  3. Fail on `done` with an empty diff.
  4. Write the 5-line note to `<run>/cards/<id>/notes/<n>.md`.
- **Done when:** M03.T10–T12 pass.

### M03.08 Ladder, stuck detectors and ceilings
- [ ] Status
- **Files:** `src/orchestrator/ladder.ts`, `src/orchestrator/stuck.ts`, their tests
- **Tests:** M03.T13, M03.T14, M03.T15
- **Steps:**
  1. Write `nextRung(state, signal)`, following the §5 table. Rung 3 uses `pick("code-S", { notFamily: family(previousModel) })`.
  2. Write the stuck detectors, fed from the attempt history. The stall detector reads card events with an injectable clock.
  3. Write the ceilings from config (`card.maxTokens`, `card.maxMinutes`, `card.maxAttempts`).
- **Done when:** M03.T13–T15 pass.

### M03.09 `runCard`: land or park
- [ ] Status
- **Files:** `src/orchestrator/card-loop.ts`, `src/orchestrator/card-loop.test.ts`
- **Tests:** M03.T16, M03.T17, M03.T18, M03.T20, M03.T21
- **Steps:**
  1. Wire up the loop: worktree → rung model → coder step → `runGates` → `hooks.review` → `land()`. On failure: note, reset, next rung.
  2. Make `land()` the single commit site, guarded by all gate results being ok and the review being approved.
  3. On park, set `parkedReason` and remove the worktree.
  4. Update `RunState.cards` and emit `card.*` events.
  5. Register the built-in gates in order: scope, protected-paths, no-silencing, gitleaks, run-checks, tests-required.
- **Done when:** M03.T16–T18, M03.T20 and M03.T21 pass. Together they meet the §9 Thu night "Done when".

### M03.10 One-at-a-time merge with re-gating
- [ ] Status
- **Files:** `src/orchestrator/card-loop.ts`, `src/orchestrator/git.ts`, tests
- **Tests:** M03.T19
- **Steps:**
  1. Put `land()` behind a run-wide mutex.
  2. If the run branch moved past `startCommit`, rebase the card commit and re-run `runGates` on the rebased worktree, then fast-forward the run branch.
  3. A conflict or a red re-gate counts as a failed attempt.
- **Done when:** M03.T19 passes.
