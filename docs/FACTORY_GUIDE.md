# LarpersUnited: the complete guide to the free-model software factory

As of 11 Dec 2026. Covers what the factory is, how a run flows, how the code is laid out, what each module delivers, how to set it up and how to work on it.

The source of truth is always the spec, [specification/docs/FREE_MODEL_FACTORY_PLAN.md](../specification/docs/FREE_MODEL_FACTORY_PLAN.md). References like `§5` and `[S12]` below point into that spec and into the Buildathon briefing slides. The visual floor plan is [factory-flowchart.html](../factory-flowchart.html).

---

## 1. Overview

LarpersUnited is a **free-model "dark" software factory**. You give it one problem statement; it produces working, tested code in a target repo (Codisoc by default) with no person touching the code.

It was built for the **AI FwD Buildathon, Saturday 12 Dec 2026**. The runtime rules are:

- free or open models only at run time (no Claude, no Opus);
- hands off once the problem is revealed (you may watch, restart and answer questions);
- leave a trail: commits, logs and cost for every run;
- hidden tests decide.

The factory is a Node 22 + TypeScript CLI called `factory`. **Deterministic code runs the production line** (stations, gates, git, retries). Free cloud models only do the work at each station: writing the spec, planning, coding, writing tests and reviewing.

### Judging criteria, by weight, and how the factory answers each [S18]

| # | Criterion | How the factory meets it |
|---|---|---|
| 1 | The feature works; nothing earlier breaks | Sealed tests from another model family, baseline + full regression, branch always green |
| 2 | Coditas standards | Rule registry with a checker per rule; Potato login and Sunset UI packs; full SDLC up to deploy and watch |
| 3 | Runs alone | Code runs the line; escalation ladder; a human only in 3 cases |
| 4 | Agent team | Manager, Builder, Tester and Reviewer roles with written handoff envelopes |
| 5 | Checks itself | Sealed tests, separate reviewers, gates that check the real git diff |
| 6 | Knows the code | Repo map, nearest-pattern example per card, generated `AGENTS.md` |
| 7 | Cost and time | Tokens and minutes logged per call and per station |
| 8 | Control screen | Dashboard on `localhost:4317` + CLI |

### The ten ideas the design rests on

1. **Code runs the line, models work the stations.** An LLM never decides what runs next.
2. **Nobody marks their own homework.** Sealed acceptance tests are written by a *different model family* from the spec, before any code exists, and stored outside the coder's worktree. The coder only ever sees failure messages.
3. **Small context is a packaging problem.** Big-context models think (spec, plan, review). Small-context models get one self-contained task card at a time.
4. **A failed session is thrown away.** Reset the worktree, write a 5-line failure note, start a fresh session.
5. **Trust the diff, not the narration.** Every agent returns a typed JSON envelope; gates check its claims against the real diff and the real test run.
6. **A rule is only a rule if something checks it** (a linter, a test or a reviewer checklist).
7. **Rate limits are the real enemy.** A router spreads calls across providers and families and tracks budgets.
8. **The branch stays green and shippable after every card.** If the clock runs out, what is on the branch works.
9. **The line covers the whole SDLC:** understand, specify, plan, build, test, review, deploy, watch.
10. **The harness is most of the work.** Screenshots, real clicks, accessibility and speed checks come before smarter prompts.

> `specification/docs/FACTORY_DESIGN.md` is an older draft that assumed paid models and human gates. It is kept for history only; nothing builds from it.

---

## 2. How a run flows (the stations)

```mermaid
flowchart TD
    IN([Problem statement via CLI]) --> S0

    subgraph PREP[Station 0: Preflight, code only]
      S0[Ping every model, verify tool calling, load budgets] --> S0b[Baseline: install, typecheck, lint, full test suite]
      S0b --> S0c[Repo map: symbol index + module summaries]
    end

    S0c --> S1
    subgraph THINK[Thinking stations, large-context models]
      S1[Spec writers A and B draft independently] --> S1c[Spec judge merges, lists assumptions]
      S1c --> S2[Sealed test author, different family]
      S1c --> S3[Planner: task-card DAG]
      S3 --> S3c[Plan checker: coverage + card fits budget]
    end
    S2 -.tests stored outside repo.-> VAULT[(Test vault)]

    S3c --> Q{{Card queue, ready cards first}}
    Q --> B
    subgraph BUILD[Build loop per card, fresh OpenCode session]
      B[Coder edits only allowed files] --> G1{Code gates}
      G1 -- fail --> R1[Failure note, reset, retry or switch model]
      R1 --> B
      G1 -- pass --> RV[Reviewers in parallel]
      RV -- changes requested --> R1
      RV -- approved --> CM[Commit card]
    end
    CM --> Q

    Q -- all cards done --> INT
    subgraph VERIFY[Integration]
      INT[Full regression + sealed tests in a throwaway copy] --> G2{All green?}
      G2 -- no --> FX[Fix cards from failure messages only] --> Q
      G2 -- yes --> AR[Acceptance reviewer: spec vs final diff]
      AR -- gap --> FX
    end
    AR -- pass --> SHIP[Merge gate: all checks wired and green]
    subgraph RELEASE[Deploy and watch, code]
      SHIP --> DP[Production build, deploy to preview] --> SM{Smoke + key journeys}
      SM -- fail --> RB[Roll back to last good build]
      SM -- pass --> PRM[Promote] --> WT[Watch: health checks + error log]
      WT -- errors --> RB
    end
    RB --> FX
    WT -- quiet --> OUT([Branch + report + cost log])

    R1 -. ladder exhausted .-> HUMAN[Ask a human, blocking questions only]
    HUMAN -.answer.-> Q
```

