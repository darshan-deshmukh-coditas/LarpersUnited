# Factory handover

## December 12 (later): production wiring finished

Branch `finish-wiring` (one commit on top of `283eea3`; nothing pushed). The three wiring gaps from the update below are closed:

- **Login tests run in integration.** `src/orchestrator/login.ts` + `integration.ts`: when the sealed vault holds M05's login file, the station picks the app's port first, starts the Potato **stub** on it, starts the app copy with the stub's `POTATO_*` env (`startApp` now takes `env`), runs the 7 tests and turns each failure into a `login` failure (test number, rule, expected/observed, never test source) that becomes a fix card. Sign-in routes come from SPEC.md's `loginRoutes`; the protected page/API default to `/dashboard` and `/api/me` because the spec has no field for them. If the app cannot start the tests are skipped with an `integration.note` event, as for the UI tests.
- **Per-card gate results reach the merge gate.** `recordGateRun` (`src/release/checks.ts`) writes every gate that let a card land into `state.gates` (with the test count for `run-checks`). The merge gate now requires every registered gate for the services that are on, plus `integration` and `acceptance` (`line.ts`).
- **The UI reviewer gets its evidence.** `src/orchestrator/ui-review.ts`: for a card that touches a page/form/table/overlay, the app starts from the card's worktree in dev mode, the harness takes screenshots at 375 and 1440 px and runs axe (and Sunset's screen checks when Sunset is on), and the vision model reviews them. `reviewCard`'s `gates` and `ui` deps now receive the worktree context. Capture is skipped with a `review.ui_skipped` event when the app, the browser or a vision model is unavailable: the UI review is a cut-2 extra and never costs a card an attempt. Only page `/` is captured.
- **Email sign-in next to SSO** in the `login-good` fixture (opt-in `emailLogin` option; `EMAIL_LOGIN_USER` / `EMAIL_LOGIN_PASSWORD` env in `server.js`): scrypt-hashed passwords, signed HttpOnly session cookie, one generic error, 5 failures lock an email for 15 minutes. Without the option the app is SSO only and the 7 login tests are unchanged. It is **not** wired into the planner or the rule cards (generated apps still get Potato SSO only).
- **Dashboard redesign** (`dashboard/`): Coditas brand palette, Urbanist + Inter bundled via `@fontsource-variable`, light and dark, responsive to 375 px. Behaviour and test ids are unchanged. ESLint ignores `dashboard/` (pre-existing).
- **Config for a machine with only free model keys:** `services.sunset` is `auto` (was `on`, which stops preflight without registry credentials); the `fast` and `vision` pools got extra fallbacks (`models.yaml`), because the free tiers answer 503/429/timeouts intermittently and a pool with one model fails the probe.
- A `.env` template exists locally (git-ignored). Potato and Sunset values are blank, so both services are off.

## December 12 update

PRs #17 and #18 are on `main` at `7a7655f`. The dashboard command and Stop button, slow test project, and fixture cache changes are already on that branch. The local work below builds on that commit.

- Preflight saves the M10 repository map in the run folder. The planner reads it on both planning attempts. Older runs can resume with their existing file listing.
- Detailed mode's Logs tab includes masked coder prompt snapshots from `logs/prompts/`, named by card and attempt.
- Release smoke tests pick up a target's optional `journeys/login.spec.ts` and `journeys/primary-flow.spec.ts`. Additional journeys can be listed in `release.journeys`.
- A dashboard rehearsal in Edge launched the real factory CLI against a scratch Git target. Preflight asked about missing Sunset registry credentials. The answer submitted through the UI was still present after reload. Answering a question saves the response. A stopped run requires Resume after the underlying problem is resolved.
- The status timing check, the M07.T09 envelope check in `src/agents/spec.test.ts`, and the integration suite including M08.T10 passed locally.

The open production wiring work is the UI reviewer's screenshot and gate inputs, integration login tests, and recording per-card gate results for the merge gate. A provider-backed build and deployment rehearsal still needs credentials.

## December 11 handover (historical)

