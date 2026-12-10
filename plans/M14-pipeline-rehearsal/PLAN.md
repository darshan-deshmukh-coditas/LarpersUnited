# M14 Pipeline assembly and rehearsal: PLAN

## Goal

Join every station into one line that runs alone from a problem statement to a deployed, reported branch. This module adds:
- the preflight station;
- the real state machine with its failure loops;
- the card queue, with parallel cards only where it's safe;
- human questions that don't stop the line;
- `resume`, the spend and time ceilings, and the run clock.

It then proves the whole line twice: once end to end with the fake LLM on the sample app, and once in the Saturday-morning dress rehearsal with the organizer's real model list and zero human touches.

## Spec references

- §2 workflow flowchart and the station table (stations 0–10, in this order)
- §2 station 0 Preflight: model probes, the Sunset registry login and `npm ci`, the 401 stop, the baselines (test count, lint, screen check), the repo map
- §0 rules table: "Free or open models only" (preflight asserts it) [S19], "Hands off" (`run`, `status`, `answer` and `resume` only) [S19]
- §1 idea 1 (code runs the line), idea 8 (branch always green, thin end-to-end slices first)
- §3 `AGENTS.md` written into the worktree by preflight
- §5 the escalation ladder, stuck detectors, "a human is asked only when" cases (a), (b) and (c), "the factory keeps working on other cards while it waits", spend and time ceilings, the run clock (70% and 90%), "parked card never merges partly; listed as not done"
- §7c "Real Potato, once, in preflight" (`client_credentials`); AUTH-09
- §8 Orchestrator: "a plain state machine plus a `p-queue` per pool"
- §9 Sat AM: "Dress rehearsal on a fresh feature end to end; swap in the organizer's model list". Done when "a full run with zero human touches, inside the expected run window"
- §9 cut list: parallel cards (cut-4)
- §10 Risks: models vanish (`resume`), the clock runs out, Claude used by accident

## Depends on

All modules, M00–M13. M14 owns no station logic of its own except preflight. It wires the others in.

## Scope

**In**
- **`src/orchestrator/preflight.ts`** (`preflightStation`, station 0, word "understand"):
  1. `probeModels()` (M02). Every pool needs at least one healthy tool-calling model.
  2. Assert that no Anthropic endpoint is in `models.yaml`, and that the tools the gates need are installed: `gitleaks`, `semgrep`, `opencode` and Playwright's Chromium. A missing tool is a case (c) question.
  3. Run `scripts/npm-login.sh`, then `npm ci --prefer-offline`. A 401 or an unreachable registry raises a case (c) question and stops the run.
  4. `checkPotatoCredentials()` (M05). This checks that non-production credentials are loaded (AUTH-09) and makes one real `client_credentials` call.
  5. `baseline.capture(target)` (M03). This records the test count, the lint baseline (including the Sunset lint violations from M06) and the screen-check baseline (M04/M06).
  6. `buildRepoMap(target)` (M10).
  7. Write `AGENTS.md` into the base worktree (M10).
- **`src/orchestrator/stations.ts`:** the ordered station list for `runPipeline`:
  - preflight → spec (M07) → sealed tests ∥ plan (M08, M07) → plan checker → build loop (queue + M03 `runCard`, with M11 review) → integration (M08) → acceptance (M11) → merge gate → deploy → watch (M12) → report (M13).
  - **Failure loops:** integration failures, acceptance gaps, deploy or watch rollbacks all go through `fixer.fromFailures` and back into the queue as fix cards, then the line runs build → integration → acceptance again. There is never a path from a failed gate to a commit [S11].
- **`src/orchestrator/queue.ts`:**
  - one `p-queue` per model pool;
  - ready cards are the ones whose `dependsOn` are all committed, ordered by priority (thin slices first, idea 8);
  - cards run in parallel only when their `allowedFiles` are disjoint (**cut-4**: concurrency 1);
  - cards merge one at a time.
- **`src/orchestrator/questions.ts`:**
  - `ask(ctx, { case: "a" | "b" | "c", text, blocks: cardIds[] })` writes the question to `state.json` and an event. Any other case is refused;
  - the questioned cards are paused while all other cards keep going;
  - `factory answer` resumes them.
  - Case (c) during preflight stops the run, because nothing can proceed.
