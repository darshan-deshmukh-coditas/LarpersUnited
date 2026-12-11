# Software Factory: implementation plans

This folder breaks the build of the factory into modules, following spec-driven development (SDD).

- **The spec is the source of truth:** [specification/docs/FREE_MODEL_FACTORY_PLAN.md](../specification/docs/FREE_MODEL_FACTORY_PLAN.md). Section references like `§5` and slide references like `[S12]` point into it.
- [FACTORY_DESIGN.md](../specification/docs/FACTORY_DESIGN.md) is the older draft. It is kept for history only, and nothing here builds from it.

## How the SDD loop works

Every module folder has three files:

| File | What it holds | Written when |
|---|---|---|
| `PLAN.md` | Goal, the spec sections it implements, dependencies, scope, design (files and interfaces), "done when", risks | Before any code in the module |
| `TESTS.md` | The test cases, written from the spec rather than from the code. Each has an ID like `M03.T04`, a level and a file. | Before any code in the module |
| `TASKS.md` | Ordered tasks, done **one at a time**. Each task names its files, its tests and its "done when". | Before any code; ticked off as work lands |

**Per task:**
1. Read the task and the spec section it cites.
2. Write or extend the task's tests first. They must fail (red).
3. Implement only what the task asks.
4. Run the gate: `npm run check` (typecheck + lint + unit tests). Live-model tests run separately with `npm run test:live`.
5. Tick the task (`[x]`) and add a one-line note under it if anything differed from the plan.
6. Only then start the next task.

**Rules:**
- **Task markers:** `[ ]` not started, `[~]` in progress, `[x]` done, `[-]` cut (with a reason).
- **Spec first.** If a task shows that the spec is wrong or silent, update the spec doc first, then the PLAN, then the code.
- **Module order.** Don't start a module until the modules it depends on have their "done when" met. A module can start early only against a stub interface that its PLAN names.
- **Tags.** A task tagged **(human)** is done by a person, not by code. Tasks tagged **(cut-N)** can be dropped in that order if time runs short (see "Cut list" below). Untagged tasks are must-haves.

## Modules

The order follows the spec's build order (§9), which is ranked by judging weight [S18]. "Serves" lists the judging criteria from §0.

