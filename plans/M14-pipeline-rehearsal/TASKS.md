# M14 Pipeline assembly and rehearsal: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M14.01 End-to-end test scaffold (red first)
- [x] Status
  Note: the feature is the items-filter fixture (it already has a SPEC.md and a correct patch from M08). The fake LLM gained a `respond` hook so one server replays every station by system prompt.
- **Files:** `test/e2e/pipeline.test.ts`, `test/fixtures/e2e/small-feature.md`, `test/fixtures/e2e/script.json` (recorded fake-LLM answers per station)
- **Tests:** M14.T18, M14.T19
- **Steps:**
  1. Write the end-to-end test against the sample app.
  2. Record a fake-LLM script for one small feature, for example "add `GET /api/items/:id` and a detail page".
  3. The test stays red until M14.09. Run it after every wiring task to see how far it gets.
- **Done when:** the test runs and fails at the first missing station, not at setup.

### M14.02 Run config and cut flags
- [x] Status
  Note: `queue.parallel` is now a boolean (off by default, cut-4) plus `queue.concurrency` and `queue.answerWaitMinutes`; `run` gained `focusAt`, `freezeAt` and `maxFixLoops`. Typecheck/lint not run on request (run at the end of all modules).
- **Files:** `factory.config.yaml`, `src/core/config.ts` (run section)
- **Steps:**
  1. Add the run window, ceilings per card and per run, and the cut flags: `spec.council`, `reviewers.ui.enabled`, `dashboard.enabled`, `queue.parallel`, `harness.lighthouse`, `release.watch.enabled`.
  2. Validate the new section with Zod.
- **Done when:** the config loads, and an unknown flag fails with a clear message.

### M14.03 Preflight station
- [x] Status
  Note: the Anthropic assert runs before the probes, so a forbidden endpoint is refused before any model call (T02). `buildRepoMap`/`writeAgentsMd` were STUB(M10); now M10's real `src/context/repo-map.ts` and `agents-md.ts`.
- **Files:** `src/orchestrator/preflight.ts`, `src/orchestrator/preflight.test.ts`
- **Tests:** M14.T01, M14.T02, M14.T03, M14.T04
- **Steps:**
  1. Run, in order: `probeModels()`; the Anthropic assert; `npm-login.sh` then `npm ci --prefer-offline`; `checkPotatoCredentials()`; `baseline.capture(target)` (tests, lint including Sunset, screens); `buildRepoMap(target)`; `writeAgentsMd(baseWorktree)`.
  2. A 401, unreachable registry or missing credentials raises a case (c) question and stops the run.
- **Done when:** M14.T01–T04 pass.

### M14.04 Questions
- [x] Status
  Note: M07's spec station already writes case (a) questions in the same shape (no blocked cards: the assumption is followed); the ladder's park step asks case (b) through the queue's `onParked`.
- **Files:** `src/orchestrator/questions.ts`, `src/orchestrator/questions.test.ts`
- **Tests:** M14.T11, M14.T12
- **Steps:**
  1. Write `ask` for cases a, b and c only. It writes `state.json` and a `question.asked` event, and marks the blocked cards as paused.
  2. The `answer` CLI (M01) sets the answer and re-queues the paused cards.
  3. Wire M07's spec judge (case a) and the ladder's park step (case b) to `ask`.
- **Done when:** M14.T11 and M14.T12 pass.

### M14.05 Card queue
- [x] Status
  Note: a small per-pool limiter replaces `p-queue` (no new dependency). M11 `hooks.review` was STUB(M11) and M10 `hooks.pack` M03's stub; the line now installs M10 `installPacker` and M11 `installReviewer`. `hooks.replan` is still M03's parking stub in the line (M07 `registerReplanHook` not called).
- **Files:** `src/orchestrator/queue.ts`, `src/orchestrator/queue.test.ts`
- **Tests:** M14.T06, M14.T07, M14.T08, M14.T09
- **Steps:**
  1. Write `CardQueue`, with one `p-queue` per model pool and a dependency-ready filter sorted by priority.
  2. Write `canRunTogether`, which checks for disjoint globs.
  3. Hold a merge mutex so commits land one at a time.
  4. Each card runs through M03 `runCard`, with M11 `hooks.review`, M10 `hooks.pack` and M07 `hooks.replan`.
- **Done when:** M14.T06–T09 pass.

