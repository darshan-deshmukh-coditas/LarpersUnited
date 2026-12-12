# Handover — keep this file current

Last updated: 2026-12-12 morning IST. Branch: `integrate-real-modules`. Merged to main: PRs #17 and #18. Every commit after #18 is pushed to this branch but **not PR'd yet**.

## NOW (2026-12-12 afternoon): ready for the real run

- Model setup: `FACTORY_MODEL_MODE=mixed` (option C). Free roster first in every pool, the event model
  (`FACTORY_SINGLE_*`, qwen3-coder-next@event) last as overflow. `FACTORY_MIXED_EVENT=first` reverses it.
- Speed: cards that share files build in parallel (`FACTORY_SHARED_FILES`, default on; union merge +
  re-gate on landing). Concurrency 10. The coder writes code and tests only; the gates run them.
- Fixed today: the coder wrote into the factory repo (OpenCode follows `PWD`; now set to the worktree,
  worktrees live in `../factory-worktrees`); timed-out or cut-short sessions keep and gate their code;
  ladder-parked cards no longer ask a person; a building card counts as progress on the Floor.
- Rehearsal run 20261212-074840-550b9e stopped on purpose before the real run (to save free budgets);
  no card committed in it.
- For the real run: set `FACTORY_FLOOR_URL`, `FACTORY_FLOOR_TOKEN` (and `LOG_POST_URL` if given) to the
  organisers' values; they still point at the local mock. Start from the dashboard (4318): Open repo with
  the GitHub URL, then Run live with the requirements.

## CI (2026-12-12 ~12:40 IST)

CI on main was red from `57b1623` to `f52ca6d` because of lint, Prettier and 3 stale tests. It is fixed on branch `claude/fix-ci-red-adc355`; see REHEARSAL_LOG.md. Before pushing, run `npm run lint` and `npm run format:check`: `test/m00/check.test.ts` runs both.

## LATEST (2026-12-12 ~11:25 IST): Factory Floor reporting, watchdog, masked repo logs

