# M08 Sealed tests and integration: PLAN

## Goal

"Nobody marks their own homework." Before any code exists, a separate agent on a different model family writes acceptance tests from the spec. The tests are kept where no coder can see them, and they must fail on the current code. After the build, the integration station runs the full regression suite and the sealed tests in a throwaway copy. Every failure becomes a fix card made from the failure *message* only, never from the test source. This is our rehearsal of the judges' hidden tests.

## Spec references

- §1 idea 2: sealed tests, a different family, stored outside the worktree; the coder only sees failure messages
- §2 station 2 (sealed tests: "must run red on the current code") and station 6 (integration: "failure messages (not test source) become fix cards")
- §2 roster: Tester role, "Think-M, **different family from the coder**"
- §4 `test_author_family_must_differ_from: coder`
- §0 rules: "Tests come from the ticket, not from the code" [S10, S11]; "Broke nothing" [S8]; "Works end to end"
- §7c Login test suite (part of the sealed tests, run in integration)
- §9 Fri AM row: "Spec + planner + plan checker; sealed test author + vault + integration run"
- §10 risk "Coder writes code to pass its own tests"

## Depends on

- **M03:** `baseline.capture` → `<run>/baseline.json`, the gate runner, worktrees.
- **M07:** `SPEC.md` from the spec station; `fixer.fromFailures`.
- **M02:** `router.call`, `router.pick(pool, { notFamily })`, `router.family`.
- **Uses if present:** M04 (`runHarness` for Playwright journeys) and M05 (`src/harness/login.spec.ts` + the Potato stub). Until they land, integration runs the API tests and the regression suite only.

## Scope

**In**
- **`src/agents/test-author/`:**
  - a role prompt and output schema;
  - `testAuthorStation`, which reads `SPEC.md` and the public contracts (API contract section, routes, component props from the repo map summary) and writes Supertest API tests and Playwright UI tests into `var/vault/<runId>/`.
  - It never receives code diffs or source files beyond the public contracts.
- **Family rule:**
  - the test author is picked with `router.pick("think-M", { notFamily: coderFamily })`;
  - `coderFamily` comes from the families of the `code-S` pool;
  - if every think-M model shares a family with a coder, the station fails at preflight with a clear message.
- **The vault (`var/vault/<runId>/`):**
  - lives outside the target repo;
  - `manifest.json` lists each test file, the criterion IDs it covers and its sha256;
  - it is read-only after the red check (files chmod'd, manifest hashes checked before every integration run).
- **`assertRed(vault, target)`:**
  - runs every sealed test against the base commit;
  - a test that passes there is dropped from the suite and logged ("proves nothing");
  - a test that errors for a syntax or import reason goes back to the author once;
  - a test that fails on an assertion is kept.
- **Criterion coverage:** after the red check, every acceptance criterion in `SPEC.md` must still have at least one sealed test, or the author is asked again for the missing ones (max 2 rounds).
- **Login tests:** if `SPEC.md` says `needsLogin: true` (M07), M05's 7 login tests are copied into the vault as part of the sealed suite, with source `login`.
- **`integrationStation`:**
  - copies the target branch into a throwaway dir under `var/integration/<runId>/<n>/`;
  - copies the sealed tests in;
  - runs the full regression suite (the baseline commands from `baseline.json`) and then the sealed tests.
  - It **fails if the test count drops** below the baseline count.
  - It emits `Failure[]`, records an `integration.result` event with `{ passing, total, sealed, regression }` (M13 reads it) and deletes the copy.
- **`Failure = { source: "regression" | "sealed" | "login", test, message }`:**
  - `test` is the test's title path only;
  - `message` is the assertion error and stack, truncated and masked by `truncate`;
  - it never includes the test file's source.
- **Fix cards:** `Failure[]` → `fixer.fromFailures` (M07) → fix cards back to the queue.

**Out**
- Writing the 7 login tests (M05).
- The UI journeys harness itself (M04).
- Acceptance review of the spec against the final diff (M11).

## Design

```
src/agents/test-author/
  prompt.md            role prompt: write tests from SPEC.md only; one describe per criterion ID
  schema.ts            output: { files: { path, content, criteria: string[] }[] } wrapped in Envelope
  station.ts           testAuthorStation: Station   (name: "test")
src/gates/
  sealed-tests.ts      writeVault, verifyVault (hash check), assertRed(vault, target), runSealed(vault, dir)
src/orchestrator/
  integration.ts       integrationStation: Station  (name: "test")
var/vault/<runId>/
  manifest.json        { files: [{ path, sha256, criteria, source: "sealed" | "login" }], redCheckedAt }
  api/*.test.ts        Supertest
  ui/*.spec.ts         Playwright
```

```ts
type Failure = { source: "regression" | "sealed" | "login"; test: string; message: string }
assertRed(vault: string, target: string): Promise<{ kept: string[]; dropped: string[]; broken: string[] }>
integrationStation.run(ctx) → StationResult & { failures: Failure[]; counts: { baseline: number; now: number } }
```

- **How sealed tests run against a copy.** A small runner config is placed in the copy, `vitest.sealed.config.ts` for API and `playwright.sealed.config.ts` for UI, pointing at the vault files copied into `<copy>/.sealed/`. The target's own config isn't changed.
- **What the coder never sees.** Coders never see `var/`. M03's protected paths and the worktree root keep `var/` out of reach, and the packer (M10) never reads from it.

## Done when

- Sealed tests come from the spec on a model family that differs from the coder's. The vault sits outside the target repo, and its hashes are verified before each run. (§1 idea 2, §4)
- **§9:** on a sample problem, "sealed tests run red before the build and green after".
- A sealed test that already passes on the base commit is dropped and logged. (§2 station 2)
- Integration fails when the test count drops below the baseline. (§0 "Broke nothing")
- Failures become fix cards built from messages only. No fix card or coder prompt contains sealed-test source. (§2 station 6, [S11])

## Risks and open items

- **Bad tests in the vault.** The test author may write tests that rely on implementation details (selectors, exact copy). The prompt asks for user-visible behaviour (roles, labels, status codes). A sealed test that stays red after the ladder is listed in the run report as "not done" rather than edited.
- **Weak test review.** The vault isn't reviewed by the coder's family. M11's test reviewer only sees *card* tests, so sealed test quality rests on the author prompt and the red check.
- **Playwright needs a running app.** The integration copy starts the app with the target's `start` script. The port and start command come from `baseline.json`.

## Fallback when a service is off

With `potato: off`, the login tests are not copied into the vault and no `source: "login"` entry exists. If `SPEC.md` still has sign-in criteria, they are tested like any other criterion by the test author, against the codebase's own auth. With `potato: stub` or `full`, M05's 7 login tests join the vault as written.
