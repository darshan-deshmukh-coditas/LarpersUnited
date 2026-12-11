# M11 Reviewers: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M11.01 Verdict and finding types
- [x] Status
- **Files:** `src/agents/reviewers/types.ts`, `src/agents/reviewers/types.test.ts`
- **Tests:** M11.T01
- **Steps:** Write the Zod schemas for `Finding` and `Verdict`, and the `ReviewerName` type. Import `Card` and `Envelope` from M01.
- **Done when:** M11.T01 passes.

### M11.02 Evidence filter
- [x] Status
  - Note: "hunk" is the diff's added lines (`ChangedFile.added`); a line within 3 of any added line counts. Deleted files never count as evidence.
- **Files:** `src/agents/reviewers/evidence.ts`, `src/agents/reviewers/evidence.test.ts`
- **Tests:** M11.T02, M11.T03
- **Steps:**
  1. Write `filterFindings(findings, { diff, screenshots })`.
  2. Drop any finding without evidence, a file not in the diff, a line more than 3 away from a hunk, or an unknown screenshot.
  3. Emit `review.finding_dropped` for each one dropped.
- **Done when:** M11.T02 and M11.T03 pass.

### M11.03 Reviewer selection and family pick
- [x] Status
  - Note: `pickReviewerModel` backs off 5 s doubling to 60 s, for 10 min at most, then throws `NoReviewerModel`. Pools: review-M (standards, security, tests), vision (ui), think-L (acceptance).
- **Files:** `src/agents/reviewers/select.ts`, `src/agents/reviewers/index.ts`, tests
- **Tests:** M11.T05, M11.T06, M11.T07, M11.T14
- **Steps:**
  1. Write `selectReviewers(card, gateOutput, config)` from the layer rules in the PLAN.
  2. Pick each reviewer's model with `router.pick(pool, { notFamily: router.family(card.model) })`.
  3. If no model is available, wait with backoff and emit `review.waiting_budget`.
  4. Add the config switch `reviewers.ui.enabled` for cut-2.
- **Done when:** M11.T05, M11.T06, M11.T07 and M11.T14 pass.

### M11.04 Standards and test reviewers
- [x] Status
  - Note: standards rules come straight from M09's `rulesFor` (`src/rules/load.ts`), not M10's port, so M10's rename of `rules-port.ts` doesn't touch M11. Default packs: coditas, backend, frontend. Shared bits (output schema, per-file patch split, `runReviewer`) are in `runner.ts`. No S-tier trimmed prompt variants yet: the prompts are short; add `reviewer-*.s.md` if a tier-S review model is added.
- **Files:** `src/agents/prompts/reviewer-standards.md`, `src/agents/prompts/reviewer-tests.md`, `src/agents/reviewers/standards.ts`, `src/agents/reviewers/tests.ts`, `src/agents/reviewers/prompts.test.ts`
- **Tests:** M11.T08 (standards part)
- **Steps:**
  1. Write the prompts as a stable prefix plus an output schema and a checklist.
  2. Standards input: the diff plus `rulesFor(card.layers, packs)`.
  3. Tests input: the test diff plus the card's criteria. Checklist: do the tests assert behaviour, are 401, 403 and 400 covered, does every test have an `expect`.
- **Done when:** the standards and tests cases of M11.T08 pass.

### M11.05 Security reviewer
- [x] Status
  - Note: the security reviewer gets every security card (`AUTH-*`, `NO-SECRETS`, `CS-BOLA/ZOD/LIMITS/HEADERS/SQL`, `BE-PERM`, `FE-PERM`), not only the card's layers. semgrep output is the `codisoc` gate's log (that gate runs the semgrep rules). With `potato: off` no `AUTH-*` card is sent (M11.T18, security part). Seeded fixture: `test/fixtures/review/seeded/`, helpers in `test/support/review-fixture.ts`.
- **Files:** `src/agents/prompts/reviewer-security.md`, `src/agents/reviewers/security.ts`, tests
- **Tests:** M11.T08 (security part), M11.T09
- **Steps:**
  1. The input is the diff, the security and AUTH-POTATO rule cards, and the gitleaks and semgrep output from the M03 gate logs.
  2. The checklist covers the OWASP API Top 10, secrets, injection, BOLA on every `:id` route, AUTH-03 (no `client_secret` in the frontend), AUTH-05 and AUTH-08.
  3. Record the fake-LLM answers for the seeded diff fixture in `test/fixtures/review/seeded/`.