### Station by station

The status report uses the briefing's station words [S4]: **understand** (0), **specify** (1), **plan** (3), **build** (4), **test** (2, 6), **review** (5, 7), **deploy** (8, 9), **watch** (10).

| # | Station | Who | Input → output | Gate |
|---|---|---|---|---|
| 0 | Preflight | code | config → model health, registry access, baseline results, repo map | Every model answers a tool-call probe; Sunset registry login + `npm ci` (if on); baseline test count, lint and screen-check baselines recorded |
| 1 | Spec | 2 thinking models + 1 judge | problem + repo map → `SPEC.md` (stories, verbatim acceptance criteria, API contract, UI states, assumptions) | Judge checks every sentence of the problem maps to a criterion |
| 2 | Sealed tests | test author (≠ coder family) | `SPEC.md` + public contracts → Supertest / Playwright tests | Must run **red** on current code |
| 3 | Plan | planner + plan checker | spec + repo map → task-card DAG | Every criterion covered, every card fits the coder's budget, parallel cards touch disjoint files |
| 4 | Build | coder (OpenCode, headless) | one card → diff + envelope | Write scope, protected paths, typecheck, lint, card tests, no new skips/disables |
| 5 | Card review | reviewers in parallel | card diff + rule cards → verdict with file:line | A finding without evidence is dropped |
| 6 | Integration | code | branch → full suite + sealed tests | Failure messages (never test source) become fix cards |
| 7 | Acceptance | acceptance reviewer | spec + final diff + test report → pass or gaps | Gaps become fix cards |
| 8 | Ship | code | → commits, `RUN_REPORT.md`, cost log | Asserts each check exists and actually ran |
| 9 | Deploy | code | green branch → preview, then promoted | Smoke tests + key journeys on the preview first |
| 10 | Watch | code (+ fast model to triage) | running app → health checks, error log | Any 5xx or failed health check rolls back and opens a fix card |

### Agent roster

The briefing's four jobs [S10] map onto these roles. Every reviewer and the test author use a model family different from the coder's.

| Job | Role | What it gets | Model pool |
|---|---|---|---|
| Manager | Spec writer ×2 | Problem, repo map summary, standards index | think-L |
| Manager | Spec judge | Both drafts, problem | think-L |
| Manager | Planner | Spec, repo map, module summaries | think-L |
| Manager | Plan checker | Cards, spec | think-M |
| Manager | Fixer | Truncated failure output → fix cards | think-M |
| Builder | Backend / frontend coder | One card only (≈6–12K tokens) | code-S |
| Tester | Sealed test author | Spec + route/component contracts | think-M, ≠ coder family |
| Tester | Test reviewer | Test diff + card criteria | review-M |
| Reviewer | Standards reviewer | Diff + matching rule cards | review-M |
| Reviewer | Security reviewer | Diff + security cards + gitleaks/semgrep output | review-M |
| Reviewer | UI reviewer | Screenshots, mock, axe and screen-check JSON, `UI-SUNSET` card | vision |
| Reviewer | Acceptance reviewer | Spec + diff summary + test report | think-L |
| — | Status reporter | Event log (template, no model) | code |
| — | Utility | Repairs malformed JSON, summarises logs | fast |

Every agent returns an **envelope**: `agent`, `model`, `card`, `why` (one or two sentences on the decision) and `evidence` (files, test output). That is the written handoff, "who did what, and why".

---

## 3. Retries, escalation and when a human is asked

**Escalation ladder for a card:**

| Attempt | Action |
|---|---|
| 1 | Coder (primary model), fresh session |
| 2 | Same model, fresh session + failure note |
| 3 | Different model family, fresh session + failure notes |
| 4 | Fixer re-plans: split the card, or widen the context tier |
| 5 | Park the card and continue. Ask a human only if it blocks the remaining work |

**Stuck detectors** skip straight up the ladder: the same test fails 3 times; the same file is edited back and forth; no diff after a "done" envelope; no events for 4 minutes (the session is killed). A stuck signal on attempt 1 jumps to attempt 3. A "does not fit the window" answer from the packer jumps to attempt 4.

**A human is asked only when:** (a) the two spec drafts disagree on behaviour and the repo has no default; (b) a card has run the whole ladder and blocks other work; (c) a required secret or service is missing. Answers go in through `factory answer <id> "..."`; the factory keeps working on other cards meanwhile.

**Guards that must be real:**