| # | Module | What it delivers | Spec | Depends on | Slot (§9) | Serves |
|---|---|---|---|---|---|---|
| [M00](M00-foundation/PLAN.md) | Foundation and prerequisites | Repo scaffold, tooling, `.env`, sample target app; the human Thursday tasks (Potato app, Sunset registry access, organizer questions) | §0, §8, §9 | — | Thu | — |
| [M01](M01-core-runtime/PLAN.md) | Core runtime | Envelope and card schemas, run store, SQLite event log, `state.json`, station interface, secret masking and truncation, CLI skeleton | §2, §3, §6 | M00 | Thu night | 3, 4 |
| [M02](M02-model-router/PLAN.md) | Model router | `models.yaml`, pools, budgets, fallback, family rules, capability map, Anthropic block, usage log, LLM client, OpenCode runner, model probes | §4, §8 | M01 | Thu night | 3, 7 |
| [M03](M03-build-loop-gates/PLAN.md) | Build loop and code gates | Worktree per card, coder call, code gates, baseline, failure note and reset, escalation ladder, stuck detectors, commit or park | §2 (station 4), §5 | M01, M02 | Thu night | 1, 3, 5 |
| [M04](M04-test-harness/PLAN.md) | Test harness | Screenshots at 375 and 1440 px, click-crawler, keyboard journey, axe, autocannon, Lighthouse, one JSON report | §0, §7b | M01 | Fri AM | 1, 2, 5 |
| [M05](M05-potato-login/PLAN.md) | Potato stub and login tests | Local OIDC stub, the 7 login tests, the preflight `client_credentials` check | §7c | M01, M04 | Fri AM | 1, 2, 5 |
| [M06](M06-sunset-checks/PLAN.md) | Sunset UI checks | Sunset ESLint gate, setup check, `[sunset-ui]` console check, screen checks S-1 to S-8, baselines | §7d | M03, M04 | Fri AM | 1, 2, 5 |
| [M07](M07-manager-agents/PLAN.md) | Manager agents | Spec writers and judge (`SPEC.md`), planner (card DAG), plan checker, fixer | §2 (stations 1, 3), §5, §7b | M01, M02 | Fri AM | 1, 4 |
| [M08](M08-sealed-tests-integration/PLAN.md) | Sealed tests and integration | Test author on another family, test vault, red check, integration station (regression + sealed), fix cards from failures | §2 (stations 2, 6) | M03, M07 | Fri AM | 1, 5 |
| [M09](M09-rules-registry/PLAN.md) | Rules registry | Rule cards generated from the skills, Coditas-wide pack, `UI-SUNSET` generator, `REGISTRY.md`, "every rule has a checker" test, Codisoc pack checkers | §7a, §7b, §7d, §7e | M01, M06 | Fri PM | 2, 6 |
| [M10](M10-context-packer/PLAN.md) | Context packer and repo map | ts-morph repo map, module summaries, packer with tiers, nearest pattern, Sunset doc selection, generated `AGENTS.md` | §3 | M02, M09 | Fri PM | 2, 6 |
| [M11](M11-reviewers/PLAN.md) | Reviewers | Standards, security, test, UI (vision) and acceptance reviewers; the evidence rule; findings become fix cards | §2 (stations 5, 7) | M02, M07, M09 | Fri PM | 2, 4, 5 |
| [M12](M12-release/PLAN.md) | Release | Merge gate, production build, deploy to preview, smoke tests, promote, git-tag rollback, watch window | §2 (stations 8–10) | M03, M04, M08 | Fri night | 1, 2 |
| [M13](M13-status-dashboard/PLAN.md) | Status and dashboard | Status reporter process, `status.md`, `RUN_REPORT.md`, cost log, the dashboard on `localhost:4317` | §6 | M01, M02 | Fri night | 7, 8 |
| [M14](M14-pipeline-rehearsal/PLAN.md) | Pipeline assembly and rehearsal | Preflight station, the full state machine, card queue and parallel cards, human questions, `resume`, run clock, ceilings, the dress rehearsal | §2, §5, §9 | all | Sat AM | all |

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

## Shared conventions (all modules use these)

**Where code lives.** The factory is its own Node 22 + TypeScript repo, rooted at this folder. It uses the layout in §8: `src/`, `scripts/`, `dashboard/`, `rules/`, `templates/` and `models.yaml`. The **target repo** (Codisoc, or whatever is revealed on Saturday) is a separate checkout whose path is passed to `factory run`.

**Run folders.** These are decisions made in the plans; the spec doesn't fix them.

| Path | What | Why there |
|---|---|---|
| `<target>/.factory/runs/<runId>/` | `SPEC.md`, `state.json`, `events.db`, `cards/*.json`, `envelopes/`, `logs/`, `review/`, `cost.jsonl`, `status.md`, `RUN_REPORT.md` | The trail is kept with the code it describes [S19]. `.factory/` is git-ignored and protected. |
| `<factory>/var/vault/<runId>/` | Sealed tests | Outside the target repo, so no coder worktree can ever see them (idea 2) |
| `<factory>/var/worktrees/<runId>/<cardId>/` | One git worktree per card | Each card starts from a clean commit and can be reset |
| `<factory>/var/map/<repoHash>/` | Repo map cache | Built once at preflight (§3) |
| `<factory>/var/runs.json` | Run index: `runId → target` | `status`, `answer` and `resume` take no target path, so they look the run up here (`--target` overrides it). Written by `factory run` (M01). |

**Shared types.** These are defined once in M01 (`src/core/schemas.ts`). Other modules import them and never redefine them.
- **`Envelope`:** `{ agent, model, station, cardId?, status: "done" | "failed" | "blocked", why, evidence: { files, testOutput?, citations? }, payload }`
- **`Card`:** `{ id, title, criteria, layers, allowedFiles, targetSymbols, nearestPattern?, sunsetComponents?, ruleIds, testCommand, dependsOn, priority, contextTier, kind: "build" | "fix" | "setup" }`
- **`RunState`** (`state.json`): `{ runId, target, startedAt, station, cards: { [id]: { status, attempts, startCommit, model?, parkedReason? } }, gates, questions, clock }`
- **`FactoryEvent`:** `{ ts, runId, station, cardId?, type, data }`
- **`Station`:** `{ name: StationName; run(ctx: RunContext): Promise<StationResult> }`. `StationName` uses the briefing's words [S4]: `understand | specify | plan | build | test | review | deploy | watch`.