Branch: `integrate-real-modules` (from `main` @ c534893, after merging PRs #12–#16). **All work below is uncommitted** until the next session commits it (step 1 of the plan).

## Read this first: environment gotchas

- **Run vitest from an UPPERCASE drive path:** `cd "C:/Users/Coditas-Admin/Desktop/LarpersUnited"`. A lowercase `c:\` cwd (the default Claude Code cwd here) makes every test file fail with "Vitest failed to find the runner". Same failure inside `.claude/worktrees/*` (nested node_modules) — work in the main checkout.
- **Never run two heavy test runs at once** (e2e, harness, release, m06). They fight over ports and the 4-core machine; with `hookTimeout` 300 s and e2e 900 s, collisions look like hour-long hangs.
- **Leftover processes:** a timing script `scratchpad/timeall.sh` kept spawning per-file vitest runs after its agent ended. It was killed at handover; verify none remain (`Get-CimInstance Win32_Process | ? { $_.CommandLine -match 'timeall|eslint|vitest' }`). Before a full run, check for leftover processes: `Get-CimInstance Win32_Process -Filter "Name='node.exe'"`. Earlier agents leaked a sunset-app Vite dev server and a per-file timing loop (`timeout.exe 300 node ... --reporter=json --outputFile=...scratchpad/json/...`). Kill those.
- Never commit `.env` or secrets (global rule). There is no `.env` on this machine yet.

## What was done

1. **Merged** PRs #13 (M13), #14 (M12), #15 (M11), #16 (M14, conflicts in `src/cli.ts` and `test/support/fake-llm.ts` resolved). No branch protection on main.
2. **Stubs removed; real modules wired** (`src/orchestrator/stubs/` deleted):
   - `src/orchestrator/line.ts`: real M10 `installPacker`, M11 `installReviewer` and `createAcceptanceStation` (coder models are the `code-S` pool), M12 merge gate (`required: ["integration","acceptance"]`), deploy and watch, M13 `writeRunReport`, M07 replan hook, Potato stub lifecycle (`previewPotato`, `withTeardown`), and **`.env` keys passed to the OpenCode child** (`openCodeEnv`, which also maps `ZAI_API_KEY` to `ZHIPU_API_KEY`). Tests: `src/orchestrator/line.test.ts`.
   - `src/orchestrator/stations.ts`: real result semantics. M11/M12 queue their own fix cards; the line only decides whether to loop (`fromRollback`). The integration gate records the `tests` count, which the merge gate requires. `dropCards` parks queued fix cards when no fix round is left.
   - `src/orchestrator/queue.ts`: after a replan split, dependents are re-pointed to the last part.
   - `src/orchestrator/preflight.ts`: real `buildRepoMap` and `writeAgentsMd`.
   - `src/cli.ts`: real reporter (detached process, killed on stop), `maybeStartDashboard`, `writeRunReport`.
   - `src/status/trail.ts`: uses M11 `NOTES_FILE`, `SERVICES_FILE`, and M12 rollback event `deploy.rolled_back`.
3. **Tests updated:** `test/support/line-deps.ts` fakes now mimic real M11/M12; orchestrator line tests pass (11/11). `test/e2e/pipeline.test.ts` uses the real M10–M13 modules plus a real local-preview deploy and **passed (1/1, ~665 s)**. `test/fixtures/e2e/script.json` answers the reviewer, acceptance and watch prompts.
4. **Test speed:** the "cycle" was 4 test files importing `ITEMS_SPEC` from `spec.test.ts`, which re-ran the whole spec suite 5×. Moved to `test/support/items-spec.ts`.
5. **Added:**
   - `.github/workflows/ci.yml` (never run yet)
   - `scripts/doctor.ts` + `npm run doctor` (`--probe`, `--target <dir>`); `scripts/doctor.test.ts` is unverified
   - `docs/LIVE_RUN.md` (demo runbook)
   - `docs/FACTORY_GUIDE.md` updated with module wiring
   - `plans/*/STUBS.md` turned into integration logs
   - `demo/` (4 problems + `README.md` script)
   - `docs/PITCH.md`
6. **Dashboard: the core is built; it is meant to be the ONLY interface.**
   - **Start:** `npm run dashboard` builds the factory and the dashboard, then starts the home server on http://127.0.0.1:4317. `npm run dashboard:serve` starts it if both are already built.
   - **How runs launch:** each run is a separate detached process, `node dist/cli.js resume <runId> --target <target>`, so `npm run build` must come first (otherwise the start button returns 503). Only one active run at a time (409); the build hooks are process-global.
   - **Read routes (GET):**
     - `/api/health`, `/api/runs`, `/api/stages`, `/api/run?run=`
     - `/api/cards/:id`, `/api/spec`, `/api/report`, `/api/questions`, `/api/envelopes`, `/api/logs/:name`
     - the old `/api/snapshot|events|models` still work
   - **Write routes (POST):** loopback Host only, Origin must match, JSON content type, zod-validated.
     - `POST /api/runs {target, problem}`
     - `POST /api/runs/:id/answer {questionId, text}`
     - `POST /api/runs/:id/resume`
   - **UI:**
     - Simple mode (default): plain headline, progress bar, steps, criteria checklist, questions, preview link, resume, report.
     - Detailed mode: clickable pipeline with explanations, KPI tiles, and tabs for Overview, Cards (with a drawer per card), Timeline (filterable), Models & cost, Spec & report, and Logs.
     - Top bar: run picker, a questions badge, and a New-run form (folder, problem, .md upload).
   - **Files:**
     - server: `src/status/{run-view,actions,home,server}.ts`, `src/status/server.actions.test.ts`
     - dashboard: `dashboard/src/{Views,ui,Markdown,App,api}.tsx/ts`
     - also: `run-report.ts` (exports `criteriaStatus`), `package.json` scripts
   - **Verified:**
     - dashboard: vitest 5/5, tsc clean, `npm run build` OK
     - root: tsc clean
     - `src/status`: 34/35 tests; the failure was `cli.status.test.ts` timing (minutes ticking). It is now masked, but the masked version has not been re-run.
   - **NOT done or verified:**
     - never opened in a browser; a real launch from the UI has not been done (tests use a fake launcher)
     - no `factory dashboard` CLI subcommand (call `startHome` from `src/status/home.ts`)
     - no Stop-run button
     - prompts are not shown (the trail doesn't store them)
     - runs started outside the dashboard have no `logs/process.json`; their running/stalled state is guessed

## Known open items (priority order)

1. **Commit and push** this branch, then open a PR to main.
2. **Dashboard:**
   - re-run `npx vitest run --project default src/status src/cli.status.test.ts`
   - then `npm run build && npm run dashboard` and open http://127.0.0.1:4317 in a browser
   - start a real run from the UI against a scratch target (fake keys are fine, to see it reach preflight and stop with a question); check that the question shows and can be answered
   - add the `factory dashboard` subcommand and a Stop-run button
3. **`src/cli.status.test.ts`:** the timing flake is masked; confirm it passes.
   - Last lead verification run (`src/orchestrator src/agents src/cli.status.test.ts`, under heavy machine load): **200/201 passed**.
   - The only failure was `src/orchestrator/integration.test.ts` M08.T10: it got `{source:"regression", test:"test count"}` instead of the sealed AC-4 failure. Not touched by our changes; probably load/timeout making the suite count drop below baseline. Re-run it alone and fix it if it is real.
4. **`src/agents/plan.test.ts`:** "M07.T09 saves every model output as an envelope" failed once (`['spec-writer','spec-writer']` vs 3 entries). Re-run now that the spec suite isn't duplicated; fix it if it is real.
5. **Formatting:** ~30 files fail `prettier --check`. Run `npx prettier --write` on the changed files once edits settle. Lint (`npm run lint`) has no result yet: it took more than 15 min, and the one finished attempt failed only because `-f unix` is no longer bundled with ESLint (use the default formatter or `-f compact`). Check that the eslint ignores exclude `.claude/worktrees/**`, `var/**` and `dashboard/dist`.
6. **Full suite:** run once, alone: `npm test`. Then do the speed work the investigation proposed:
   - a `slow` vitest project for the harness/perf, app-runner, run-harness, m06, red-green, run-checks/baseline, release deploy/rollback/docker and msw-states tests
   - a cached `tmpRepo` git template
   - `maxWorkers` 2–3
7. **Live demo blockers** (`docs/LIVE_RUN.md`):
   - no `.env`: needs provider keys, at least NVIDIA and Gemini, plus Groq, OpenRouter and OpenCode
   - install `gitleaks` (`winget install Gitleaks.Gitleaks`) and `semgrep` (`pip install semgrep`)
   - run `npm run build`, then `npm run doctor -- --probe`
   - copy the sample app outside the repo as the target
   - do a full rehearsal run tonight (30–75 min) and keep it as a fallback
8. **Wiring gaps, not blocking the demo:**
   - the UI reviewer never runs: no screenshots or gate output are fed to `installReviewer`
   - login tests are not wired into integration
   - the planner doesn't use the M10 repo map
   - `rules/coditas/JOURNEYS.md` has no "Key journeys" section
   - per-card gates are not recorded run-wide (the merge gate checks only integration and acceptance)