- Coders may not touch tests they didn't create, lint/tsconfig, `.factory/` or rules files (protected paths).
- Any added `eslint-disable`, `.skip`, `.only` or `@ts-ignore` fails the card.
- Spend and time ceilings per card and per run.
- Failed work goes back, never forward: there is no code path from a failed gate to a commit. Parked cards never merge.
- **Run clock:** at 70% of the window, stop starting low-priority cards and focus on failing sealed tests; at 90%, freeze for final integration, deploy and report.

---

## 4. Architecture and code layout

The factory is its own repo. The **target repo** (Codisoc, or whatever is revealed on the day) is a separate checkout whose path is passed to `factory run`.

```mermaid
flowchart LR
  CLI[cli.ts<br/>run · status · answer · resume] --> ORCH[orchestrator/<br/>state machine, card loop, ladder]
  ORCH --> CORE[core/<br/>schemas, run store, config, services]
  ORCH --> ROUTER[router/<br/>models.yaml, pools, budgets]
  ROUTER --> LLM[(Free model providers)]
  ROUTER --> OC[OpenCode headless coder]
  ORCH --> AGENTS[agents/<br/>spec, planner, plan checker, fixer, test author]
  AGENTS --> ROUTER
  ORCH --> GATES[gates/<br/>scope, checks, gitleaks, sealed tests, Sunset lint]
  ORCH --> HARNESS[harness/<br/>Playwright, axe, crawler, perf, Potato stub]
  AGENTS --> REV[agents/reviewers/<br/>M11 card review + acceptance]
  ORCH --> CTX[context/<br/>M10 repo map, packer, AGENTS.md]
  CTX --> RULES[rules/<br/>M09 registry]
  REV --> RULES
  ORCH --> REL[release/<br/>M12 merge gate, deploy, smoke, rollback, watch]
  ORCH --> STATUS[status/<br/>M13 event log, reporter, RUN_REPORT.md]
  STATUS --> DASH[dashboard/ + status.md]
```

### Source folders

| Folder | What lives there | Key files |
|---|---|---|
| `src/cli.ts` | The only entry point: `factory run <target> --problem <file>`, `status`, `answer`, `resume`. No command edits code. | `cli.ts` |
| `src/core/` | Shared shapes and run storage | `schemas.ts` (Envelope, Card, RunState, FactoryEvent, station names), `run-store.ts`, `run-index.ts`, `config.ts`, `services.ts`, `station.ts` |
| `src/router/` | Model routing | `models.ts` (loads `models.yaml`, rejects Anthropic), `budgets.ts`, `pick.ts`, `capabilities.ts`, `client.ts`, `opencode.ts`, `probe.ts`, `usage.ts` |
| `src/orchestrator/` | The line itself | `state-machine.ts`, `stations.ts`, `card-loop.ts`, `coder-step.ts`, `ladder.ts`, `stuck.ts`, `failure-note.ts`, `git.ts`, `hooks.ts`, `integration.ts` |
| `src/gates/` | Code gates run on every card | `scope.ts`, `protected-paths.ts`, `run-checks.ts`, `tests-required.ts`, `no-silencing.ts`, `gitleaks.ts`, `baseline.ts`, `sealed-tests.ts`, `sunset-lint.ts`, `sunset-setup.ts`, `sunset-css.ts`, `eslint-sunset.config.mjs` |
| `src/harness/` | Testing machinery against a running app | `screenshots.ts`, `crawler.ts`, `keyboard.ts`, `axe.ts`, `perf.ts`, `sunset-console.ts`, `sunset-screens.ts`, `potato-stub/`, `login.spec.ts`, `run-harness.ts`, `report.ts` |
| `src/agents/` | Model-driven stations and their prompts | `spec.ts`, `plan.ts`, `plan-checker.ts`, `fixer.ts`, `repo-view.ts`, `test-author/`, `reviewers/` (M11: `review-card.ts`, `acceptance.ts`, `standards.ts`, `security.ts`, `tests.ts`, `ui.ts`, `fix-cards.ts`), `prompts/*.md` |
| `src/rules/` | Rules registry (M09) | `load.ts`, `registry.ts`, `known-checkers.ts`, `gen/` |
| `src/context/` | Context packer (M10) | `repo-map.ts`, `module-summaries.ts`, `packer.ts`, `rules.ts`, `sunset-docs.ts`, `agents-md.ts`, `edit-hygiene.ts`, `truncate.ts`, `index.ts` (`installPacker`) |
| `src/status/` | Event log, reporter, report, dashboard server (M13) | `events.ts` (SQLite, WAL), `snapshot.ts`, `render.ts`, `reporter.ts`, `run-report.ts`, `trail.ts`, `server.ts` |
| `src/release/` | Release (M12) | `merge-gate.ts`, `checks.ts`, `preview.ts`, `docker.ts`, `process.ts`, `smoke.ts`, `deploy.ts`, `rollback.ts`, `watch.ts` |

Other top-level folders: `scripts/` (`npm-login.sh`), `dashboard/`, `rules/`, `templates/` (`sunset-version.txt`), `test/` (fixtures, per-module and live tests), `plans/` (module plans), `var/` (runtime state, git-ignored).

