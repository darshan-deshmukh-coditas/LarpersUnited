# M14 Pipeline assembly and rehearsal: TESTS

These tests come from §2, §5 and §9 Sat AM. Integration tests use the sample app in a temp repo plus the fake LLM with recorded scripts under `test/fixtures/e2e/`.

| ID | Asserts | Level | File |
|---|---|---|---|
| M14.T01 | Preflight runs in order (probes, Anthropic assert, npm login and `npm ci --prefer-offline`, Potato check, baselines, repo map, `AGENTS.md`) and writes `baseline.json` with test count, lint baseline and screen baseline [§2 station 0] | integration | `src/orchestrator/preflight.test.ts` |
| M14.T02 | Preflight refuses a `models.yaml` that contains an Anthropic endpoint, and the run stops before any model call [S19] | unit | `src/orchestrator/preflight.test.ts` |
| M14.T03 | Preflight with a fake registry returning 401 raises a case (c) question `registry 401` and the run stops [§2 station 0, §5] | integration | `src/orchestrator/preflight.test.ts` |
| M14.T04 | Preflight with missing or production Potato credentials raises a case (c) question [§7c, AUTH-09] | unit | `src/orchestrator/preflight.test.ts` |
| M14.T05 | `buildStationList` returns the §2 order; with cut flags set, the watch station and UI reviewer are absent | unit | `src/orchestrator/stations.test.ts` |
| M14.T06 | Queue: only cards whose `dependsOn` are all committed are ready; ready cards come out by priority | unit | `src/orchestrator/queue.test.ts` |
| M14.T07 | Queue: two cards with overlapping `allowedFiles` (glob-aware) never run at the same time; disjoint cards do when `queue.parallel` is on | unit | `src/orchestrator/queue.test.ts` |
| M14.T08 | cut-4: with `queue.parallel = false`, concurrency is 1 | unit | `src/orchestrator/queue.test.ts` |
| M14.T09 | Merges happen one at a time even when cards finish together (no interleaved commits) [idea 8] | integration | `src/orchestrator/queue.test.ts` |
| M14.T10 | Failure loop: an integration failure produces a fix card, it enters the queue, and the line re-runs build → integration → acceptance; no commit happens from the failed state [S11] | integration | `src/orchestrator/loops.test.ts` |
| M14.T11 | `ask` accepts only cases a, b and c; any other value throws [§5] | unit | `src/orchestrator/questions.test.ts` |
| M14.T12 | A case (b) question pauses only its blocked cards; other cards keep committing; `factory answer` re-queues the blocked ones | integration | `src/orchestrator/questions.test.ts` |
| M14.T13 | Ceilings: a card over its spend or time ceiling moves up the ladder; the run over its ceiling enters freeze [§5] | unit | `src/orchestrator/ceilings.test.ts` |
| M14.T14 | Clock: `phase` is normal below 70%, focus from 70–90%, freeze at 90% or more; in focus the queue only starts cards for failing sealed tests [§5] | unit | `src/orchestrator/clock.test.ts` |
| M14.T15 | Freeze: queued cards are cancelled, running cards finish or park, then integration, merge gate, deploy and report run, and the branch is green | integration | `src/orchestrator/clock.test.ts` |
| M14.T16 | Parked card: a card that fails every ladder rung is parked, never merged, and the run report lists its criteria as "not done" [§5] | integration | `src/orchestrator/loops.test.ts` |
| M14.T17 | Resume: kill the orchestrator while a card is building; `factory resume` resets that card to its `startCommit`, keeps committed cards and finishes [§10] | integration | `src/orchestrator/resume.test.ts` |
| M14.T18 | **End to end (fake LLM):** `factory run sample-app --problem small-feature.md` gives `SPEC.md`, sealed tests red then green, commits, acceptance pass, merge gate pass, preview promoted and tagged, `RUN_REPORT.md`, and at least one `status.md` | integration | `test/e2e/pipeline.test.ts` |
| M14.T19 | End to end: no human question is raised and no file outside the run's allowed paths changed in the target | integration | `test/e2e/pipeline.test.ts` |
| M14.T20 | **live:** preflight `probeModels()` passes on the organizer's model list | live | `test/live/preflight.live.test.ts` |

## Manual checks (human tasks, no automated test)

- [ ] **Dress rehearsal (Sat AM):** a full run on a fresh feature in the real target, with zero human touches, inside the expected run window. Record start and end times, the number of requests per provider, and any question raised.
| M14.T21 | Preflight with both services off skips their checks, writes `services.json`, puts the notes at the head of `RUN_REPORT.md`, and does not fail; `sunset: on` with no account stops the run naming the missing vars | integration | `src/orchestrator/preflight.test.ts` |
