# M07 Manager agents: TESTS

These tests come from §2 stations 1 and 3, §5, §7b and the §9 Fri AM row. They are written before the code. Model calls use `test/support/fake-llm.ts` (M02) with scripted replies. The live tests use real `think-L` models.

**Fixtures**
- `test/fixtures/problems/items-filter.md`: a 6-sentence problem against the sample app that needs one route, one page and a filter.
- `test/fixtures/problems/ambiguous.md`: a problem whose two drafts are scripted to disagree on behaviour.

**Spec station**

| ID | Asserts | Level | File |
|---|---|---|---|
| M07.T01 | `renderSpecMd` then `parseSpecMd` round-trips a `SpecDoc`, and `SPEC.md` has the sections change type / module / part, user stories, acceptance criteria, API contract, UI states, assumptions and open questions | unit | `src/agents/spec.test.ts` |
| M07.T02 | The verbatim check rejects an `AC-n` whose text isn't a substring of the problem (after whitespace normalisation) | unit | `src/agents/spec.test.ts` |
| M07.T03 | The judge's coverage check fails when a problem sentence has no `AC-n`, and the station asks the judge once more with the missing sentences | integration | `src/agents/spec.test.ts` |
| M07.T04 | Change type, module and part name are filled in under assumptions; no `Question` is raised for them (§7b) | integration | `src/agents/spec.test.ts` |
| M07.T05 | The two writers are called on two different models when the pool has two with budget left | integration | `src/agents/spec.test.ts` |
| M07.T06 | On `ambiguous.md` with no repo default, exactly one `Question` is written to `state.json` with a `question.asked` event, and the station still ends with `SPEC.md` written (case a) | integration | `src/agents/spec.test.ts` |
| M07.T07 | When the disagreement has a repo default (scripted), no question is raised and the default is listed as an assumption | integration | `src/agents/spec.test.ts` |
| M07.T08 | cut-1 mode (one writer, `spec.council: false`) makes exactly one `think-L` call and still runs the coverage and verbatim checks | integration | `src/agents/spec.test.ts` |
| M07.T09 | Every model output is saved as an envelope with `agent`, `model` and `why` (§0 "Every handoff written down") | integration | `src/agents/spec.test.ts` |

**Planner and plan checker**

| ID | Asserts | Level | File |
|---|---|---|---|
| M07.T10 | For `items-filter.md`, every `AC-n` is covered by at least one card, and `coverage.json` lists the mapping (§9 done when) | integration | `src/agents/plan.test.ts` |
| M07.T11 | The first card for each criterion is a thin slice (it touches a route and a page), and its priority is higher than every depth card for that criterion (idea 8) | integration | `src/agents/plan.test.ts` |
| M07.T12 | Each card names a `nearestPattern` that exists in the repo and is the same kind as its target | integration | `src/agents/plan.test.ts` |
| M07.T13 | Frontend cards have a non-empty `sunsetComponents` list, taken only from `agents/components/index.md` | integration | `src/agents/plan.test.ts` |
| M07.T14 | A card with a create form records the UI-09 overlay choice ("Dialog"), and a multi-step form gets its own page, never a Sheet | integration | `src/agents/plan.test.ts` |
| M07.T15 | With `notInstalled: true` for Sunset, the first frontend card is `kind: "setup"`, its allowed files include `package.json`, the lockfile, `.npmrc`, the app entry and the test config, and every other frontend card depends on it | integration | `src/agents/plan.test.ts` |
| M07.T16 | `planChecker` flags an uncovered criterion | unit | `src/agents/plan-checker.test.ts` |
| M07.T17 | `planChecker` flags a card over the `code-S` budget | unit | `src/agents/plan-checker.test.ts` |
| M07.T18 | `planChecker` flags two parallel cards (no `dependsOn` path) that share an allowed file | unit | `src/agents/plan-checker.test.ts` |
| M07.T19 | `planChecker` flags a cycle in `dependsOn`, and a frontend card scheduled before the setup card | unit | `src/agents/plan-checker.test.ts` |
| M07.T20 | When the checker fails, the planner is asked once more with the problems; a second failure ends the station with `ok: false` and a blocked envelope | integration | `src/agents/plan.test.ts` |
| M07.T21 | Every card written to `<run>/cards/` passes the M01 `Card` schema | integration | `src/agents/plan.test.ts` |

**Fixer**

| ID | Asserts | Level | File |
|---|---|---|---|
| M07.T22 | `fromFailures` turns 3 failures into fix cards that cite the failing test names and file:line, and whose prompts contain no test source (idea 2) | integration | `src/agents/fixer.test.ts` |
| M07.T23 | `replan` on an oversized card returns 2 or more cards that each fit the budget and together keep the original criteria | integration | `src/agents/fixer.test.ts` |
| M07.T24 | `replan` registered on `hooks.replan`: a card that reaches ladder rung 4 in M03's loop gets replaced by the fixer's cards | integration | `test/m07/ladder-replan.test.ts` |

**Live**

| ID | Asserts | Level | File |
|---|---|---|---|
| M07.T25 | **live:** with real `think-L`/`think-M` models, `items-filter.md` gives a valid `SPEC.md` and a card set that passes `planChecker` | live | `test/live/manager.live.test.ts` |
| M07.T26 | With `potato: off` and `sunset: off` the planner prompt has no Potato or Sunset text, and a plan with a Sunset setup card or a Potato login card is rejected by the plan checker | unit | `src/agents/plan-checker.test.ts` |