### Shared types (defined once in `src/core/schemas.ts`)

- **Envelope:** `{ agent, model, station, cardId?, status: "done" | "failed" | "blocked", why, evidence: { files, testOutput?, citations? }, payload }`
- **Card:** `{ id, title, criteria, layers, allowedFiles, targetSymbols, nearestPattern?, sunsetComponents?, ruleIds, testCommand, dependsOn, priority, contextTier, kind: "build" | "fix" | "setup" }`
- **RunState** (`state.json`): `{ runId, target, startedAt, station, cards, gates, questions, clock }`
- **FactoryEvent:** `{ ts, runId, station, cardId?, type, data }`
- **Station:** `{ name, run(ctx): Promise<StationResult> }`

### Where a run's files go

| Path | What | Why there |
|---|---|---|
| `<target>/.factory/runs/<runId>/` | `PROBLEM.md`, `SPEC.md`, `state.json`, `events.db`, `cards/`, `envelopes/`, `logs/`, `review/`, `cost.jsonl`, `status.md`, `RUN_REPORT.md` | The trail stays with the code it describes; git-ignored and protected |
| `<factory>/var/vault/<runId>/` | Sealed tests | Outside the target repo, so no coder can see them |
| `<factory>/var/worktrees/<runId>/<cardId>/` | One git worktree per card | Each card starts clean and can be reset |
| `<factory>/var/map/<repoHash>/` | Repo map cache | Built once at preflight |
| `<factory>/var/runs.json` | Run index, `runId → target` | Lets `status`, `answer`, `resume` work without a target path (`--target` overrides) |

### Plug-in points

Later modules extend earlier ones through hooks, never by editing them. Each hook in `src/orchestrator/hooks.ts` keeps a default stub (`stubPack`, an auto-approving reviewer, a parking replanner) so M03 can still be unit-tested alone; the production line replaces them at run start.

- M03 `hooks.pack`: replaced by M10 `installPacker()` (called in `defaultLine`).
- M03 `hooks.review`: replaced by M11 `installReviewer()` (called by the `build` station through `installReviewers`).
- M03 `hooks.replan`: M07 provides `registerReplanHook(fixer)`, but `defaultLine` does not call it yet, so a production run still uses the parking stub at ladder rung 4 (see "Known gaps" below).
- M03 `gates.register` and `baseline.register` (M06)
- M04 `harness.register` (M05, M06)

Each module that owns checks exports a `CHECKERS` list; M09's registry test uses them to prove every rule has a checker.

### Module wiring (the integrated line)

`factory run` and `factory resume` use `defaultLine` (`src/orchestrator/line.ts`), which builds the station list with `buildStationList` (`src/orchestrator/stations.ts`). M01's state machine tracks eight stations by their [S4] word; several §2 steps share one station. All M10–M13 code is real; the stubs M13 and M14 were built against are gone (see [plans/M14-pipeline-rehearsal/STUBS.md](../plans/M14-pipeline-rehearsal/STUBS.md) for the integration log).

```mermaid
flowchart TD
  CLI["cli.ts run/resume<br/>M13 spawnReporter, maybeStartDashboard"] --> U
  U["understand: preflight<br/>M14 preflight + M02 probeModels + M05 checkPotatoCredentials<br/>+ M03 baseline + M10 buildRepoMap, writeAgentsMd<br/>writes logs/services.json (read by M13)"] --> S
  S["specify: spec<br/>M07 createSpecStation (writers + judge)"] --> P
  P["plan: sealed tests ∥ plan + plan checker<br/>M08 createTestAuthorStation ∥ M07 createPlanStation"] --> B
  B["build: CardQueue → M03 runCard<br/>hooks.pack = M10 installPacker<br/>hooks.review = M11 installReviewer (+ UI reviewer, cut-2)<br/>hooks.replan = M03 parking stub"] --> T
  T["test: integration<br/>M08 createIntegrationStation → gate 'integration'"] --> R
  R["review: acceptance<br/>M11 createAcceptanceStation → gate 'acceptance'"] --> D
  D["deploy: merge gate + deploy<br/>M12 createMergeGate(required: integration, acceptance)<br/>M12 createDeployStation"] --> W
  W["watch: watch + report<br/>M12 createWatchStation, M13 writeRunReport"] --> DONE([RUN_REPORT.md])
  T -- "failures → M07 fixer.fromFailures" --> B
  R -- "gaps → fix cards" --> B
  D -- "rollback → fix cards" --> B
  W -- "rollback → fix cards" --> B
```

