# M03 Build loop and code gates: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M03.01 Git helpers and worktrees
- [x] Status
  - Note: Worktrees are detached (`git worktree add --detach`), so no per-card branch can clash with the `factory/<runId>` ref. The target's `node_modules` is linked in (a junction on Windows); `reset` runs `clean -fdx -e node_modules`, and `removeWorktree` unlinks it before deleting so the target's copy is never touched. `diff` runs `git add -A` first so new files count, and returns `{ files: [{ path, status, from?, added: [{ line, text }] }], patch }`. Also `commitAll`, `advanceBranch` (compare-and-swap `update-ref`) and `rebaseOnto`, used by M03.09/10.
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
- [x] Status
  - Note: A `GateRegistry` class (the build loop uses the module-level `gates`; tests make their own). A gate may declare `service: "sunset"`, and `active({ sunset })` leaves it out when Sunset is off (T22). `GateInput` carries `{ worktree, card, baseline, diff, previous, logsDir }`; `previous` lets tests-required read run-checks' counts. A gate that throws counts as a failure. The `baseline.json` schema is in `src/gates/baseline-schema.ts`, with `testsByFile` and `green` added (per-file test counts were decided with the user).
- **Files:** `src/gates/gate.ts`, `src/gates/gate.test.ts`
- **Tests:** M03.T02
- **Steps:**
  1. Write the `Gate` and `GateResult` types.
  2. Write `register(gate)` and `runGates(input)`, which runs in order, stops at the first failure, and truncates and masks the logs (M01).
- **Done when:** M03.T02 passes.

### M03.03 Scope and protected-paths gates
- [x] Status
  - Note: Globs use `picomatch` (`dot: true`), now a direct dependency; the shared path classes (test, protected, source) are in `src/gates/paths.ts`. Scope checks deletions and both sides of a rename. Protected also covers vitest/jest/playwright config, `.eslintrc*`, `.prettierrc*` and `AGENTS.md` at any depth. Editing an existing test fails unless the card names that exact path in `allowedFiles` (a glob isn't enough), so a planner can still allow a deliberate test change. Gate tests share `test/support/gate-fixture.ts` (a real worktree of the sample app with scripted edits).
- **Files:** `src/gates/scope.ts`, `src/gates/protected-paths.ts`, their tests
- **Tests:** M03.T03, M03.T04
- **Steps:**
  1. Write `scope`: glob-match every changed path against `card.allowedFiles` (picomatch).
  2. Write `protected-paths`: keep a list of protected globs, and allow only new test files that sit inside `allowedFiles`.
- **Done when:** M03.T03 and M03.T04 pass.

### M03.04 No-silencing gate
- [x] Status
  - Note: Added lines are only the trigger: for each file the gate counts each pattern before (base commit) and after (index), and fails only when the count went up, so moving an existing `eslint-disable` line passes. Patterns: `eslint-disable` (all forms), `.skip(`, `.only(`, `@ts-ignore`, `@ts-nocheck`. Findings carry file:line citations.
- **Files:** `src/gates/no-silencing.ts`, `src/gates/no-silencing.test.ts`
- **Tests:** M03.T05
- **Steps:** scan only the added lines in the diff for the banned patterns.
- **Done when:** M03.T05 passes.

### M03.05 Baseline capture and run-checks gate
- [x] Status
  - Note: Commands come from the target's scripts (`npm run typecheck`, `npm run lint`, `npm test`; install `npm ci` with a lockfile). Install defaults to `if-missing`, so a linked `node_modules` is never wiped by `npm ci`. ESLint writes `--format json --output-file`, Vitest `--reporter=default --reporter=json --outputFile.json=` (Jest `--json --outputFile`), and paths are normalised for Windows short/long forms. `baseline.json` also has `testsByFile` and `green` (checks red on the base commit don't fail a card). `app.port` is left unset: no reliable way to read it from scripts, so M04/M08 decide. run-checks stops at the first red step and puts `{ passing, total, failed, testsByFile, counted }` in `data`. Command runner and report parsers are in `src/gates/exec.ts`.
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
- [x] Status
  - Note: tests-required compares per test file (decided with the user): for each file the card's run covered, `run-checks` `data.testsByFile[file]` must not fall below `baseline.testsByFile[file]`; when run-checks couldn't count, only the "a test changed" rule applies. gitleaks 8.30.1 was installed with winget (decided with the user). The gate runs `gitleaks dir` on a scratch mirror holding only the added lines at their real line numbers, with `--redact`, and fails closed if the binary is missing. Its tests skip when gitleaks isn't installed.
- **Files:** `src/gates/tests-required.ts`, `src/gates/gitleaks.ts`, their tests
- **Tests:** M03.T06, M03.T07
- **Steps:**
  1. `tests-required`: classify changed files as source or test by glob, and require a test change when source changed. Compare the test count with the baseline.
  2. `gitleaks`: run `gitleaks detect --no-git --source <changed files>` (or `protect --staged`) and parse its JSON report.
- **Done when:** M03.T06 and M03.T07 pass.