**Config.** Everything a person tunes lives in two files: `models.yaml` (M02) and `factory.config.yaml` (M14). The second holds the run window,  the optional-service switches (`services.potato`, `services.sunset`), the ceilings, the card limits (`card.maxTokens`, `card.maxMinutes`, `card.maxAttempts`) and the cut flags (`spec.council`, `reviewers.ui.enabled`, `dashboard.enabled`, `queue.parallel`, `harness.lighthouse`, `release.watch.enabled`). Every module reads it through M01's `config.ts`.

**Plug-in points.** Later modules extend earlier ones through hooks, never by editing them:
- M03 `hooks.pack` (M10), `hooks.review` (M11) and `hooks.replan` (M07);
- M03 `gates.register` and `baseline.register` (M06);
- M04 `harness.register` (M05, M06).

Each hook keeps a default stub in `src/orchestrator/hooks.ts` so M03 can be tested alone. In the integrated line (`src/orchestrator/line.ts`) M10 `installPacker` and M11 `installReviewer` replace `pack` and `review`; M07's `registerReplanHook` exists but is not yet called there, so `replan` still parks. The station-by-module wiring is in [docs/FACTORY_GUIDE.md](../docs/FACTORY_GUIDE.md) §4 "Module wiring".

**Checker names.** Each module that owns checks exports a `CHECKERS` list (gates, harness checks, login tests). M09's registry test uses these lists to prove that every rule's checker exists [S12].

**Test levels.**
- **unit:** pure functions, no network, no git. Part of `npm run check`.
- **integration:** real git, real child processes, fixture repos under `test/fixtures/`, and a fake LLM server (`test/support/fake-llm.ts`, built in M02). Part of `npm run check`.
- **live:** real free models or a real registry. `npm run test:live` only, never in `check`.

**IDs.**
- Tasks are `MNN.KK` (`M03.04`).
- Tests are `MNN.TKK` (`M03.T04`).
- Rule IDs follow the spec (`AUTH-03`, `UI-12`, `S-4`, `BE-ROUTE-01`).

## Cut list (from §9)

Never cut anything that serves criteria 1–3: sealed tests, regression, code gates, the ladder and the rule checkers. If time runs short, drop in this order:

| Tag | What is dropped | Where |
|---|---|---|
| cut-1 | Spec council: use one spec writer, no judge | M07 |
| cut-2 | UI vision reviewer (keep axe + screenshots + crawler) | M11 |
| cut-3 | Dashboard (keep `status.md` and the CLI) | M13 |
| cut-4 | Parallel cards (run one card at a time) | M14 |
| cut-5 | Lighthouse (keep autocannon) | M04 |
| cut-6 | Watch window (keep smoke + rollback) | M12 |
| cut-7 | Lower-priority Codisoc pack checks (§7e is listed in priority order), starting with the MSW states test | M09 |

**If code can't be written before Saturday** (open question 1), use the spec's morning-only order:
1. M01 + M02 + M03 (core).
2. M07 + M08 with one spec writer.
3. M13 (`status.md` only).
4. M04 + M06 (screens, axe, crawler, Sunset lint and the console check).
5. M12 (build + smoke + tag rollback).

The other modules get prepared on paper: prompts, rule cards, the registry, the status template and `models.yaml`.

## Optional Coditas services

Potato credentials and the Sunset registry account may only arrive on the day (spec §0, "Optional Coditas services"). Two settings in `factory.config.yaml`, `services.potato` (`auto|stub|off`) and `services.sunset` (`auto|on|off`), decide what runs. `auto` follows the credentials in `.env`. `resolveServices` in `src/core/services.ts` (M01) is the only code that reads them. Each module's PLAN has a "Fallback when a service is off" section. Build and test everything against the stub and `fake-sunset` first, so nothing waits on the credentials.