| Station | Steps | Module code behind it |
|---|---|---|
| `understand` | preflight | M14 `createPreflightStation`; calls M02 `probeModels`, M05 `checkPotatoCredentials`, M03 `baseline.capture`, M10 `buildRepoMap` and `writeAgentsMd`; writes `logs/services.json` (`SERVICES_FILE`, M13 `trail.ts`) |
| `specify` | spec | M07 `createSpecStation` with M07 `repoSummary` |
| `plan` | sealed tests, plan, plan checker | M08 `createTestAuthorStation` in parallel with M07 `createPlanStation` |
| `build` | build (+ ui-reviewer) | M14 `CardQueue` → M03 `runCard`; M10 packer and M11 reviewer installed as hooks |
| `test` | integration | M08 `createIntegrationStation`; failures become M07 fix cards; records `state.gates.integration` |
| `review` | acceptance | M11 `createAcceptanceStation` (Think-L, different family from the coder pool); gaps become fix cards; records `state.gates.acceptance` |
| `deploy` | merge gate, deploy | M12 `createMergeGate({ required: ["integration", "acceptance"] })`, M12 `createDeployStation` (rollback hands fix cards back) |
| `watch` | watch (when `release.watch.enabled`), report | M12 `createWatchStation`, then M13 `writeRunReport` |

Outside the line: the CLI binary (`BINARY_DEPS` in `src/cli.ts`) spawns the M13 reporter process (`status.md`), starts the M13 dashboard when `dashboard.enabled`, and writes the M13 run report at the end. M13's `trail.ts` reads M11's review notes (`NOTES_FILE`) and M12's `deploy.rolled_back` events. M09's rules reach the line through M10 (`rulesFor` in the packer) and M11 (rule cards for the reviewers).

**Known gaps** (the code, as of this integration):

- `hooks.replan` is not wired: `registerReplanHook` (M07) is only called in tests, so rung 4 of the ladder parks instead of splitting the card or widening the tier.
- The planner still reads M07's `repoView` (a `git ls-files` listing), not M10's repo map; the map is only built in preflight and used by the packer.
- The merge gate is given `required: ["integration", "acceptance"]`, so the per-card gate names (`run-checks`, Sunset lint, …) are not required run-wide; nothing writes them to `state.gates` (`recordCheck` is only used by tests).
- With `services.potato: stub`, `defaultLine` passes no `potatoStub` settings to the deploy station, so the preview deploy raises a missing-secret question.
- `rules/coditas/JOURNEYS.md` (M09) has no "Key journeys" section, so M12's `keyJourneys` adds nothing from it; only `release.journeys` in config feeds the smoke journeys.

---

## 5. Model routing (free cloud only)

Routing is configuration, not code: [models.yaml](../models.yaml) holds providers, models and pools, and is meant to be swapped on the day.

| Pool | Used for | Models (first with budget left wins) |
|---|---|---|
| think-L | Spec, plan, acceptance | gemini-4-hydrogen, kimi-k3.1-pro, nemotron-3-ultra:free |
| think-M | Test author, plan checker, fixer | kimi-k3.1-pro, glm-5.3-flash, gemini-3.8-flash |
| code-S | Coding (via OpenCode) | deepseek-v4.1-flash-free, glm-5.3-flash, glm-4.7-flash |
| review-M | Standards, security, test review | mistral-large-4, gpt-oss-120b, gemma-4-31b-it:free |
| vision | UI review | gemini-3.8-flash, nemotron-3.5-super-vl:free |
| fast | JSON repair, log summaries, triage | gpt-oss-20b, gemma-4, glm-4.5-flash |

**The router:**

1. Keeps a token bucket per provider (RPM, RPD, TPM) and picks the first model in the pool with budget left.
2. On a 429, 5xx or timeout, moves to the next model and records it (`on_429: next-in-pool`).
3. Enforces family rules: reviewer and test author never share the coder's family; retry 2 escalates to a different family.
4. Keeps a capability map (tools, vision, `tool_choice`, JSON mode) and never sends an unsupported parameter.
5. Logs tokens, calls and wall-clock time per model and per station.
6. Refuses any Anthropic endpoint or Claude model at load time.

**Budget reality:** Gemini gives about 20 requests/day and OpenRouter free about 50/day, so those go to thinking calls only. NVIDIA, Groq and OpenCode Zen carry the high-volume coding and review. Groq's 8K tokens/minute cap limits it to diff-sized prompts.

---

## 6. Context strategy

The context packer (code, not a model) builds every prompt from parts with a token budget each:

```
[stable prefix: role prompt + output schema]      ← identical across calls (prefix caching)
[rule cards for the layers this card touches]     ← 5–10 rules, never the whole skill
[card: goal, verbatim criteria, allowed files, test command]
[code: target files, or the card's symbols via the repo map]
[last failure note, if retrying]                  ← 5 lines max
```

| Tier | Window | What the coder gets |
|---|---|---|
| S | ≤32K | Card + target symbols only; whole-file edits for files under 200 lines |
| M | 32–128K | Card + whole target files + 1-hop neighbours |
| L | 128K+ | Card + whole module folder (planning and review, not coding) |

