# LarpersUnited: the free-model dark software factory

## Problem
AI coding agents mark their own homework, drift from what was asked, and need a person watching them. Free models are weaker and rate-limited.

## What it does
One problem statement goes in. The factory then writes the spec and sealed tests, plans the work, builds and reviews each card, runs integration and acceptance, passes the merge gate, deploys a preview and smoke-tests it, promotes or rolls back, watches the app, and writes `RUN_REPORT.md`. Deterministic code runs the line; models only do the work at each station. The 13 steps are `STEP_ORDER` in src/orchestrator/stations.ts, grouped into the 8 stations in `STATION_NAMES` in src/core/schemas.ts.

## Why trust it
| Claim | Where to verify |
|---|---|
| Criteria are verbatim copies of the problem; any uncovered sentence blocks the spec | src/agents/spec-doc.ts (`checkVerbatim`, `uncoveredSentences`), src/agents/spec.ts |
| Sealed tests come from a different model family | models.yaml (`test_author_family_must_differ_from: coder`), src/gates/sealed-tests.ts |
| Reviewers come from a different family than the coder | models.yaml (`reviewer_family_must_differ_from: coder`), src/agents/reviewers/ |
| 6 code gates run on every card: scope, protected-paths, no-silencing, gitleaks, run-checks, tests-required | src/gates/index.ts (`BUILTIN_GATES`) |
| Merge gate, deploy, smoke tests, rollback and watch | src/release/merge-gate.ts, deploy.ts, smoke.ts, rollback.ts, watch.ts |
| No Claude or Anthropic models at run time | src/router/models.ts (`FORBIDDEN_URL`, `FORBIDDEN_NAME`) |
| A human is asked in only 3 cases, and the questions don't stop the line | src/orchestrator/questions.ts (`spec-conflict`, `ladder-exhausted`, `missing-secret`) |
| Fix loops, card attempts and run spend are capped | factory.config.yaml (`maxFixLoops: 3`, `maxAttempts: 5`, `ceilings`) |
| The dashboard only reads; its 3 POST actions accept local requests only | header of src/status/server.ts |

## Architecture
```mermaid
flowchart LR
  M00[M00 Foundation] --> M01[M01 Core runtime]
  M01 --> M02[M02 Model router] & M04[M04 Test harness] & M13[M13 Status + dashboard]
  M02 --> M03[M03 Build loop + gates] & M07[M07 Manager agents]
  M04 --> M05[M05 Potato login] & M06[M06 Sunset checks]
  M03 --> M06 & M08[M08 Sealed tests + integration] & M12[M12 Release]
  M07 --> M08 & M11[M11 Reviewers]
  M06 --> M09[M09 Rules registry]
  M09 --> M10[M10 Context packer] & M11
  M02 --> M10 & M11
  M04 --> M12
  M08 --> M12
  M05 & M10 & M11 & M12 & M13 --> M14[M14 Pipeline + rehearsal]
```
Module dependencies are from docs/FACTORY_GUIDE.md §9; each module's plan is in plans/M00 to plans/M14.

## Numbers (computed 11 Dec from the working tree)
- **797 tests in 127 files** in the default Vitest project (`npx vitest list --project default`), plus 7 entries in test/live/.
- **134 rules** in rules/REGISTRY.md: 60 with a machine checker, 74 checked by a reviewer only (3 superseded). A test fails if any rule has no checker (src/rules/registry.test.ts, M09.T06).
- **8 stations and 13 steps**; **6 built-in gates**, plus 2 Sunset gates when Sunset is on.
- **6 providers, 14 models, 6 pools** (models.yaml).
- **15 modules**, M00 to M14 (plans/).
- An end-to-end test runs the whole line on the sample app: test/e2e/pipeline.test.ts.

## Likely judge questions
- **How do you stop the coder gaming the tests?** It never sees them. Another model family writes the sealed tests before any code exists, and only failure messages reach the coder. Protected paths and the no-silencing gate block editing existing tests or adding `.skip` or `eslint-disable`.
- **What if a model is down or rate-limited?** The router moves to the next model in the pool, and budgets are tracked per provider (src/router/budgets.ts). A stopped run can be resumed (`factory resume`).
- **What if it gets stuck?** A card climbs an escalation ladder: retry, switch model family, re-plan, then park (src/orchestrator/ladder.ts, stuck.ts).
- **Are the cost numbers real?** Tokens and cost come from the router's usage log, never from a model (src/router/usage.ts), and the dashboard only reads.
- **What about secrets?** The gitleaks gate scans every card, and tool output is masked before it reaches a prompt or a log (src/context/truncate.ts). `.env` is git-ignored.
- **Does a broken deploy ship?** No. A failed smoke test rolls back to the last good tag and opens a fix card (src/release/rollback.ts).