Built from the event slides and the reporting guide (not committed yet):
- `src/status/floor.ts`: Factory Floor messages: `pipeline` at the start, `heartbeat` every 60 s (and at once on a stage/status change), `done` at the end of a finished run. Built from run files only, no model. Masked before sending. Trail: `<run>/logs/floor-posts.jsonl`, `<run>/logs/floor-last.json`.
- It runs inside the existing detached reporter process (`dist/status/reporter.js`), on its own timer. `finalReport` sends `done` (or the real final status).
- `src/status/watchdog.ts`: a second detached process, spawned with the reporter. Every 120 s it checks `floor-last.json`; if older than 150 s it sends a heartbeat itself and restarts a dead reporter. It is deterministic, with no model. Checks go to `<run>/logs/watchdog.jsonl` and `FACTORY_WATCHDOG_POST_URL`.
- Masking (`src/telemetry/redact.ts`): every log line also masks emails and the organisation names (stored base64; more with `FACTORY_MASK_WORDS`). The redactor now reads `.env` values too (they were not in `process.env`).
- The verbose log now mirrors to `<target>/factory-logs/<runId>/` (the slides' folder), and `startRunTelemetry` is wired into `cli.ts drive()`.
- Local mock of the judges' server: `node tools/floor-mock/server.mjs` (launch.json "floor-mock"), page at http://127.0.0.1:8787. It shows the tile, heartbeats, verbose logs and watchdog checks, flags leaks, and prints every message to its console. `.env` points at it (FACTORY_FLOOR_URL / LOG_POST_URL / FACTORY_WATCHDOG_POST_URL); swap these for the organisers' URL and token on the day.
- Fixed the 3 tsc errors; `npx tsc --noEmit` is clean; `dist` rebuilt.
- Push to main (`src/github/main.ts`, `FACTORY_GITHUB_MAIN=on`, `factory push-main`): tested on a local bare repo. It merged with the factory identity, added `factory-logs/<runId>/` and pushed.
- New GitHub issues (`src/github/issues.ts`) go to `<run>/inbox/issue-<n>.json` and then ChangeIntake. It polls every 60 s while a run is alive.
- TODO, added 2026-12-12 by Gaurav, in priority order:
  1. Parallel cards: the DAG already exists (`dependsOn` in queue.ts). Set `queue.parallel: true` in factory.config.yaml and test it in a rehearsal; watch rate limits with one model.
  2. "Task is stuck" questions come from a fixed template (stations.ts `onParked`). Put the card's last failure (gate or test output) into the question so a human can answer it.
  3. (low) The dashboard KPI cards (Cards, Criteria, Tests, Commits, ...) do not update live.
- Older to-do items: a push-to-main mode, picking up GitHub issues as tasks, committing `factory-logs/` with the run, Sunset rules, a Playwright step, and FACTORY.md. Lint and tests not run yet (planned for the end).

## EARLIER (2026-12-12 ~10:50 IST): many parallel agents, uncommitted, read `docs/agent-notes/INDEX.md` first

About 16 subagents are building, at the same time and not yet committed:
- the GitHub workflow;
- task queues and tasks added mid-run;
- verbose logs sent to an HTTP endpoint;
- a single-model `.env` switch;
- the run blocker fixes;
- dashboard items A5-A12;
- a README for a layperson.

Progress per area is in `docs/agent-notes/*.md`. Do not start a new run until `dist` is rebuilt clean (a build at 10:45 emitted a broken `dist/agents/spec.js`).

## RIGHT NOW (2026-12-12, about 10:00 IST): start here

Gaurav is out of Claude usage. **Darshan takes over the dashboard and factory fixes** from the TODO below. Read these first:
- `docs/research/multica/NOTES.md`: Multica screenshots, how Multica builds its UI (from its source code), and our gaps.
- The screenshots in `docs/research/multica/` (board, detail panel, activity timeline).
- `docs/REHEARSAL_LOG.md`: the last entries are today's free-model run.

### State

**Merged to main:**
- #19: dashboard, configurable models, CI on 4 shards (about 4.5 min).
- #20: status posting and fast failover.
- #21: the planner re-plans while it improves.

**On the branch `integrate-real-modules`, not merged yet:**
- this handover;
- the research notes;
- `src/status/output.ts` (written and type-checked, not wired in; see A1).

**Free-model run 4:**
- `20261212-020858-aff57c`, on `Desktop/factory-rehearsal/sample-app-filter` (problem: filter items by name).
- It passed preflight and spec; there was one human answer (debounce about 300 ms).
- It stopped at plan twice; that is now fixed. It was resumed about 09:50 with the fix.
- Check it in the dashboard (`http://127.0.0.1:4317`) or with `node dist/cli.js status --target <target>`.

**`.env`:** `FACTORY_TEST_CLAUDE` is **off**, so only free models run. Never commit `.env`.

**Darshan's dashboard looks different** because `dashboard/dist` is not in git. To fix it:
1. `git pull`
2. `npm ci && npm run build`
3. `cd dashboard && npm ci && npm run build`
4. restart `npm run dashboard`

### TODO for Darshan, in priority order

Everything Gaurav raised on 2026-12-12. **A** = dashboard, **B** = factory behaviour, **C** = event day.

**A. Dashboard: make it show what is happening and what was produced** (shadcn/ui; Multica is the model; never Sunset UI)

1. **Show the output.**
   - Wire `src/status/output.ts` into the server:
     - in `cardDetail` (run-view.ts), add `output: cardOutput(store.target, row.commit)` when the card has a commit;
     - add `GET /api/output?runId=` → `runOutput(target, runId, store.dir)`.
   - In the card panel: a **PR-style card** with the commit subject, `+added −removed`, the file list and the collapsible patch.
   - A run **Output** tab:
     - the branch `factory/<runId>` and whether it is merged into main;
     - each commit with its diff;
     - `SPEC.md` and `RUN_REPORT.md` rendered.
   - Today the code sits on `factory/<runId>` and nobody can see it.
2. **A live status line that is always visible** in the run header:
   - "Working · Planner · gpt-oss-120b · 12 s",
   - "Waiting for your answer: <question>",
   - "Stopped: <reason in one sentence> [Resume]", or
   - "Done".
   - Also "last activity N s ago".
   - Needs a `model.start` event from the router (`Router.send`, before the call) and an `activity` field in `runDetail`. The stop reason comes from the last `station.end` with `ok:false` (`data.note`) or from `run.failed`.
3. **"Working" only while the run's process is alive.**
   - The card panel still says "Fixer Agent is working" on runs stopped hours ago.
   - Use the run's `lifecycle`/`process.alive`, as `liveRunIds` does on the board.
4. **Plain sentences for every event, never raw JSON.**
   - Add to `EVENT_TEXT` in `dashboard/src/Workspace.tsx`: `fix.created` and every other event type seen in `events.db`.
   - The fallback is the event name in words, not `JSON.stringify`.
5. **Flag placeholder paths.** A card's allowed files or test command that is not a real path or command (for example "items page source file", "run the items page test suite") shows a red "not a real file" marker.
6. **Clickable chips.**
   - `AC-n` opens a popover with the criterion's text and its status.
   - The agent chip scrolls to its model calls.
   - The status chip explains the status.
   - Check every button in the UI actually does something: Gaurav found several that don't.
7. **Rebuild Activity as a Multica-style timeline** (see NOTES.md, "Findings from the code"):
   - **agent cards with content:**
     - the spec summary;
     - the plan as a checklist of cards;
     - the coder's commit as a PR card with the gate results (tests, lint, types, secrets) as ✓/✗ pills;
     - each reviewer's verdict with its findings and reasons;
     - test output on failure;
   - small status and handoff rows between them ("↳ handed to Review Agent");
   - fold routine events, **never fold failures**.
8. **More detail on cards:** attempts with model and outcome, tokens, time, the last gate result with its headline, and why a card is parked.
9. **Per-card Stop and Retry**, with a "now doing" line on running cards.
10. **`/api/board` is slow** (about 5 s with 4 runs): it builds a full run detail per run. Cache it, or build only the card rows.
11. **Overview and Details tabs** still use the old CSS under `.legacy`: redo them with shadcn. Add a **Report** tab.
12. **Preflight shows "Done"** even when it stopped the run.

**B. Factory behaviour: stop the indefinite pauses, finish on free models**

1. **Answering a question resumes the run.**
   - The run process **exits** on a question or a blocked step, and nothing restarts it.
   - In `src/status/server.ts`, after `answer()`, if no question is left open and `process.alive` is false, call the same resume path as `/resume`.
   - Do the same in the CLI `answer` command.
2. **A blocked step should degrade, not exit.**
   - Make the plan checker's style rules warnings, not blockers: "AC-n has no thin end-to-end slice (route + page)" stopped free-model planning.
   - Keep the hard checks: coverage, real files, file overlap.
   - The same applies to the spec judge: drop an off-topic draft instead of asking a question.
3. **The code never reaches main.** Decide what happens at the end of a run: merge `factory/<runId>` into main, or open a PR. Show that decision in the Output tab.
4. **Get one free-models-only run to the end** (run 4, or a fresh one) and log every blocker in `REHEARSAL_LOG.md`. Fast failover already works:
   - a dead model costs 45 s once and is then skipped for 5 min;
   - invalid JSON goes to the next model.
5. **Context management** (Gaurav asked):
   - the coder harness is **OpenCode** (`src/router/opencode.ts`); each attempt is a fresh session with a packed prompt (`src/context/packer.ts`);
   - the planner still reads a plain file list, not the repo map (`src/agents/repo-view.ts`): switch it to `map.md`;
   - Pi as a harness was raised: don't switch on event day; the coder sits behind one function, so it can be tried later.
6. **Older backlog:**
   - rule packs and Sunset should follow the target app;
   - check the suspicious sealed test `api/user.test.ts`;
   - add the coder transcript to the envelope;
   - the UI reviewer gets no screenshots;
   - login tests are not wired into integration.

**C. Event day (organisers' setup)**

1. **Status reports:** set `STATUS_POST_URL` (plus `STATUS_POST_TOKEN` and `STATUS_POST_FORMAT` if needed) in `.env` once the organisers give the URL. The reporter process posts the six-line block every 3 min and once at the end; check `logs/status-posts.jsonl`. It has not been tried against a real endpoint yet.
2. **Organiser models:** follow `docs/MODELS.md`: a key in `ORGANISER_API_KEY`, the `api` block for their request/response format, `"*@organiser"` in the pools, then `npm run doctor -- --probe`.
3. **Before the demo:** keep `FACTORY_TEST_CLAUDE` empty, delete `var/claude-test-spend.json`, and put gitleaks on PATH (the doctor FAILs without it).

## Status of the TODO above (Darshan's session, 2026-12-12 midday; branch `finish-wiring`)

**Done (tested; fast suite 760 passed):**
- **A1** output: `cardDetail.output`, `GET /api/output`, `GET /api/commits/<sha>`; PR-style card in the card panel; run **Output** tab (branch, merged badge, commits with patches, SPEC.md, RUN_REPORT.md). Files: `src/status/output.ts`, `dashboard/src/Output.tsx`.
- **A2** status line: `model.start` event from `Router.send` and `runOpenCode`; `runDetail.activity` (`src/status/activity.ts`); `dashboard/src/StatusLine.tsx` (working / waiting / stopped + Resume / done, last activity N s ago).
- **A3** "working" only while the run's process is alive. **A4** `EVENT_TEXT` covers every event type; the fallback is words, never JSON. **A9** `CardRow.doing` line on running cards. **A12** a stage that ended with `ok:false` shows as failed.
- **A10** `/api/board` caches each run's card rows by a cheap signature (state/event file stamps + process alive).
- **B1** answering the last open question restarts the run (`answerAndResume`, server and CLI; `--no-resume` opts out).
- **B2** the plan checker's style problems (slice, pattern, components, overlay, semantic) are warnings once the re-plans are used (`plan/warnings.json`, `plan.warnings` event); coverage, cards, cycles, overlap, budget and service rules still block.
- **B3** decision: **the factory never merges into main by itself.** The Output tab shows "Not merged into main" and a **Merge into main** button (`POST /api/runs/:id/merge`, `src/status/merge.ts`): fast-forward only; refuses while the run is alive, when main moved, when another branch is checked out, or when tracked files are dirty.
- **B5/B6** planner reads `map.md`; rule packs follow the target; login tests run in integration; the UI reviewer gets screenshots.

**Not done:** A5 placeholder-path markers, A6 clickable chips, A7 Multica-style timeline, A8 more card detail, A11 Overview/Details in shadcn + a Report tab (the legacy views still show raw JSON), per-card Stop/Retry, C (event day). B4: run 5 reached deploy and watch on free models only, but the sealed API tests fail 0/4 (see `docs/REHEARSAL_LOG.md`: the spec invented a bare-array response where the real route returns `{ items: [...] }`); next: give the spec writer the existing route's response shape and let the judge raise a question when a draft contradicts the repo.

## Gaurav's session, 2026-12-12 ~10:30 IST (branch `seed-empty-target`)

- **Empty target → starter app.** Event day: we will most likely get a repo link + requirements, clone it, and run the factory on it. If the target folder is empty (only `.git` / `.factory`), the new preflight step `seed` (`src/orchestrator/seed.ts`, before `install`) copies `test/fixtures/sample-app` in, names the package after the folder, adds `.factory/` to `.gitignore`, runs `git init` if needed and commits it. A folder with any other file is never touched. The dashboard's Start now accepts an empty non-git folder. A stopped run on an empty folder can simply be resumed.
- **White dashboard fixed.** Cause: a dashboard server started before the pull (old API, no `activity` field) serving the new page; `StatusLine` read `activity.sinceSeconds` and React unmounted. The status line now renders only when `activity` exists, and `main.tsx` has an error boundary (message + Reload instead of a blank page). **Always restart the server after a pull:** `npm run dashboard`.
- Open run `20261212-044444-0c5d3a` (Todo, `Documents\Hackathon\Todo`) stopped at `npm ci failed` because the folder was empty; resume it after the restart and it seeds itself.

## Darshan's session notes (branch `finish-wiring`; Claude Code; free keys only, nothing here costs money)

Potato and Sunset are off on this machine (no credentials). The dashboard is the shadcn workspace UI (a restyle done in this session was dropped in the merge).

- **The coder could not run at all on free keys; now it can, and it lands cards.** Four separate causes, found by running a real rehearsal (log in `docs/REHEARSAL_LOG.md`):
  1. OpenCode 1.19.6 only knows its own Zen provider, so `--model nvidia/...` died with `ProviderModelNotFoundError`. `src/router/opencode-config.ts` declares each keyed OpenAI-compatible coder provider inline (`OPENCODE_CONFIG_CONTENT`, key as `{env:NAME}`), and skips providers with a custom `api` block. Zen's `-free` models work through the CLI with no key and are refused over HTTP, so `anonymous: true` on `opencode-zen` makes them count as keyed and the probe does not call them.
  2. The repo path has a space ("software factory"); `cmd.exe` split the unquoted `opencode.cmd` path, so OpenCode never started (exit 1 in 50 ms). `runOpenCode` now quotes it (`shellQuote`, `needsShell`).
  3. With the inline config and real keys, OpenCode's hidden title helper picked a slow NVIDIA model and the session hung after the answer. The config now pins `small_model` (the Zen free model).
  4. **A catch-22 between two gates:** a fix card lists only `server/app.ts`; `tests-required` demanded a changed test, `scope` rejected it. `withSiblingTests` (`src/gates/paths.ts`, applied at the start of `runCard`) also allows each source file's `.test.` sibling.
- **Rule packs follow the target** (the follow-up in the 22:20 log entry): `packsForTarget` (`src/rules/target-packs.ts`) gives a plain app only the `coditas` pack; `backend`/`frontend` only when the target has `apps/backend` / `apps/frontend`. Used by the coder's packer and the reviewers. Before this the standards reviewer blocked every card on `BE-PERM-04`/`BE-ROUTE-01`.
- **Login tests run in integration** (`src/orchestrator/login.ts`); **per-card gate results reach the merge gate** (`recordGateRun`; the merge gate requires every registered gate plus `integration` and `acceptance`); **the UI reviewer gets screenshots** (`src/orchestrator/ui-review.ts`, page `/` only, skipped with `review.ui_skipped` on any infrastructure failure).
- **Email sign-in next to SSO** in `test/fixtures/login-good` (opt-in; not wired into the planner or rule cards).
- **`models.callTimeoutSeconds`** (config; 240 in `factory.config.yaml`) is the full timeout of the router's failover. The test author retries (4 tries, 30 s steps) when no model is free. `services.sunset` is `auto`.
- **OpenAI (paid) is wired as the last entry of think-L, think-M, review-M, vision and fast** (never code-S), capped at 100 calls a day in `models.yaml`. The test key had no credit (`insufficient_quota`), so it does nothing until the account has credit. `openCodeEnv` never passes `OPENAI_API_KEY` to the coder (an agent with a shell).
- Gotchas: a shell started from Codex had broken `GIT_CONFIG_*` variables (`fatal: unable to parse command-line config`; `env -u GIT_CONFIG_COUNT git ...` works around it). A dashboard server started from a shell without gitleaks/semgrep on PATH makes every card fail the gitleaks gate; start it from a shell that has both. `server.test.ts` cut-3 fails while any dashboard is on 4317.

## What changed on 2026-12-12 (read first)

1. **Rehearsal defects fixed, without a new run** (Gaurav: no rehearsal for now). UI sealed tests are no longer deleted by the red check. The fixer gets the repo map and real paths only. Details are in the last entry of `docs/REHEARSAL_LOG.md`.
2. **New dashboard: a Multica-style workspace on shadcn/ui.** It uses Radix, Tailwind v4, Lucide icons and the Geist font. Gaurav asked for Multica's look: clean, light, lots of information.
   - Left icon rail: New, Inbox (questions across every run), Work.
   - "Work" sidebar:
     - Views: All cards, Agents' work, Needs you.
     - Runs, Multica's "projects": colour, short id, done/total, question count and live state; a live run lists its working cards under it.
   - One kanban across all runs (`GET /api/board`):
     - columns Todo, Build, Code review, Needs you, Done, Parked, each with the owning agent;
     - each card shows its key, run tag, "Working" badge (live runs only), criteria, gate result, assignee and model, and "2m ago";
     - empty columns collapse.
   - A card opens a right-hand panel (Escape closes it): property chips, allowed files, a plain-language Activity feed, reviews and model calls.
   - A run opens its own board with a stats strip (progress, step, cards, criteria, tests, calls, cost, time). It also has two tabs, **Overview** and **Details**: these are the old Simple and Detailed views, with their CSS scoped under `.legacy`.
   - **Several runs can go at once.** Only a second run on the *same project* gets 409, because the git index and worktrees would clash.
   - Code: `dashboard/src/App.tsx` and `dashboard/src/Workspace.tsx`. shadcn components are in `dashboard/src/components/ui` (`components.json`, style radix-nova).
   - Never Sunset UI.
3. **Models are configurable for the hackathon** (organisers may give only a key and a request/response example). Guide: `docs/MODELS.md`.
   - A provider in `models.yaml` may have an `api` block with:
     - the path;
     - the auth header (or the key in the query string);
     - extra headers;
     - a JSON request template with `{{model}}`, `{{messages}}`, `{{system}}`, `{{user}}`, `{{prompt}}`, `{{maxTokens}}` and the like;
     - dot-paths for the reply text and the token counts.
   - Bulk fallbacks:
     - a model may be listed as just `"id@provider"` (family guessed);
     - `"*@provider"` in a pool means every model of that provider.
   - New key slots: `ORGANISER_API_KEY` (and `_2`, `_3`), `CEREBRAS_API_KEY`, `MISTRAL_API_KEY`, `SAMBANOVA_API_KEY` and `GITHUB_MODELS_TOKEN`. Commented example blocks are in `models.yaml`.

**Overnight note for Mohit (2026-12-11, now done):** Gaurav went to sleep about 22:05 with the rehearsal running unattended. Claude Code kept watching it on autopilot (it wakes only when the run stops or ends), fixed whatever it could, and logged each step in `docs/REHEARSAL_LOG.md`. Start there: the last entries say where the run got to. If the run is stopped, read the end of `logs/factory.log` in the run folder, fix or answer, then resume (see "Steer the run" below). The dashboard is at http://127.0.0.1:4317, if the home server is still up; otherwise run `node dist/status/home.js`.

**Demo-day requirement (from Gaurav):** while the live run is going, progress updates must be sent to the committee at a set interval. The run must not sit on a question unnoticed: the watcher must wake on questions, and a periodic status line must go out. The reporter already writes `status.md` in the run folder every few minutes; we still need to decide how it reaches the committee (channel and interval) and to test it.

Every session: read this file first, and update it before you stop (what changed, what is running, what is next). The run-by-run detail lives in `docs/REHEARSAL_LOG.md`.

## Environment gotchas (read before running anything)

- **Run vitest from an UPPERCASE path:** `cd "C:/Users/Coditas-Admin/Desktop/LarpersUnited"`. A lowercase `c:\` cwd makes every file fail with "failed to find the runner". Never run tests inside `.claude/worktrees`.
- **One heavy test run at a time** (e2e, harness, release, m06). Before a full run, kill leftover node, vitest, eslint and vite processes.
- **Test commands:**
  - `npm test` runs the default and slow projects.
  - `npm run test:fast` and `npm run test:slow` run one project each.
  - The slow project runs files one at a time.
- **Never `git worktree remove --force`** on a checkout with a `node_modules` junction. It wipes the shared cache at `var/cache/fixture-deps`. Use `removeWorktree` from `src/orchestrator/git.ts`.
- **The doctor reads `dist/`:** run `npm run build` after source changes, then `npm run doctor -- --probe`.
- **gitleaks and semgrep are installed**, but this shell's PATH may be stale. Add these folders to PATH:
  - `C:\Users\Coditas-Admin\AppData\Local\Microsoft\WinGet\Packages\Gitleaks.Gitleaks_Microsoft.Winget.Source_8wekyb3d8bbwe`
  - `C:\Users\Coditas-Admin\AppData\Local\Programs\Python\Python313\Scripts`
- **Secrets:**
  - Never commit `.env` or any secret value (global rule). `.env` exists locally and holds the user's keys.
  - The Sunset registry token is in the user's `~/.npmrc`. With that token present and no NPM vars set, preflight skips `npm-login.sh`.
  - The Potato callback is `http://localhost:4400/auth/callback`.
- **Self-merge allowed:** Claude may open and merge its own PRs in this repo.

## Current state

- **Suite (before tonight's rehearsal fixes):** fast and slow projects green, plus e2e 1/1; tsc, lint and prettier clean.
- **Known failures now:** none known (pick.test.ts fixed 2026-12-12). Note: `server.test.ts` cut-3 fails if a dashboard server is already on port 4317; stop it before `npm test`.
- **Doctor:** 29 ok, 4 warn, 0 fail. It reports "Ready for a live run".
- **Dashboard** (http://127.0.0.1:4317; start with `npm run dashboard`, or `node dist/status/home.js` after a build). shadcn/ui since 2026-12-12 (see the top of this file), **never Sunset UI** (Sunset is only for apps the factory builds). The old views it kept as run tabs have:
  - Simple and Detailed views;
  - a Simple-view work board with assignee chips;
  - a card drawer;
  - Start, Answer, Resume and Stop (`POST /api/runs/:id/stop` kills the process tree);
  - the `factory dashboard` CLI subcommand.

## Rehearsal (2026-12-11 night) — finished; kept for reference

- **Run:** `20261211-165816-0dae36` (started 22:30; two earlier runs abandoned: see the log).
- **Target:** `C:\Users\Coditas-Admin\Desktop\factory-rehearsal\sample-app` (a git copy of `test/fixtures/sample-app`).
- **Problem:** `demo/01-item-count/PROBLEM.md`.
- **Steps:**
  - understand ✓, specify ✓ (4 acceptance criteria, copied word for word), plan ✓ (4 cards, sealed tests written);
  - **build in progress** on the Haiku coder: at 21:57, card C-01 was coded and in review; C-02 to C-04 were queued. Claude spend was $0.05 over 14 calls;
  - then test, review, deploy and watch.
- **Stops so far:** 9. Every one is logged with its cause and fix in `docs/REHEARSAL_LOG.md`. Most were free-model failures: no healthy model, 503s, 60 s timeouts, invalid JSON. Two were config mistakes: the registry login, and `sunset: on` for a plain React app (now `auto` again).
- **Steer the run through the dashboard API.** Every POST needs the headers `Content-Type: application/json` and `Origin: http://127.0.0.1:4317`:
  - `POST /api/runs/<id>/answer {"questionId","text"}`
  - `POST /api/runs/<id>/resume`
  - `POST /api/runs/<id>/stop`
- **Watch it:** `state.json`, `cost.jsonl` and `logs/factory.log` under `<target>/.factory/runs/<id>/`.

### TEST-ONLY Claude path (turn OFF before the demo)

The user approved it so that the rehearsal proves the happy path, i.e. that the factory works when every model answers. Free-provider flakiness gets fixed separately.

- **Switch:** `FACTORY_TEST_CLAUDE=1` in `.env`. The spend cap is `FACTORY_TEST_CLAUDE_MAX_USD`, default $1. Spend is tracked in `var/claude-test-spend.json`. At the cap, or when the CLI reports a usage limit, Claude switches off for good and the free models take over.
- **Code:**
  - `src/router/claude-cli.ts`: `addClaudeTestModels`, the `claudeCliChat` router path and the `runClaudeCoder` coder;
  - hooked into `router.ts` (`send`), `line.ts` (`makeRouter`) and `coder-step.ts`.
- **Models:**
  - Claude Haiku 5.5 first in every pool;
  - Claude Sonnet 5.5 only as a second choice in think-L;
  - **no Opus**; the user wants their usage kept low.
- **Coder:** Haiku runs as `claude -p` in the card's worktree, with Read, Edit, Write, Glob, Grep and npm/npx/node Bash. It has its own family `claude-coder` so the Haiku reviewer is still allowed: a test shortcut around the family rule.
- **Normally:** the "no Claude at run time" rule still holds. `models.yaml` refuses Claude, and the pitch promises that.
- **Test mode also relaxes review:** only blocker findings block a card; major findings become notes. The rule packs assume Codisoc conventions that the sample app lacks (see the 22:20 entry in the log).
- **Watcher:** `C:\Users\Coditas-Admin\Desktop\factory-rehearsal\watch.sh` wakes on a new question, on the process ending, or after 10 minutes idle. Run it in the background.
- **Before the demo:** set `FACTORY_TEST_CLAUDE=` (empty) and delete `var/claude-test-spend.json`.

## Rehearsal result (22:55)

Run `20261211-165816-0dae36` went **end to end** and reached `done`: understand, spec, plan, build, test, review, deploy and watch. All 6 cards are committed on branch `factory/20261211-165816-0dae36` in the sample app. The only fault was a broken sealed acceptance test written by the test author. Gaurav approved replacing it; the corrected test passes **3/3** on the final code (run by hand, because the run had already finished). Details and the defect list are in the 22:55 entry of `docs/REHEARSAL_LOG.md`.

Next for the rehearsal: fix the test author (a UI criterion gets a UI test; no generated test may go missing) and the fix-card `allowedFiles`, then do one clean run that ends with every criterion done and no manual steps. Restart the dashboard server first: `node dist/status/home.js` (it still runs the old code).

## Next (in order)

1. **Open a PR for this branch and merge it** (self-merge allowed), then check GitHub CI on main.
2. **When the organisers' API details arrive:** follow `docs/MODELS.md`, then `npm run build` and `npm run doctor -- --probe`.
3. **Fast failover** (not done yet):
   - mark a model down for a few minutes after a 503 or a timeout;
   - first-try timeout of about 20–25 s instead of 60 s;
   - on invalid JSON, try the next model rather than only one repair;
   - save the raw output on failure.
4. **Dashboard follow-ups:**
   - the card diff in the panel;
   - fix preflight showing "Done" when it stopped the run;
   - `/api/board` takes about 5 s with 4 runs (it builds a full run detail per run): cache it or build only the card rows;
   - a "Report" tab instead of sending the Report button to Overview;
   - make Overview and Details native shadcn (they are still the old CSS).
5. **Committee progress updates for the demo:** decide the channel and the interval, then send `status.md` on a timer while a run is going.
6. **Factory fixes still open:**
   - rule packs (Codisoc backend/frontend rules, the reviewer's 401/403 checks) must follow the target app;
   - the spec judge should drop off-topic drafts instead of raising questions;
   - Sunset should follow the target app, not a global switch;
   - check the suspicious sealed test `api/user.test.ts`;
   - add the coder transcript to the envelope.
7. **One clean rehearsal run**, only when Gaurav asks. Before the demo: set `FACTORY_TEST_CLAUDE=` (empty) and delete `var/claude-test-spend.json`.
8. **Wiring gaps, not blocking the demo:**
   - the UI reviewer gets no screenshots;
   - login tests are not wired into integration;
   - `rules/coditas/JOURNEYS.md` has no "Key journeys" section;
   - per-card gates are not recorded run-wide.