### M03.07 Hooks, failure note and coder step
- [x] Status
  - Note: Hooks are a mutable `hooks` object with `setHook`/`resetHooks`; `replan` returns `park`, `widen` (retry with a changed card) or `split` (new cards for M14). The coder prints only `{ status, why, evidence?, payload? }`; the factory fills `agent: "coder"`, `model`, `station`, `cardId` and builds the Envelope, taking the last reply-shaped JSON object in the transcript. The repair uses a new public `Router.repairOutput` (M02's private repair now calls it; behaviour unchanged). OpenCode model names come from a new optional `opencode` provider id in `models.yaml` (`opencode-zen` is `opencode`). Other failure reasons: `timeout`, `coder-exit`, `coder-failed`, `coder-blocked`, `no-fit`. T10/T11 live in `coder-step.test.ts`, where the behaviour is; `test/support/card-fixture.ts` wires a temp repo, run store, fake LLM router and the scripted shim (`FAKE_OPENCODE_SCRIPT`).
- **Files:** `src/orchestrator/hooks.ts`, `src/orchestrator/failure-note.ts`, `src/orchestrator/coder-step.ts`, tests, `test/support/fake-opencode.js` (extends the M02 shim to apply scripted edits)
- **Tests:** M03.T10, M03.T11, M03.T12
- **Steps:**
  1. Add the hooks `pack`, `review` and `replan`, with stubs and setters.
  2. The coder step: pack → `runOpenCode` → `parseEnvelope`. On a format slip, make one repair through the M02 repair path.
  3. Fail on `done` with an empty diff.
  4. Write the 5-line note to `<run>/cards/<id>/notes/<n>.md`.
- **Done when:** M03.T10–T12 pass.

### M03.08 Ladder, stuck detectors and ceilings
- [x] Status
  - Note: Rung 1 is a primary pick; a stuck signal on rung 1 skips rung 2 (jumps to rung 3, a different family), a plain failure moves one rung, and no-fit goes to rung 4. `nextRung(state, signal, deps)` only decides; the loop calls `hooks.replan` and feeds the answer to `afterReplan` (widen allows one more attempt, then park; split parks with the new cards for M14). Ceilings (maxTokens, maxMinutes, maxAttempts) park at any later decision. Detectors live in `stuck.ts`; the stall detector also treats a timed-out session as a stall (the loop sets the session timeout to the 4-minute stall limit, so a long silent session is killed early). Added `failedTests` to the test report and run-checks data, and `EventReader.lastFor(cardId)`.
- **Files:** `src/orchestrator/ladder.ts`, `src/orchestrator/stuck.ts`, their tests
- **Tests:** M03.T13, M03.T14, M03.T15
- **Steps:**
  1. Write `nextRung(state, signal)`, following the §5 table. Rung 3 uses `pick("code-S", { notFamily: family(previousModel) })`.
  2. Write the stuck detectors, fed from the attempt history. The stall detector reads card events with an injectable clock.
  3. Write the ceilings from config (`card.maxTokens`, `card.maxMinutes`, `card.maxAttempts`).
- **Done when:** M03.T13–T15 pass.

### M03.09 `runCard`: land or park
- [x] Status
  - Note: `runCard(ctx, card)` returns `committed` or `parked` (with `split` cards when the replanner splits). `land()` is exported, throws `LandRefused` unless every gate result is ok and the review approved, and returns `{ ok: false, gate: "land" }` if the run branch moved (M03.10 replaces that with rebase + re-gate). Events are `card.start|rung|attempt|gate.pass|gate.fail|note|committed|parked` (plus `card.stuck`), each with `data.model`; gate events carry `{ gate, ms, headline, passing?, total? }`. Extra: a `tree-changed-by-checks` failure when running the checks leaves files the gates never saw; a no-fit does not spend an attempt; the session timeout defaults to the 4-minute stall limit. `src/gates/index.ts` registers the built-ins on import (idempotent `registerBuiltinGates`) and exports `CHECKERS`. T22 is in `src/gates/registry.test.ts`; the T20 static check scans `src/` for `commitAll(`, `advanceBranch(` and `update-ref`. The gitleaks gate is left out of the integration tests when the binary is not on PATH.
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
- [x] Status
  - Note: `land()` now runs behind a per-run lock (a promise chain keyed by target and run id). If the run branch head differs from `startCommit`, it rebases the card commit (`rebaseOnto`), runs every gate again on the rebased worktree (diff against the new head; events carry `regate: true`), then fast-forwards with one compare-and-swap `advanceBranch`, so `land()` still has one commit call and one branch-move call. A conflict (`rebase`), a red re-gate (the failing gate name) or a lost swap (`land`) returns `{ ok: false }` and the loop counts it as a failed attempt with a note. After any failed attempt the worktree is reset to the current run branch head (`startCommit` is updated), so the retry builds on the other cards. The review is not repeated after a rebase. T19 has two tests: two disjoint cards (second rebased and re-gated; typecheck, lint and tests pass on both commits) and a conflict (the second card fails an attempt, then lands).
- **Files:** `src/orchestrator/card-loop.ts`, `src/orchestrator/git.ts`, tests
- **Tests:** M03.T19
- **Steps:**
  1. Put `land()` behind a run-wide mutex.
  2. If the run branch moved past `startCommit`, rebase the card commit and re-run `runGates` on the rebased worktree, then fast-forward the run branch.
  3. A conflict or a red re-gate counts as a failed attempt.
- **Done when:** M03.T19 passes.
