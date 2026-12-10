# M08 Sealed tests and integration: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M08.01 Fixture problem and red-green scaffold
- [ ] Status
- **Files:** `test/fixtures/problems/items-filter.md`, `test/fixtures/problems/items-filter.spec.md` (a hand-written `SPEC.md` with criterion IDs), `test/fixtures/problems/items-filter.patch` (a correct implementation), `test/m08/red-green.test.ts`
- **Tests:** M08.T12 (still red; it is completed in M08.08)
- **Done when:** the fixture spec and patch exist, and the patch applies cleanly to the sample app.

### M08.02 Vault: write, manifest, verify
- [ ] Status
- **Files:** `src/gates/sealed-tests.ts`, `src/gates/sealed-tests.test.ts`
- **Tests:** M08.T03, M08.T04
- **Steps:**
  1. Write `writeVault(runId, files)`, which writes to `var/vault/<runId>/` and records sha256 and criteria in `manifest.json`.
  2. Write `verifyVault(runId)`, which re-hashes every file.
  3. Make the files read-only after writing.
- **Done when:** M08.T03 and M08.T04 pass.

### M08.03 Sealed test runner in a copy
- [ ] Status
- **Files:** `src/gates/sealed-tests.ts` (`runSealed`), `src/gates/templates/vitest.sealed.config.ts`, `src/gates/templates/playwright.sealed.config.ts`
- **Tests:** M08.T05 (runner half)
- **Steps:**
  1. Copy the vault into `<dir>/.sealed/`.
  2. Drop in the sealed runner configs.
  3. Run Vitest with the JSON reporter, and Playwright with the JSON reporter if UI tests exist.
  4. Parse per-test results.
- **Done when:** a hand-written failing test and a hand-written passing test both report correctly.

### M08.04 `assertRed`
- [ ] Status
- **Files:** `src/gates/sealed-tests.ts`
- **Tests:** M08.T05
- **Steps:**
  1. Check out the base commit into a throwaway copy.
  2. Run `runSealed`.
  3. Keep the tests that fail on assertions, drop the ones that pass (emit a `sealed.dropped` event) and mark import or syntax errors as `broken`.
  4. Rewrite the manifest and stamp `redCheckedAt`.
- **Done when:** M08.T05 passes.

### M08.05 Test author agent
- [ ] Status
- **Files:** `src/agents/test-author/prompt.md`, `schema.ts`, `station.ts`, `station.test.ts`
- **Tests:** M08.T01, M08.T02, M08.T06
- **Steps:**
  1. Write the prompt: tests come from `SPEC.md` only; one `describe` per criterion ID; assert user-visible behaviour (status codes, roles, labels), not implementation.
  2. Pick the model with `router.pick("think-M", { notFamily })`.
  3. Build the input from `SPEC.md` and the contract excerpts only.
  4. Validate the output with the schema.
  5. Send `broken` tests back once.
  6. Re-ask for uncovered criteria, max 2 rounds.
- **Done when:** M08.T01, M08.T02 and M08.T06 pass with `fake-llm`.

### M08.06 Login tests join the sealed suite
- [ ] Status
- **Files:** `src/agents/test-author/station.ts`
- **Tests:** M08.T07
- **Steps:**
  1. If `SPEC.md` lists sign-in or a protected route in its criteria, copy `src/harness/login.spec.ts` (M05) into the vault with `source: "login"`.
  2. Until M05 lands, skip this step with a logged note.
- **Done when:** M08.T07 passes (against M05's file, or a placeholder spec file until then).

### M08.07 Integration station
- [ ] Status
- **Files:** `src/orchestrator/integration.ts`, `src/orchestrator/integration.test.ts`
- **Tests:** M08.T08, M08.T09, M08.T10
- **Steps:**
  1. Run `verifyVault`.
  2. Copy the branch tip into `var/integration/<runId>/<n>/`.
  3. Run the baseline commands from `baseline.json` (full regression), then `runSealed`.
  4. Compare the total test count with the baseline.
  5. Build `Failure[]` from the reporter output: title path plus message, passed through `mask` and `truncate`.
  6. Delete the copy.
- **Done when:** M08.T08–T10 pass.

### M08.08 Failures become fix cards
- [ ] Status
- **Files:** `src/orchestrator/integration.ts`
- **Tests:** M08.T11, M08.T12
- **Steps:**
  1. On a failure, call `fixer.fromFailures(failures)` (M07). Until M07 lands, use a stub that makes one fix card per failure.
  2. Write the cards via the run store, and emit `fix.created`.
  3. Return `{ ok: false, next: "build" }`.
  4. Complete the red-green test: run the author with `fake-llm`, apply the fixture patch, and run integration.
- **Done when:** M08.T11 and M08.T12 pass.

### M08.09 Live check of the test author
- [ ] Status
- **Files:** `test/live/test-author.live.test.ts`
- **Tests:** M08.T13
- **Done when:** M08.T13 passes on at least one free think-M model. Record the model and token use as a note here.

### Fallback notes (services off)

- **M08.06** (login tests join the sealed suite): runs only when `potato` is `stub` or `full`. With `off`, skip the step and record "login: off" in the vault manifest (M08.T07 gets a second case for this).