### M14.06 (cut-4) Parallel cards
- [x] Status
- **Files:** `src/orchestrator/queue.ts`
- **Tests:** M14.T07 (parallel case)
- **Steps:** When `queue.parallel` is on, raise concurrency to the pool budget for cards that `canRunTogether` allows. Leave it off by default until the rehearsal proves it safe.
- **Done when:** the parallel case of M14.T07 passes.

### M14.07 Ceilings and run clock
- [x] Status
  Note: M03's ladder already parks a card over its whole budget; M14 passes the per-rung time share as the session timeout so a slow attempt moves up a rung.
- **Files:** `src/orchestrator/ceilings.ts`, `src/orchestrator/clock.ts`, tests
- **Tests:** M14.T13, M14.T14, M14.T15
- **Steps:**
  1. Track spend and minutes per card and per run, using the router usage and events.
  2. A card over its ceiling goes to the next ladder rung.
  3. Write `phase()`.
  4. In focus, the queue only takes fix cards for failing sealed tests.
  5. At freeze, cancel the queued cards, park the unfinished ones, and jump to integration.
- **Done when:** M14.T13–T15 pass.

### M14.08 Station list and failure loops
- [x] Status
  Note: steps sharing an [S4] word are grouped into one station per word (M01's state machine tracks stations by name). Merge gate, deploy, watch were STUB(M12) and `writeRunReport` STUB(M13); all four are now the real `src/release/` and `src/status/run-report.ts` code.
- **Files:** `src/orchestrator/stations.ts`, `src/orchestrator/loops.test.ts`, `src/orchestrator/stations.test.ts`
- **Tests:** M14.T05, M14.T10, M14.T16
- **Steps:**
  1. Write `buildStationList(cfg)` in the §2 order: preflight, spec, sealed tests and plan, plan checker, build (queue), integration, acceptance, merge gate, deploy, watch, report.
  2. Route integration failures, acceptance gaps and rollbacks through `fixer.fromFailures` into the queue, then loop back to build.
  3. Parked cards are reported as "not done" through `writeRunReport`.
- **Done when:** M14.T05, M14.T10 and M14.T16 pass.

### M14.09 `run`, `resume` and the reporter
- [x] Status
  Note: the `factory` binary uses `defaultLine` (`src/orchestrator/line.ts`); `buildProgram` without deps keeps the no-op stations for M01's tests. The reporter and dashboard were STUB(M13); `BINARY_DEPS` now uses M13 `spawnReporter`, `maybeStartDashboard` and `writeRunReport`.
- **Files:** `src/cli.ts`, `src/orchestrator/resume.test.ts`
- **Tests:** M14.T17, M14.T18, M14.T19
- **Steps:**
  1. `run` creates the run, spawns the M13 reporter and starts the dashboard server if it's enabled, then runs `buildStationList`.
  2. `resume` reopens the run. It resets cards in `building` to their `startCommit`, respawns the reporter and continues.
- **Done when:** M14.T17 passes, and the end-to-end tests M14.T18 and M14.T19 pass.

### M14.10 Swap in the organizer's model list
- [ ] Status
  Waiting for the organizer's list. `test/live/preflight.live.test.ts` (T20) is written; run `npm run test:live` once `models.yaml` is swapped.
- **Files:** `models.yaml`
- **Tests:** M14.T20
- **Steps:**
  1. Replace the pools with the organizer's free model list, keeping the family rules.
  2. Run the live preflight probe.
  3. Note which models failed the tool-call probe and were dropped.
- **Done when:** M14.T20 passes on the day's list.

### M14.11 (human) Dress rehearsal
- [ ] Status
- **Do:**
  1. On Saturday morning, run `factory run <target> --problem <fresh small feature>` with the day's `models.yaml`. Touch nothing.
  2. Watch `status.md` and the dashboard.
  3. Record the start and end times, the requests per provider, and any question raised.
  4. Warm the npm cache for `--prefer-offline`.
- **Done when:** a full run finishes with zero human touches inside the expected run window (§9 Sat AM), and the results are noted here.

### Fallback notes (services off)

- **M14.03** (preflight): run only the steps for services that are on. Do `npm-login.sh` + `npm ci --prefer-offline` only when `sunset` is `on` (a plain `npm ci` otherwise) and `checkPotatoCredentials()` only when `potato` is `full`. Write `<run>/logs/services.json`. Only a non-empty `missing` list raises the case (c) question.