- **`src/orchestrator/ceilings.ts`:** spend and time ceilings per card and per run, from config. Going over moves the card to the next ladder rung or parks it. Going over the run ceiling triggers freeze.
- **`src/orchestrator/clock.ts`:**
  - the run window comes from config (open question 5);
  - at 70% the queue stops starting cards for lower-priority criteria and only takes fix cards for failing sealed tests;
  - at 90% it freezes: no new cards; final integration, merge gate, deploy, report.
- **`resume`:** reopens `state.json`. Cards in `building` are reset to their `startCommit` and re-queued; committed cards stay. The reporter is respawned (M13).
- **The end-to-end test:** the sample app plus the fake LLM replaying a recorded script, for one small feature, from `factory run` to tagged and promoted, with `RUN_REPORT.md`.
- **The dress rehearsal (human-run):** a fresh feature on the real target with the organizer's model list, zero touches.

**Out**
- Any new station behaviour; that lives in M02–M13. M14 changes those modules only through their public functions.

## Design

```ts
// src/orchestrator/stations.ts
buildStationList(cfg): Station[]          // order above; cut flags remove watch/dashboard/UI reviewer
// src/orchestrator/queue.ts
class CardQueue { add(card: Card): void; ready(): Card[]; runUntilEmpty(ctx): Promise<QueueResult> }
canRunTogether(a: Card, b: Card): boolean // allowedFiles disjoint (glob-aware)
// src/orchestrator/questions.ts
ask(ctx, q: { case: "a" | "b" | "c"; text: string; blocks: string[] }): Question
// src/orchestrator/clock.ts
phase(now, clock): "normal" | "focus" | "freeze"   // <70%, 70–90%, ≥90%
```

- **Order of events at freeze:** cancel the queued cards, let running cards finish or time out, park whatever is unfinished, then run integration, merge gate, deploy and report. Because the branch is always green, this order is safe.
- **Config** lives in `factory.config.yaml`: run window, ceilings, cut flags (`reviewers.ui.enabled`, `dashboard.enabled`, `queue.parallel`, `release.watch.enabled`, `spec.council`, `harness.lighthouse`).

## Done when

- A full run with zero human touches, inside the expected run window (§9 Sat AM dress rehearsal), using the organizer's model list swapped into `models.yaml`.
- The end-to-end test passes on the sample app with the fake LLM: problem → `SPEC.md` → sealed tests red → cards → commits → sealed tests green → acceptance → merge gate → deploy → promote → `RUN_REPORT.md`, with `status.md` written during the run.
- Preflight stops with a case (c) question on a registry 401 or missing Potato credentials, and refuses an Anthropic endpoint.
- A card that climbs the whole ladder is parked, and the run still finishes green with that card's criteria "not done" in the report.
- A question about one card doesn't stop other cards. `factory answer` unblocks it.
- Killing the orchestrator mid-build and running `factory resume` finishes the run without redoing committed cards.
- At 90% of the window the line freezes and still ships a green, deployed branch with a report.

## Risks

- **The organizer's model list arrives late or differs.** `models.yaml` is config, and the swap is its own task. Preflight probes prove each model works before the run starts.
- **Rate limits during the rehearsal burn Saturday's daily quota.** Rehearse on Saturday morning with the smallest feature possible, and count the requests per provider in the rehearsal report.
- **Wiring bugs only appear end to end.** The fake-LLM end-to-end test is written first and kept green after every wiring task.

## Fallback when a service is off

Preflight (station 0) starts by calling `resolveServices` and writes the result to `<run>/logs/services.json` and the notes to the head of `RUN_REPORT.md`. It then runs only the checks for the services that are on: the Potato `client_credentials` call for `full`, and the registry login, `npm ci` and Sunset baselines for `on`. A non-empty `missing` list stops the run as a missing secret (spec §5, case c). `off` is never an error. The dress rehearsal is run twice: once with both services off (the floor), and once with them on if the credentials exist.