Other rules: a **repo map** (ts-morph symbol index + one-paragraph module summaries) built at preflight; a **nearest pattern** file inlined per card so weak coders copy house style; a generated **`AGENTS.md`** in the worktree (merged with Sunset's template); tool output **truncated** and **secrets masked** before anything reaches a prompt or log; a **fresh session per card**; and **handoffs are files**, so runs are resumable.

---

## 7. Standards and checks

`rules/REGISTRY.md` (M09) lists every rule with three answers: what it is, where it is written, who checks it. A test fails if any rule has no checker.

### Coditas-wide pack (any codebase)

| Rule | Who checks it |
|---|---|
| Login uses Potato | Standards reviewer + static checks + 7 login tests against a local Potato stub |
| Screens use Sunset UI | Shipped `sunset/*` ESLint rules, TypeScript, setup check, screen checks S-1 to S-8, UI reviewer |
| Every change has tests | Merge gate: source changes with no test changes fail; test count can't drop |
| No passwords or keys in code | gitleaks in code and merge gates (fails closed if missing) |
| Fast enough | autocannon (new API p95 < 300 ms at 20 rps) and Lighthouse (LCP < 2.5 s mobile) |
| Keyboard + contrast | axe with zero violations + a keyboard-only Playwright journey |
| Every button does something | Click-crawler: fail on console errors, 5xx or dead clicks |

### Potato login (optional service)

Potato is Coditas's OAuth 2.0 / OpenID Connect provider (Google Workspace, `@coditas.com` only). The `AUTH-POTATO` card (AUTH-01 to AUTH-09) requires Authorization Code + PKCE `S256`, a verified `state`, the code exchange on the backend, credentials from env, RS256 verification via JWKS, refresh-token rotation, proper logout, `client_credentials` for server-to-server calls, and a non-production app for dev and preview.

A real sign-in needs a human (Google SSO), so the factory tests against a **local Potato stub** with 7 login tests: redirect with PKCE, wrong `state` rejected, good callback works, bad tokens get 401, non-Coditas email rejected, refresh rotation, clean logout. Real Potato is called once at preflight with `client_credentials`.

### Sunset UI (optional service)

Sunset UI (`@coditas-ai/sunset-ui`) is the Coditas React component library on a private registry (`https://npm.therixai.com`). Its components are sealed: apps place them but can't restyle them. The package ships its own ESLint rules, agent docs and an `AGENTS.md` template, and the factory uses all three. The `UI-SUNSET` card (UI-01 to UI-21) is generated from the pinned package's `agents/rules.md`.

Screen checks run with Playwright at **375 px and 1440 px**:

| ID | Asserts |
|---|---|
| S-1 | Page isn't blank, before and after every overlay opens |
| S-2 | No `[sunset-ui]` console message and no uncaught error |
| S-3 | No foreign component kit or icon set |
| S-4 | No horizontal scroll at 375 px; overlays fit the viewport |
| S-5 | `base.css` is in effect (font matches the token) |
| S-6 | Internal links don't reload the page |
| S-7 | axe WCAG 2.2 AA, zero violations at both widths |
| S-8 | Sign-in page renders (AuthSplit) |

Violations already on the base branch are recorded as a baseline at preflight; only new ones fail a card.

### Optional services switch

Potato credentials and the Sunset account may arrive only on the day, so `factory.config.yaml` has `services.potato` (`auto | stub | off`) and `services.sunset` (`auto | on | off`). `auto` follows what is in `.env`. `resolveServices` in `src/core/services.ts` is the only code that reads them. With both off, the factory still runs; the run report says what was left out and why. That costs points on criterion 2 only.

### Codisoc packs (only if the codebase is Codisoc)

`backend-standards` and `frontend-standards` (in `.claude/skills/`) stay the source of truth, turned into rule cards. The spec adds checks for object-level authorization, strict Zod schemas, pagination and body limits, `helmet()`, safe raw SQL, no floating promises, module boundaries (dependency-cruiser), matching permission keys, RTK Query tags, loading/empty/error states, and test assertions.

---

## 8. Status and dashboard

- Every station appends events to SQLite under `.factory/runs/<id>/events.db`. The status writer and dashboard only read it.
- Every 3 minutes a separate reporter process writes `status.md` in the exact Buildathon shape:

```
# status · team <name> · 14:45
task:      3 of 7 · RTK endpoint for risk filters
station:   review
tests:     14 of 16 passing
commits:   23 so far
cost:      $0.00 so far
stuck on:  nothing
```

- If no event arrives for 4 minutes it writes `stuck on: no progress for N min (last: <station>)`.
- Numbers are honest: tests from the last real run, commits from `git rev-list --count`, cost from the router log.
- The dashboard (Vite + React on `localhost:4317`) shows a pipeline lane per card, a live log tail, per-model call/429 counters and remaining budget, a test trend, open human questions and a cost table.

---

## 9. Modules and progress

The build is split into 15 modules, ordered by judging weight. Each has a `PLAN.md`, `TESTS.md` and `TASKS.md` in [plans/](../plans/README.md).

| # | Module | What it delivers | Depends on | Status (11 Dec) |
|---|---|---|---|---|
| M00 | Foundation | Repo scaffold, tooling, `.env`, sample target app, `npm-login.sh` | — | Code done; 4 human tasks open (register, Potato app, Sunset access, pin Sunset) |
| M01 | Core runtime | Schemas, run store, SQLite event log, `state.json`, station interface, masking, CLI skeleton | M00 | Done |
| M02 | Model router | `models.yaml`, pools, budgets, fallback, family rules, capabilities, usage log, OpenCode runner, probes | M01 | Done |
| M03 | Build loop and gates | Worktree per card, coder call, code gates, baseline, failure note, ladder, stuck detectors | M01, M02 | Done |
| M04 | Test harness | Screenshots 375/1440, crawler, keyboard journey, axe, autocannon, Lighthouse, JSON report | M01 | Done |
| M05 | Potato stub and login | Local OIDC stub, 7 login tests, preflight `client_credentials` check | M01, M04 | Done |
| M06 | Sunset UI checks | Sunset ESLint gate, setup check, console check, S-1 to S-8, baselines | M03, M04 | Done except live confirmation (M06.10) |
| M07 | Manager agents | Spec writers + judge, planner, plan checker, fixer | M01, M02 | Done except live run (M07.10) |
| M08 | Sealed tests and integration | Test author, test vault, red check, integration station, fix cards | M03, M07 | Code merged (PR #10) and wired into the line; `TASKS.md` not yet ticked |
| M09 | Rules registry | Rule cards from skills, Coditas pack, `UI-SUNSET` generator, `REGISTRY.md`, "every rule has a checker" test | M01, M06 | Done |
| M10 | Context packer | ts-morph repo map, summaries, tiered packer, nearest pattern, Sunset docs, `AGENTS.md` | M02, M09 | Done; wired (`installPacker`, preflight map + `AGENTS.md`) |
| M11 | Reviewers | Standards, security, test, UI and acceptance reviewers; evidence rule | M02, M07, M09 | Done except live check (M11.10); wired (`installReviewer`, acceptance station) |
| M12 | Release | Merge gate, prod build, preview deploy, smoke, promote, tag rollback, watch | M03, M04, M08 | Done; wired (merge gate, deploy, watch stations) |
| M13 | Status and dashboard | Reporter, `status.md`, `RUN_REPORT.md`, cost log, dashboard | M01, M02 | Done; wired (reporter, dashboard, run report) |
| M14 | Pipeline and rehearsal | Real stations in the state machine, card queue, parallel cards, questions, resume, run clock, dress rehearsal | all | Done and integrated with real M10–M13; open: organizer model list (M14.10), dress rehearsal (M14.11) |

The `factory` binary runs the real line (`defaultLine`, see "Module wiring" in section 4). `noopStations` in `src/orchestrator/stations.ts` remain only for M01's CLI tests (`buildProgram` without deps).

```mermaid
flowchart LR
  M00 --> M01
  M01 --> M02 & M04 & M13
  M02 --> M03 & M07 & M13
  M04 --> M05 & M06
  M03 --> M06 & M08 & M12
  M07 --> M08 & M11
  M06 --> M09
  M09 --> M10 & M11
  M02 --> M10 & M11
  M04 --> M12
  M08 --> M12
  M05 & M10 & M11 & M12 & M13 --> M14
```

**Cut list** if time runs short (never cut sealed tests, regression, code gates, the ladder or rule checkers): 1 spec council → 2 UI vision reviewer → 3 dashboard → 4 parallel cards → 5 Lighthouse → 6 watch window → 7 lower-priority Codisoc checks.

---

## 10. Setup and running

**Prerequisites:** Node 22.12+ (Node 24 works; `.nvmrc` says 22), git, and Git Bash on Windows.

```sh
npm ci
cp .env.example .env    # fill in the values; .env is git-ignored
npm run check           # typecheck + lint + format:check + unit/integration tests
npm run test:live       # live tests; each skips until its secrets are in .env
```

### Environment variables (names only; see `.env.example`)

| Group | Variables |
|---|---|
| Potato (non-production app) | `POTATO_CLIENT_ID`, `POTATO_CLIENT_SECRET`, `POTATO_REDIRECT_URI`, `POTATO_BASE_URL`, `ENV` (must be `dev`) |
| Sunset registry (read-only CI account) | `NPM_THERIXAI_USERNAME`, `NPM_THERIXAI_PASSWORD` |
| Model providers | `GEMINI_API_KEY`, `NVIDIA_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `OPENCODE_API_KEY`, `ZAI_API_KEY` |

### Sunset registry login

```sh
scripts/npm-login.sh && npm ci
```

The script reads the two `NPM_THERIXAI_*` values from the environment or `.env`, writes the token only to the user-level npm config, and never to the project `.npmrc` (which holds just the scope line). A wrong password exits 1 with "registry 401"; an unreachable registry exits 2.

### npm scripts

| Script | What it does |
|---|---|
| `npm run build` | Compile to `dist/` (the `factory` bin is `dist/cli.js`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint with `--max-warnings 0` |
| `npm run format` / `format:check` | Prettier write / check |
| `npm test` | Vitest default project (unit + integration) |
| `npm run test:live` | Vitest live project (real models, real registry) |
| `npm run check` | The done gate: typecheck + lint + format:check + tests |

### CLI

```sh
factory run <target-repo> --problem problem.md   # start a run
factory status [runId] [--target <path>]          # state of a run (latest if no id)
factory answer <questionId> "<text>"              # answer a human question
factory resume <runId>                            # continue from the saved station
```

There is deliberately no command that edits code (hands-off rule).

### Test levels

| Level | What | Runs in |
|---|---|---|
| unit | Pure functions, no network, no git | `npm run check` |
| integration | Real git, child processes, fixture repos in `test/fixtures/`, a fake LLM server | `npm run check` |
| live | Real free models or the real registry (`*.live.test.ts`) | `npm run test:live` only |

Useful fixtures: `sample-app` (a small target app), `sunset-app` (Sunset UI app; `.claude/launch.json` starts its dev server on port 5173), `fake-sunset` (a stand-in package), `harness-site` (pages that break each harness check), `login-good` / `login-no-state` (login test targets), `problems/items-filter.*` (sample problem, spec and patch).

---

## 11. Working on the factory (conventions)

**Spec-driven loop, per task:**

1. Read the task and the spec section it cites.
2. Write or extend the task's tests first; they must fail (red).
3. Implement only what the task asks.
4. Run `npm run check`.
5. Tick the task in `TASKS.md` and add a one-line note if anything differed from the plan.
6. Only then start the next task.

**Rules:**

- Task markers: `[ ]` not started, `[~]` in progress, `[x]` done, `[-]` cut (with a reason).
- **Spec first.** If a task shows the spec is wrong or silent, update the spec, then the PLAN, then the code.
- Don't start a module until its dependencies meet their "done when" (or work against a stub the PLAN names).
- Tags: **(human)** tasks are done by a person; **(cut-N)** tasks can be dropped in that order.
- IDs: tasks `M03.04`, tests `M03.T04`, rules as in the spec (`AUTH-03`, `UI-12`, `S-4`, `BE-ROUTE-01`).
- Everything a person tunes lives in `models.yaml` and `factory.config.yaml`, read through `src/core/config.ts`.
- Shared types are defined once in `src/core/schemas.ts`; never redefine them.
- One branch and one pull request per module (`mNN-<name>`), merged into `main`.
- **Never commit `.env` or any secret value.** Only `.env.example` with empty values is committed. `.gitignore` also excludes `var/`, `.factory/`, `dist/` and `node_modules/`.

---

## 12. Open questions and risks

**Open questions for the organizer:** can factory code be written before Saturday; which codebase; where "deploy" goes; how long the run window is; the final status format; the free model list; whether the codebase already uses Sunset UI; Sunset access, network reachability and the expected contrast setting.

| Risk | Mitigation |
|---|---|
| Free models vanish or rate-limit mid-run | 3-deep pools across providers; preflight; `resume` |
| The codebase isn't Codisoc | Repo map and baseline are generic; the Coditas-wide pack applies anywhere |
| Sunset rules differ from the docs | `UI-SUNSET` generated from the pinned package; unmapped rules shown as "reviewer only" |
| Sunset registry 401 or unreachable | Read-only CI account + `npm-login.sh`; preflight fails fast; warm npm cache with `--prefer-offline` |
| Potato or Sunset not handed out | Services switch turns them off; criteria 1, 3, 4 unaffected |
| A secret leaks into the repo or logs | `.env` only; gitleaks gate; truncator masks tokens |
| The clock runs out mid-feature | Branch always green; run clock freezes at 90% |
| Coder writes code to pass its own tests | Sealed tests from another family; protected paths; test-count check |
| A weak model loops | Stuck detectors; family switch at attempt 3; park and continue |
| Claude used at runtime by accident | Router allowlist rejects Anthropic endpoints; preflight asserts it |

---

## 13. Glossary

| Term | Meaning |
|---|---|
| Dark factory | A software factory that runs with no human touching the code |
| Station | One step of the line (preflight, spec, plan, build, …), each with a gate |
| Card | One self-contained task for a small-context coder: files, criteria, rules, test command |
| Card DAG | The planner's cards with their dependencies |
| Envelope | The typed JSON every agent returns: who, which model, why, evidence |
| Gate | A code check a card must pass before it moves on |
| Sealed tests | Acceptance tests written from the spec by another model family, stored in the vault, never shown to the coder |
| Vault | `var/vault/<runId>/`, where sealed tests live with a sha256 manifest |
| Red check | Sealed tests must fail on the current code before building starts |
| Ladder | The 5-step escalation path for a failing card |
| Fix card | A card created from failure messages or reviewer findings |
| Baseline | Test count, lint and screen-check results recorded at preflight, so only new problems fail |
| Rule card | One standard, where it's written and who checks it |
| Pool | An ordered list of models for one kind of work (think-L, code-S, …) |
| Family | A model lineage (gemini, glm, kimi, …); reviewers and test authors must differ from the coder's |
| Potato | Coditas's OAuth/OIDC login provider |
| Sunset UI | Coditas's sealed React component library |
| OpenCode | The headless coding agent that runs each card |
| Codisoc | The default target monorepo |
| Run clock | The run window; 70% stops low-priority cards, 90% freezes |
