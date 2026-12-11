# M07 Manager agents: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M07.01 SPEC.md format and verbatim check
- [x] Status
- **Files:** `src/agents/spec-doc.ts` (`SpecDoc`, `renderSpecMd`, `parseSpecMd`, `checkVerbatim`), `src/agents/spec.test.ts`, `test/fixtures/problems/*.md`
- **Tests:** M07.T01, M07.T02
- **Done when:** M07.T01 and M07.T02 pass.
- Note: `SpecDoc` also has `sentenceMap` / `uncoveredSentences` (sentence to AC mapping, used by the station and `coverage.json`).

### M07.02 Spec writer and judge prompts
- [x] Status
- **Files:** `src/agents/prompts/spec-writer.md`, `src/agents/prompts/spec-judge.md`, `src/agents/spec.ts` (`draftSpec`, `judgeSpec`)
- **Tests:** M07.T03, M07.T05, M07.T09
- **Steps:**
  1. Writer prompt: problem + repo summary + standards index → a `SpecDraft` as JSON. Change type, module and part are decided, never asked (§7b).
  2. Judge prompt: problem + both drafts → a merged `SpecDoc` + `disagreements`.
  3. Run a code coverage check (sentence → `AC-n`) after the judge. Re-ask once with the missing sentences.
  4. Save each output as an envelope.
- **Done when:** M07.T03, T05 and T09 pass.
- Note: the judge returns `disagreements` as `{topic, chosen, rejected, kind, repoDefault?}`; `kind` decides whether a repo default is looked for. Writer 2 uses `notFamily` of writer 1 and drops it if no other family has budget.

### M07.03 Spec station, assumptions and human case (a)
- [x] Status
- **Files:** `src/agents/spec.ts` (`specStation`), `src/agents/spec.test.ts`
- **Tests:** M07.T04, M07.T06, M07.T07
- **Steps:**
  1. Write `SPEC.md` to the run folder.
  2. For each behaviour disagreement, look for a repo default: a matching existing pattern named in the repo summary.
  3. If there is one, record it as an assumption.
  4. If not, raise a `Question` in `state.json` and emit `question.asked`. Don't block.
- **Done when:** M07.T04, T06 and T07 pass.
- Note: stations are built with `createSpecStation({ router, repoSummary })` because `RunContext` has no router. A repo default counts only when the judge's `repoDefault` text appears in the repo summary.

### M07.04 (cut-1) Single-writer mode
- [x] Status
- **Files:** `src/agents/spec.ts`, the `spec.council` flag in the factory config
- **Tests:** M07.T08
- **Steps:** with `spec.council: false`, run one writer, skip the judge and keep the coverage and verbatim checks.
- **Done when:** M07.T08 passes. This task stays even when not cut, because it is the fallback when `think-L` runs out of budget.
- Note: cut-1 is read from `config.factory.spec.council`; the writer is re-asked once when a check fails.

### M07.05 Repo view stub and planner
- [x] Status
- **Files:** `src/agents/repo-view.ts` (file listing; M10's repo map is not yet used by the planner), `src/agents/prompts/planner.md`, `src/agents/plan.ts` (`planCards`), `src/agents/plan.test.ts`
- **Tests:** M07.T10, M07.T11, M07.T12, M07.T21
- **Steps:**
  1. The planner prompt asks for cards in the M01 `Card` schema, thin slice first per criterion (idea 8), with `nearestPattern` from the repo view.
  2. Code checks that `nearestPattern` exists.
  3. Write `cards/*.json` and `plan/coverage.json`.
- **Done when:** M07.T10–T12 and T21 pass.
- Note: priority is a number where a higher value runs first. `createPlanStation({ router, sunset? })`. Code checks (pattern, components, overlay, slice) run before the model checker and share the one re-plan.

### M07.06 Frontend card details: Sunset components, UI-09, setup and sign-in cards
- [x] Status
- **Files:** `src/agents/plan.ts`, `src/agents/prompts/planner.md`, `src/agents/plan.test.ts`
- **Tests:** M07.T13, M07.T14, M07.T15
- **Steps:**
  1. Give the planner `agents/components/index.md` and the UI-09 decision rules.
  2. Check `sunsetComponents` against the index in code.
  3. When preflight recorded `notInstalled`, add the setup card from `agents/setup.md` and make every frontend card depend on it.
  4. A sign-in card gets the `AUTH-*` rule IDs and the AuthSplit reference (UI-21).
- **Done when:** M07.T13–T15 pass.
- Note: the setup card is built by code (id `C-SETUP`), not by the model. The sign-in card gets `AUTH-01..09`, `UI-21` and `AuthSplit`. Sunset docs are read from the target's `node_modules` or `var/sunset-docs` (M00.09 open).

### M07.07 Plan checker
- [x] Status
- **Files:** `src/agents/plan-checker.ts`, `src/agents/prompts/plan-checker.md`, `src/agents/plan-checker.test.ts`
- **Tests:** M07.T16, M07.T17, M07.T18, M07.T19
- **Steps:**
  1. Code checks: coverage, a token estimate against the `code-S` budget from `models.yaml`, disjoint `allowedFiles` for parallel cards, DAG cycles, setup card order.
  2. Then one `think-M` call for anything code can't judge (a card that doesn't really serve its criterion). It returns `PlanProblem[]`.
- **Done when:** M07.T16–T19 pass.
- Note: `checkPlan` is the pure code half; `planChecker` runs it and then one `think-M` call only if the code is clean. Lockfiles don't count towards the card's token estimate.

### M07.08 Plan station with one retry
- [x] Status
- **Files:** `src/agents/plan.ts` (`planStation`), `src/agents/plan.test.ts`
- **Tests:** M07.T20
- **Steps:** plan → check → on problems, re-plan once with the list → check again. A second failure returns `ok: false` with a blocked envelope.
- **Done when:** M07.T20 passes. This meets the §9 "cards covering every criterion" half.
- Note: planner code-check problems and checker problems are merged into the one re-plan list.

### M07.09 Fixer
- [x] Status
- **Files:** `src/agents/fixer.ts`, `src/agents/prompts/fixer.md`, `src/agents/fixer.test.ts`, `test/m07/ladder-replan.test.ts`
- **Tests:** M07.T22, M07.T23, M07.T24
- **Steps:**
  1. `fromFailures` takes only truncated failure output (names, messages, file:line) and never the test source.
  2. `replan` splits the card or raises its tier, and keeps the criteria union.
  3. Register `fixer.replan` on M03's `hooks.replan`.
- **Done when:** M07.T22–T24 pass.
- Note: `registerReplanHook(fixer)` maps 2+ cards to `split` and a higher tier to `widen`. Sub-cards are chained (`C-09.1`, `C-09.2`); M14 must re-point cards that depended on the original id.

### M07.10 Live run on the sample problem
- [~] Status
- **Files:** `test/live/manager.live.test.ts`
- **Tests:** M07.T25
- **Steps:**
  1. Run spec → plan on `items-filter.md` with real models.
  2. Tune the prompts until the plan checker passes, and note each prompt change here.
- **Done when:** M07.T25 passes live.
- Note: `test/live/manager.live.test.ts` is written but was skipped here (no provider keys in `.env`). Prompts are untuned against real models: run `npm run test:live` with keys and note each prompt change here.

### Fallback notes (services off)

- **M07.06** (Sunset components, UI-09, setup and sign-in cards): with `sunset: off` skip the `sunsetComponents` check, the setup card and the AuthSplit sign-in card; with `potato: off` skip the login card. Cards use the codebase's own kit.