- **Done when:** M11.T09 passes.

### M11.06 `reviewCard` and the M03 hook
- [x] Status
  - Note: `reviewCard(card, diff, coderModel, deps)` lives in `review-card.ts`; `installReviewer(deps)` registers it. Gate/harness output comes from `deps.gates(card)` (the hook context has none). A reviewer that cannot run throws rather than costing the coder an attempt. M11.T10 is tested at the hook (rejection with file:line findings as the note, envelopes written); the ladder side (no commit on rejection) is M03.T18's existing test. `test/support/fake-llm.ts` gained an optional `responder` so parallel reviewers on one model get their own answers.
- **Files:** `src/agents/reviewers/index.ts`, `src/agents/reviewers/index.test.ts`, `src/agents/reviewers/hook.test.ts`
- **Tests:** M11.T04, M11.T10
- **Steps:**
  1. Run the selected reviewers in parallel.
  2. Filter their evidence, merge the findings and compute `approved`.
  3. Write one envelope per reviewer to `<run>/review/<cardId>.<reviewer>.json`.
  4. Register the result as `hooks.review`. A rejection hands the findings to the ladder as the failure note.
- **Done when:** M11.T04 and M11.T10 pass.

### M11.07 Findings become fix cards
- [x] Status
  - Note: `findingsToFixCards(findings, { fixer, spec, store, cardId, criteria })`. The reviewed card's criteria go on each failure; minors go to `review/notes.jsonl` only.
- **Files:** `src/agents/reviewers/fix-cards.ts`, `src/agents/reviewers/fix-cards.test.ts`
- **Tests:** M11.T11
- **Steps:** Send blockers and majors to `fixer.fromFailures`. Append minors to `<run>/review/notes.jsonl` for the run report (M13).
- **Done when:** M11.T11 passes.

### M11.08 (cut-2) UI vision reviewer
- [x] Status
  - Note: `reviewUi` with `UiVerdictCache` (in memory, keyed by a hash of the card's UI files); plug it into `reviewCard` through `deps.ui`. With `sunset: off` the prompt is `reviewer-ui.plain.md`: four questions (AuthSplit dropped), no Sunset or `UI-*` ids. Five questions from spec §7d "UI reviewer (vision model)".
- **Files:** `src/agents/prompts/reviewer-ui.md`, `src/agents/reviewers/ui.ts`, `src/agents/reviewers/ui.test.ts`
- **Tests:** M11.T08 (UI part), M11.T12, M11.T13
- **Steps:**
  1. The input is the 375 and 1440 px screenshots from `<run>/harness/`, the mock excerpt, the axe JSON, the S-1 to S-8 JSON and the `UI-SUNSET` card.
  2. Ask the five §7d questions, and only those.
  3. Every finding cites a screenshot and a page.
  4. Cache the verdict by a hash of the card's UI files.
- **Done when:** M11.T12 and M11.T13 pass, plus the UI cases of M11.T08.

### M11.09 Acceptance station
- [x] Status
  - Note: `createAcceptanceStation({ router, fixer, coderModel, readDiff?, readReport? })`. Default diff is baseline commit -> run branch; default report is the latest `integration.*` events (integration writes no report file). Gaps on unknown criteria are dropped; pass = no gaps left. Blocked (no other family) gives `ok: false` with a `blocked` envelope.
- **Files:** `src/agents/prompts/reviewer-acceptance.md`, `src/agents/reviewers/acceptance.ts`, `src/agents/reviewers/acceptance.test.ts`
- **Tests:** M11.T15, M11.T16
- **Steps:**
  1. The input is `SPEC.md` (criteria verbatim), a summary of the final diff and the integration test report.
  2. Use the Think-L pool, with a family different from the coder's.
  3. The output is pass, or gaps keyed by criterion ID. Gaps go to `fixer.fromFailures`.
  4. Write `<run>/review/acceptance.json`.
- **Done when:** M11.T15 and M11.T16 pass.

### M11.10 Live check
- [ ] Status
- **Files:** `test/live/reviewers.live.test.ts`
- **Tests:** M11.T17
- **Done when:** M11.T17 passes on at least one real review-M model. Note the model used here.

### Fallback notes (services off)

- The security reviewer drops the `AUTH-POTATO` rule card when `potato` is `off`. The UI reviewer drops the S-1 to S-8 JSON and the `UI-SUNSET` card when `sunset` is `off`.
