# M11 Reviewers: TESTS

These tests come from §2 stations 5 and 7, §7c, §7d and §7e. They use the fake LLM (`test/support/fake-llm.ts`) unless marked live.

| ID | Asserts | Level | File |
|---|---|---|---|
| M11.T01 | `VerdictSchema` accepts a valid verdict, and rejects a finding with no `message` or a severity outside blocker/major/minor | unit | `src/agents/reviewers/types.test.ts` |
| M11.T02 | Evidence filter: a finding with no `file`/`line` (or, for UI, no `screenshot`/`page`) is dropped and a `review.finding_dropped` event is written [§2 station 5] | unit | `src/agents/reviewers/evidence.test.ts` |
| M11.T03 | Evidence filter: a file not in the diff, a line more than 3 away from any hunk, or an unknown screenshot is dropped | unit | `src/agents/reviewers/evidence.test.ts` |
| M11.T04 | `approved` is false only when a blocker or major survives the filter; minors alone approve | unit | `src/agents/reviewers/index.test.ts` |
| M11.T05 | Family rule: with the coder on family X, every reviewer is called on a model whose family isn't X [§4, S11] | unit | `src/agents/reviewers/index.test.ts` |
| M11.T06 | Family rule: if the review pool has only family X left, the reviewer waits (`review.waiting_budget` event) and never calls X | unit | `src/agents/reviewers/index.test.ts` |
| M11.T07 | Reviewer selection by layer: a service-only card runs standards, tests and security; a page card also runs UI; a test-only card skips security unless gitleaks or semgrep reported anything | unit | `src/agents/reviewers/select.test.ts` |
| M11.T08 | Each reviewer gets only its own inputs: the standards prompt holds only the rule cards from `rulesFor(card.layers)`; the security prompt holds the gitleaks and semgrep output; the UI prompt holds the screenshots, axe JSON, S-1 to S-8 JSON and the `UI-SUNSET` card | unit | `src/agents/reviewers/prompts.test.ts` |
| M11.T09 | Seeded diff (hard-coded secret, `:id` route with no ownership check, test with no `expect`): the security reviewer's verdict has two blockers and the test reviewer's has one, each with file and line (fake LLM replays recorded answers) [§0 "Safe", §7e] | integration | `src/agents/reviewers/seeded.test.ts` |
| M11.T10 | `reviewCard` is registered as M03 `hooks.review`; a blocker sends the card back down the ladder with the findings as its failure note, and no commit happens [S11] | integration | `src/agents/reviewers/hook.test.ts` |
| M11.T11 | Blocker and major findings go to `fixer.fromFailures` and come back as `kind: "fix"` cards; minors go to the run report notes | integration | `src/agents/reviewers/fix-cards.test.ts` |
| M11.T12 | UI reviewer: the prompt asks exactly the five questions in §7d (Page/PageHeader/Section and the mock; UI-09 overlay choice; UI-17 status in words; UI-21 AuthSplit; clipping at 375 px) | unit | `src/agents/reviewers/ui.test.ts` |
| M11.T13 | UI reviewer cache: a retry that doesn't change UI files reuses the last UI verdict and makes no vision call | unit | `src/agents/reviewers/ui.test.ts` |
| M11.T14 | cut-2: with the UI reviewer turned off in config, UI cards are still reviewed by standards and tests, and no vision call is made | unit | `src/agents/reviewers/select.test.ts` |
| M11.T15 | `acceptanceStation`: a spec criterion with no matching code or test returns a gap, the gap becomes a fix card, and the station result is `ok: false` [§2 station 7, S8 "Built the right thing"] | integration | `src/agents/reviewers/acceptance.test.ts` |
| M11.T16 | `acceptanceStation`: when every criterion is covered it returns pass and writes `<run>/review/acceptance.json` with `agent`, `model` and `why` | integration | `src/agents/reviewers/acceptance.test.ts` |
| M11.T17 | **live:** the security reviewer on a real review-M model flags the seeded hard-coded secret with the right file and line | live | `test/live/reviewers.live.test.ts` |
| M11.T18 | With `sunset: off` / `potato: off`, no reviewer prompt mentions them and no finding cites an `UI-*` or `AUTH-*` Coditas rule | unit | `src/agents/reviewers/services-off.test.ts` |
