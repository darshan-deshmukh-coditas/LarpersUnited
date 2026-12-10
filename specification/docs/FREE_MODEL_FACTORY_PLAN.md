# Free-Model Dark Factory: Design and Build Plan

**Goal:** a dark software factory that turns one problem statement into working, tested code in the Codisoc monorepo. It runs only on free cloud models, calls a human only when truly stuck, and reports its own status.
**Built for:** the AI FwD Buildathon (Sat 12 Dec 2026). Runtime rules: free/open models only (no Claude), hands off once the problem is revealed, leave a trail (commits, logs, cost), and hidden tests decide.
**Supersedes:** `FACTORY_DESIGN.md` (that draft assumed paid models and human gates).
**Rules source:** `software-factory-session.pdf`, the Buildathon briefing (23 slides). `[S12]` means slide 12. Section 0 checks every rule in it against this plan.

---

## 0. What the briefing requires, and where this plan meets it

### Judging, in order of weight [S18]

The first criterion counts most by far, and on a close call "the factory whose work actually works wins". Every design choice below is ranked against this list.

| # | Criterion | Where the plan meets it |
|---|---|---|
| 1 | **The feature works:** hidden tests pass, nothing built earlier breaks | Sealed tests (station 2), baseline + full regression (stations 0, 6), branch always green (idea 8) |
| 2 | **Coditas standards:** our rules and our full build process | Rule registry with a checker for every rule (§7), the Coditas-wide pack first (Potato, Sunset UI), full SDLC including deploy and watch (stations 9–10) |
| 3 | **Runs alone:** no person touching the code | Code runs the line, escalation ladder, a human only in 3 cases (§5) |
| 4 | **Agent team:** clear jobs, clear handoffs | Roster mapped to Manager / Builder / Tester / Reviewer, handoff files that record *why* (§2) |
| 5 | **Checks itself** | Sealed tests on another model family, separate reviewers, gates that check the real diff (ideas 2, 5) |
| 6 | **Knows the code** | Repo map, nearest-pattern example per card, generated `AGENTS.md` (§3) |
| 7 | **Cost and time:** tokens used, minutes taken | Tokens and wall-clock minutes per call and per station in the event log, run clock (§4–6) |
| 8 | **Control screen** | Dashboard + CLI (§6) |

### Every rule in the briefing: where it's written, who checks it [S12]

"If nobody checks a rule, it is a wish, not a rule." [S12]

| Rule | Where it's written in the factory | Who checks it |
|---|---|---|
| Free or open models only at run time. No Claude, no Opus. [S19] | `models.yaml` allowlist | The router rejects any Anthropic endpoint; preflight asserts it |
| Hands off after the reveal. You may watch, restart and answer questions. [S19] | §5 | The CLI has only `run`, `status`, `answer` and `resume`; nothing edits code |
| Leave a trail: commits, logs and cost for every run [S19] | `.factory/runs/<id>/` | The ship gate fails if the event log, cost log or `RUN_REPORT.md` is missing |
| Status every few minutes, same shape for every team, written by the factory [S20] | §6 | A separate reporter process; it reports its own staleness |
| Built the right thing [S8] | `SPEC.md` acceptance criteria | Acceptance reviewer + sealed tests |
| Works end to end: unit tests and real user journeys [S8] | Card tests + Playwright journeys | Integration station |
| Looks right on desktop and on a phone [S8, S9] | UI rule cards | Playwright screenshots at 375 px and 1440 px wide + UI reviewer |
| Real clicks: every plan and button [S9] | `rules/coditas/JOURNEYS.md` | Click-crawler in integration (§7) |
| Accessible: readable contrast, works with a keyboard [S9] | `rules/coditas/A11Y.md` | axe + a keyboard-only journey test |
| Broke nothing [S8] | Baseline from preflight | Full regression suite; the test count can't drop |
| Safe: no leaked keys, no open doors [S8] | `AGENTS.md` + security rule cards | gitleaks + semgrep + security reviewer + object-level authorization tests |
| Fast enough: pages and APIs respond in time [S8] | `rules/coditas/PERF.md` | autocannon on new routes, Lighthouse on new pages (§7) |
| Follows our rules: Potato login, Sunset UI, our standards [S8, S12] | Skill files in the repo → rule cards; `UI-SUNSET` generated from the Sunset package's `agents/rules.md` | Potato: reviewer + login test (§7c). Sunset: the shipped `sunset/*` ESLint rules + TypeScript in the code gate, the `[sunset-ui]` console check and screen check at 375/1440 px, axe, and the UI reviewer (§7d) |
| Ships safely: deploys in steps, can roll back [S8] | Deploy station | Smoke tests on a preview before promotion; automatic rollback (stations 9–10) |
| Every change has tests [S12] | `AGENTS.md` | The merge gate blocks a card that changes source with no test changes |
| Tests come from the ticket, not from the code [S10, S11] | Idea 2 | The test author never sees code diffs |
| When a check fails, the work goes back, never forward [S11] | §5 | No path from a failed gate to a commit; parked cards never merge |
| Every handoff written down: who did what, and why [S10] | `.factory/runs/<id>/` | The envelope schema requires `agent`, `model` and `why` |

### Optional Coditas services (fallback if the day doesn't hand them out)

The Potato app credentials and the Sunset registry account (`NPM_THERIXAI_*`) are given out on the day, so the factory must run without either. Two settings in `factory.config.yaml` (default `auto`) decide, and `resolveServices` (M01) is the only code that reads them:

| Service | `auto` | Other values |
|---|---|---|
| `services.potato` | `full` if all four `POTATO_*` vars are set, otherwise `off` | `stub`: keep the login rule and tests against the local stub, without real credentials. `off`: leave Potato out. |
| `services.sunset` | `on` if `NPM_THERIXAI_USERNAME` and `NPM_THERIXAI_PASSWORD` are set, otherwise `off` | `on`: the account is required, and preflight stops the run without it (§5, case c). `off`: leave Sunset out. |

**Potato `off` drops:** the `AUTH-POTATO` rule card, the Potato stub, the 7 login tests, the AUTH-03 bundle check, the preflight `client_credentials` call, and the planner's login card. If the problem needs login, the codebase's own auth is used and the standards reviewer checks it against the codebase pack (§7e) only.

**Sunset `off` drops:** the `UI-SUNSET` rule card, the Sunset ESLint gate, the setup check, the S-1 to S-8 screen checks, `[sunset-ui]` console matching, the Sunset docs in the packer, the merged `AGENTS.sunset.md`, the registry login and `npm ci` check in preflight, and the setup card. UI follows the codebase's own kit (shadcn and Tailwind on Codisoc, §7e). The generic harness checks still run: screenshots at 375 and 1440 px, click-crawler, keyboard journey, axe, and any console error or page error. The UI reviewer judges the screenshots against the mock and the axe report, with no `UI-SUNSET` card.

**Both off** is the safe floor. The sign-in page then uses the codebase's own components. The run report's header lists what was left out and why, so the judges see it was a choice and not an omission. Leaving them out costs points on criterion 2 (Coditas standards), but never on criteria 1, 3 or 4.

### Open questions for the organizer (ask before Friday night)

1. **Can factory code be written before Saturday?** The briefing says to *plan on paper* before Saturday [S21] and to *build your factory* on Saturday morning [S17]. §9 assumes building Thursday–Friday. If only the morning is allowed, use the morning-only order in §9.
2. **Which codebase?** "One Saturday. One codebase." [S16] If it isn't Codisoc, the Codisoc packs drop out and the Coditas-wide pack carries the standards.
3. **Potato and Sunset UI** [S8, S12]. **Answered from their docs:** Potato in §7c, Sunset UI in §7d (read 10 Dec). Sunset ships its own agent docs, ESLint rules and an `AGENTS.md` template inside its package, and the factory uses them. Still ask whether the judges expect any other official skill file.
4. **Where does "deploy" go on Saturday?** A preview URL, a local container, or the internal push-to-main pipeline [S14].
5. **How long is the afternoon run window?** It sets the run clock (§5).
6. **The final status format, and where judges read it.** The slide is marked *Draft* [S20].
7. **The free model list** the organizer promised [S19, S21].
8. **Does the Buildathon codebase already use Sunset UI?** If yes: which version is pinned, and are `SunsetProvider`, the committed `.npmrc` and the ESLint plugin already in place? If no: do new screens bring Sunset in next to the existing components (our default, §7d setup card)? On Codisoc this matters, because `frontend-standards` builds screens from shadcn components copied into the app, and `sunset/no-foreign-ui-imports` rejects a copied `components/ui`. Our default is that the Coditas-wide pack wins on new screens and old screens stay as they are.
9. **Sunset access and contrast.** Can we get the read-only CI account's username and `NPM_THERIXAI_PASSWORD`, and will the Buildathon network reach `https://npm.therixai.com`? Do the judges expect `contrast="aa"` (meets WCAG 2.2 AA, our default, UI-18) or Sunset's default house look?

---

## 1. The ideas the design rests on

Each idea comes from research into roughly 15 open-source factories listed on awesome-software-factories.fyi. The source is in brackets.

1. **Code runs the line, models work the stations.** A deterministic Node/TS orchestrator owns the loop, the gates, git and retries. An LLM never decides what runs next. [Super Simple Software Factory, dark-factory-experiment: an LLM dispatcher "hallucinated runs"]
2. **Nobody marks their own homework.**
   - A separate agent, on a **different model family**, writes **sealed acceptance tests** from the spec before any code exists. They are stored **outside the worktree**, so the coder can't see them.
   - The coder only ever sees failure messages.
   - This rehearses the judges' hidden tests. [DUBSOpenHub dark-factory, coleam00 holdouts, Buildathon slide 11]
3. **Small context is a packaging problem, not a model problem.**
   - The big-context models do the thinking: understand, specify, plan, review the whole change.
   - The small-context models get **one self-contained task card** at a time: target files, the relevant code snippets inlined, the 5–10 standards rules that apply, acceptance criteria, and the test command.
   - They are never told to "go read the spec". [LoopTroop beads, APM, opencode-swarm plan cursor]
4. **A failed session is thrown away, not continued.** On a real failure the factory:
   - resets the worktree to the card's start commit,
   - writes a 5-line failure note,
   - starts a fresh session.

   Format slips are corrected in the same session, because that costs one message. [LoopTroop "Ralph loop", GSD, SSSF]
5. **Trust the diff, not the narration.**
   - Every agent returns a typed JSON envelope, and gates check what it claims against the real git diff and the real test run.
   - Free models sometimes report success after making zero tool calls. [SSSF envelopes, ClawdBytes report]
6. **Rules are only rules if something checks them.** Every standard in `backend-standards` / `frontend-standards` becomes a **rule card**: the rule, where it is written, and who checks it (a linter, a test or a reviewer checklist). [Buildathon slide 12]
7. **Rate limits are the real enemy.** Free tiers give tens to hundreds of requests per day per model. A router spreads work across providers, tracks budgets and falls back across model families.
8. **The branch stays green and shippable after every card.** Cards merge one at a time, and only after every gate passes. If the clock runs out, what is on the branch works. The planner orders cards so each acceptance criterion gets a thin end-to-end slice first, then depth. [S18: "the factory whose work actually works wins"]
9. **The line covers the whole SDLC, not just code:** understand, specify, plan, build, test, review, deploy, watch [S4]. "Our full build process" is judged [S18].
10. **The harness is most of the work** [S9]. The testing machinery (phone and desktop screenshots, real clicks, accessibility, speed) is built before smarter prompts. "The model matters less than what you build around it." [S22]

---

## 2. Workflow (stations)

```mermaid
flowchart TD
    IN([Problem statement via CLI]) --> S0

    subgraph PREP[Station 0 - Preflight - code only]
      S0[Ping every model, verify tool-calling, load budgets] --> S0b[Baseline: install, typecheck, lint, full test suite]
      S0b --> S0c[Repo map: symbol index + module summaries]
    end

    S0c --> S1
    subgraph THINK[Thinking stations - large-context models]
      S1[Spec writer A and B draft independently] --> S1c[Spec judge merges, lists assumptions]
      S1c --> S2[Sealed test author - different family]
      S1c --> S3[Planner: task cards DAG]
      S3 --> S3c[Plan checker: coverage + card fits budget]
    end
    S2 -.tests stored outside repo.-> VAULT[(Test vault)]

    S3c --> Q{{Card queue - ready cards first}}
    Q --> B
    subgraph BUILD[Build loop per card - small-context coder in fresh OpenCode session]
      B[Coder edits only allowed files] --> G1{Code gates: scope, typecheck, lint, card tests}
      G1 -- fail --> R1[Failure note, reset, retry / switch model]
      R1 --> B
      G1 -- pass --> RV[Reviewers in parallel: standards, security, tests, UI]
      RV -- changes requested --> R1
      RV -- approved --> CM[Commit card]
    end
    CM --> Q

    Q -- all cards done --> INT
    subgraph VERIFY[Integration - code + reviewers]
      INT[Full regression suite + sealed tests in throwaway copy] --> G2{All green?}
      G2 -- no --> FX[Fix cards from failure messages only] --> Q
      G2 -- yes --> AR[Acceptance reviewer: spec vs final diff]
      AR -- gap --> FX
    end
    AR -- pass --> SHIP[Merge gate - code: all checks wired and green]
    subgraph RELEASE[Deploy and watch - code]
      SHIP --> DP[Production build, deploy to preview] --> SM{Smoke + key journeys on preview}
      SM -- fail --> RB[Roll back to last good build]
      SM -- pass --> PRM[Promote] --> WT[Watch: health checks + error log]
      WT -- errors --> RB
    end
    RB --> FX
    WT -- quiet --> OUT([Branch + report + cost log])

    R1 -. ladder exhausted .-> HUMAN[Ask human - only blocking questions]
    HUMAN -.answer.-> Q
    STATUS[[Status reporter every 3 min]] -.reads event log.-> DASH[Dashboard + status.md]
```

### Station by station

The status report names stations with the briefing's words [S4]: **understand** (0), **specify** (1), **plan** (3), **build** (4), **test** (2, 6), **review** (5, 7), **deploy** (8, 9), **watch** (10).

| # | Station | Who | Input → Output | Gate (who checks) |
|---|---|---|---|---|
| 0 | **Preflight** | code | config → model health, registry access, baseline results, repo map | Every model answers a tool-call probe. It first resolves the optional services (§0): Potato and Sunset checks below run only for a service that is on. `scripts/npm-login.sh` logs in to the Sunset registry with the read-only CI account (`NPM_THERIXAI_PASSWORD`, never a personal token), then `npm ci` must fetch the pinned `@coditas-ai/sunset-ui`. A 401 or an unreachable registry stops the run here as a missing secret or service (§5, case c). The baseline test count, lint baseline and screen-check baseline are recorded so "broke nothing" can be measured. |
| 1 | **Spec** | 2 thinking models + 1 judge | problem + repo map summary → `SPEC.md`: user stories, **verbatim** acceptance criteria, API contract, UI states, assumptions | Judge checks that every sentence of the problem maps to a criterion. |
| 2 | **Sealed tests** | test author (different family from the coder) | `SPEC.md` + public contracts → API tests (Supertest), UI tests (Playwright) | Must run red on the current code: a test that already passes proves nothing. |
| 3 | **Plan** | planner + plan checker | spec + repo map → task-card DAG (`.factory/cards/*.json`) | Every criterion is covered by a card, every card fits the coder's context budget, and parallel cards touch disjoint files. |
| 4 | **Build** | coder (OpenCode, headless) | one card → diff + envelope | Code gates: write scope, protected paths, typecheck, lint, the card's own tests, no new skips/disables. |
| 5 | **Card review** | reviewers in parallel | card diff + rule cards → verdict JSON with file:line | Each reviewer must cite evidence. A finding without evidence is dropped. |
| 6 | **Integration** | code | branch → full suite + sealed tests | Failure messages (not test source) become fix cards. |
| 7 | **Acceptance** | acceptance reviewer | spec + final diff + test report → pass or gaps | Gaps become fix cards. |
| 8 | **Ship** | code | → commits, `RUN_REPORT.md`, cost log | The merge gate also asserts that each check exists and actually ran (no "green because deleted"). |
| 9 | **Deploy** | code | green branch → production build on a preview, then promoted | Smoke tests and the key user journeys pass on the preview before promotion. The last good build is kept for rollback. [S8 "deploys in steps, and can roll back"] |
| 10 | **Watch** | code (+ fast model to triage errors) | running app → health checks, error log for a short window | Any 5xx or failed health check rolls back and opens a fix card. |

### Agent roster ("separate person for each job")

The briefing's four jobs [S10] map onto this roster:
- **Manager:** spec writers, spec judge, planner, plan checker and fixer. The orchestrator code hands out the cards.
- **Builder:** backend and frontend coders, one card at a time.
- **Tester:** sealed test author and test reviewer. Tests come from the ticket, never from the code.
- **Reviewer:** standards, security, UI and acceptance reviewers.

"A second pair of eyes, ideally with different instructions" [S11]: each reviewer has its own prompt and checklist, and a model family different from the coder's.

Every envelope records `agent`, `model`, `card`, `why` (one or two sentences on the decision) and `evidence` (files, test output). That is the written handoff: "who did what, and why" [S10].

| Role | Job | Context it gets | Model tier |
|---|---|---|---|
| Spec writer ×2 | Turn the problem into a spec | Problem, repo map summary, standards index | **Think-L** |
| Spec judge | Merge the two drafts, flag ambiguity | Both drafts, problem | Think-L |
| Sealed test author | Acceptance tests from the spec only | Spec, route/component contracts | Think-M, **different family from the coder** |
| Planner | Task cards, dependency order | Spec, repo map, module summaries | Think-L |
| Plan checker | Coverage, size and conflict check | Cards, spec | Think-M |
| Backend coder | One backend card | Card only (≈6–12K tokens) | **Code-S** |
| Frontend coder | One frontend card | Card only + design-mock excerpt | Code-S |
| Standards reviewer | backend-/frontend-standards rule cards | Diff + only the matching rule cards | Review-M (≠ coder family) |
| Security reviewer | OWASP API Top 10, secrets, injection, object-level authorization (BOLA) | Diff + security rule cards + gitleaks/semgrep output | Review-M |
| Test reviewer | Do tests assert behaviour? Are 401/403/400 covered? | Diff of tests + card criteria | Review-M |
| UI reviewer | Desktop and phone screenshots vs mock, axe report, Sunset rules a script can't check (§7d) | Screenshots + mock + axe JSON + screen-check JSON + `UI-SUNSET` card | **Vision** model |
| Acceptance reviewer | Spec vs final diff | Spec + diff summary + test report | Think-L |
| Fixer | Turns failure messages into fix cards | Failure output (truncated) | Think-M |
| Status reporter | Writes the status block | Event log (no model needed; template) | code |
| Utility | Repairs malformed JSON, summarizes logs, triages errors | Small snippets | **Fast** |

---

## 3. Context strategy for small and large models

**Context packer (code, not a model).** It builds every prompt from parts, each with a token budget, and decides from the model's context size what fits:

```
[stable prefix: role prompt (trimmed for weak models) + output schema]   ← kept identical across calls (prefix caching)
[rule cards matching the layers this card touches]                      ← 5-10 rules, not the whole skill
[card: goal, acceptance criteria verbatim, allowed files, test command]
[code: target files whole if small; else the symbols listed in the card, via the repo map]
[last failure note, if retrying]                                        ← 5 lines max
```

**Context tiers.** Each model declares its context size in `models.yaml`. The packer adapts to it:

| Tier | Window | What the coder gets |
|---|---|---|
| S | ≤32K | Card + target symbols only. Whole-file edit format for files < 200 lines. |
| M | 32–128K | Card + whole target files + 1-hop neighbours (imports/callers). |
| L | 128K+ | Card + whole module folder. Used for planning and review, not coding. |

**Other rules:**
- **Repo map** (built once at preflight):
  - a deterministic symbol index made with `ts-morph`: exports, routes, models, components, imports;
  - a one-paragraph summary per module, written by a cheap large-context model;
  - both cached in `.factory/map/`.

  Planners read the map. Coders get only what the planner chose for their card.
- **Nearest pattern** ("knows the code" [S18 #6]): for each card the planner names the closest existing file of the same kind (route, service, page, table, test). The packer inlines it as the example to copy, so a weak coder copies house style instead of inventing it.
- **`AGENTS.md` in the target repo** ("the repo's agent instructions" [S12]): preflight writes one into the worktree, which OpenCode reads on every session. It contains the Coditas-wide rules, the real typecheck/lint/test commands from the baseline, and the protected paths. Coders can't edit it.
  - It **merges Sunset's official `AGENTS.md` template** (`templates/AGENTS.sunset.md`, §7d): for UI work, read `agents/global.md`, then `agents/rules.md`, then the component's own file, all in `node_modules/@coditas-ai/sunset-ui/`. It keeps the template's line about reading the installed package and never the site, which matters because the site needs a sign-in and an agent that tries it wastes calls.
  - If the repo already has an `AGENTS.md`, preflight keeps its content and adds the factory's and Sunset's sections below it.
- **Sunset docs for frontend cards** (§7d). The library's docs are too big to send whole, so the packer sends only what the card uses:
  - the planner names the Sunset components each frontend card uses, picked from `agents/components/index.md`;
  - the packer inlines the `agents/components/<name>.md` file for each of them, plus the `UI-SUNSET` rules that apply to those components and to the card's layer (page, form, table, overlay). That is the matching part of `agents/rules.md`, through the generated card;
  - `agents/setup.md` goes only to the setup card, and `agents/templates/auth-split.md` only to the sign-in card;
  - coders never get `agents/sunset-full.md` or `llms-full.txt`. Those are the whole library, kept for L-tier reviewers if they need it.
  - If the repo has no page of the kind yet, the nearest pattern is an example page from the package's shadcn registry (`registry/<item>.json`).
- **Split the standards** into `rules/backend/*.md` and `rules/frontend/*.md`, one rule per card with an ID, e.g. `BE-ROUTE-01`, `FE-API-03`. Route each rule card to a layer (route, service, repo, schema, migration, page, form, table, RTK endpoint). `rules/coditas/UI-SUNSET.md` is generated the same way, by a script, from `agents/rules.md` in the pinned Sunset package (§7d).
- **Tool output is truncated** to the head plus the last 40 lines, with a handle to fetch more. This matters most for test logs. The truncator also **masks secrets** before anything reaches a prompt or a log: the Potato client secret, refresh and bearer tokens, `NPM_THERIXAI_PASSWORD` and any npm `_authToken`.
- **Fresh session per card.** Never continue a failing session. Start a new session at about 60% of the window: quality drops well before the limit.
- **Edit hygiene for weak models.**
  - Normalize whitespace and quotes before search/replace.
  - Use whole-file rewrites for small files.
  - Feed malformed tool arguments back as errors instead of crashing the turn.
- **Handoffs are files.**
  - Every station writes its output to `.factory/runs/<id>/`.
  - The next station reads the file, not the chat.
  - This makes runs resumable and judgeable ("leave a trail").

---

## 4. Model routing (free cloud only)

**Routing is config, not code.** The organizer will publish where to get free models, so the roster below is a starting point (checked 10 Dec 2026) to swap on Saturday.

```yaml
# models.yaml (sketch)
pools:
  think-L:  [gemini-4-hydrogen@google, kimi-k3.1-pro@nvidia, nemotron-3-ultra:free@openrouter]
  think-M:  [kimi-k3.1-pro@nvidia, glm-5.3-flash@nvidia, gemini-3.8-flash@google]
  code-S:   [deepseek-v4.1-flash-free@opencode-zen, glm-5.3-flash@nvidia, glm-4.7-flash@zai]
  review-M: [mistral-large-4@nvidia, gpt-oss-120b@groq, gemma-4-31b-it:free@openrouter]
  vision:   [gemini-3.8-flash@google, nemotron-3.5-super-vl:free@openrouter]
  fast:     [gpt-oss-20b@groq, gemma-4@google, glm-4.5-flash@zai]
rules:
  reviewer_family_must_differ_from: coder
  test_author_family_must_differ_from: coder
  on_429: next-in-pool          # never sleep the whole line
  escalate_family_on_retry: 2   # retry 2 uses a different model family
```

**The router:**
1. Keeps a token-bucket per provider (RPM, RPD, TPM) and picks the first model in the pool with budget left.
2. On a 429, 5xx or timeout, moves to the next model and records it.
3. Enforces family rules: the reviewer and test author never share a family with the coder.
4. Keeps a capability map (tools? vision? `tool_choice` modes?) and never sends a parameter a model doesn't support. Unsupported parameters fail silently.
5. Logs tokens, calls and wall-clock time per model and per station. Judges score "tokens used and minutes taken" [S18 #7], so both go in the run report.

**Budget reality.**
- Gemini Flash gives about 20 requests/day and OpenRouter free about 50/day. Spend those on **thinking** calls only: spec, plan, acceptance and UI review.
- NVIDIA build (about 40 RPM), Groq and OpenCode Zen carry the high-volume coding and review calls.
- Groq's 8K tokens-per-minute cap means it is used only for diff-sized prompts.

---

## 5. Retries, escalation and when to call a human

The escalation ladder for a card:

| Attempt | Action |
|---|---|
| 1 | Coder (primary model), fresh session |
| 2 | Same model, fresh session + failure note |
| 3 | **Different model family**, fresh session + failure notes |
| 4 | Fixer re-plans: split the card into smaller cards, or widen the context tier |
| 5 | Park the card and continue the others. Raise a **human question** only if the card blocks the remaining work. |

**Stuck detectors (code).** These skip straight to the next rung:
- the same test fails 3 times;
- the same file is edited back and forth;
- no diff after a "done" envelope;
- no events for 4 minutes (stall timeout). A coder session that is silent for 4 minutes is killed early.

A stuck signal on attempt 1 skips the same-model retry and goes straight to attempt 3 (a different family). On attempt 2 or 3 it moves up one rung as usual. A plain failure moves one rung. A "does not fit the window" answer from the context packer goes straight to attempt 4.

**A human is asked only when:**
- (a) the two spec drafts disagree on something that changes behaviour and no default exists in the repo;
- (b) a card has gone through the whole ladder and blocks other work; or
- (c) a required secret or service is missing.

Questions appear on the dashboard and in the CLI (`factory answer <id> "..."`). The factory keeps working on other cards while it waits.

**Guards that must be real:**
- **Protected paths:** coders may not touch tests they didn't create, lint/tsconfig, the `.factory/` folder, or rules files.
- **Any `eslint-disable`, `.skip`, `.only` or `@ts-ignore` added by a coder fails the card.**
- **Spend and time ceilings:** per card and per run.
- **Failed work goes back, never forward [S11].** There is no code path from a failed gate to a commit. A parked card never merges partly; its criteria are listed as "not done" in the run report.
- **Run clock.** Set from the afternoon window (open question 5).
  - At 70% of the window, stop starting cards for lower-priority criteria. Spend the rest on making failing sealed tests pass.
  - At 90%, freeze: final integration, deploy, report.
  - Because the branch is always green (idea 8), stopping at any moment leaves working software.

---

## 6. Status and dashboard

**Event log.**
- Every station appends events to SQLite (WAL) under `.factory/runs/<id>/events.db`.
- The dashboard and the status writer only read it.

**Status block.** Written every 3 minutes to `status.md` and printed to the CLI, in exactly the Buildathon shape [S20]:

```
# status · team <name> · 14:45
task:      3 of 7 · RTK endpoint for risk filters
station:   review
tests:     14 of 16 passing
commits:   23 so far
cost:      $0.00 so far
stuck on:  nothing
```

- **Same shape for every team, so judges can compare** [S20]. Keep the six labels as they are, and use one station word from [S4]. Extra detail (sealed vs regression split, tokens and calls per model, minutes per station) goes below a `---` line in `status.md` and on the dashboard, never inside the six lines.
- **Written by the factory; if it stops, that shows** [S20]. The reporter is its own process. If no event arrived for 4 minutes, it writes `stuck on: no progress for N min (last: <station>)` instead of repeating the last good block.
- **Honest numbers** [S20]: tests come from the last real test run, commits from `git rev-list --count`, cost and tokens from the router log. The reporter never asks a model.
- The template is one file, because the slide is a draft and the format may change on the day.

**Dashboard** (Vite + React, read-only, served by the orchestrator):
- pipeline lane showing which station each card is in;
- live log tail;
- per-model call/429 counters and remaining daily budget;
- test trend;
- open human questions;
- a cost table.

It is a "control screen", which is judging criterion 8.

---

## 7. Standards: Coditas-wide rules first, then codebase packs

### 7a. Rule registry

`rules/REGISTRY.md` lists every rule with the briefing's three answers: what the rule is, where it is written, who checks it [S12]. A test in the factory's own suite fails if any rule has no checker.

### 7b. Coditas-wide pack (`rules/coditas/`, applies to any codebase)

These come straight from the briefing, so they apply whichever codebase is revealed.

| Rule | Where it's written | Who checks it |
|---|---|---|
| **Login uses Potato** [S12] | `rules/coditas/AUTH-POTATO.md` (§7c) | Standards reviewer + static checks + the login test suite against a local Potato stub (§7c) |
| **Screens use Sunset UI** [S12] | `rules/coditas/UI-SUNSET.md` (§7d), generated from `agents/rules.md` in the pinned `@coditas-ai/sunset-ui` package | Code gate: the shipped `sunset/*` ESLint rules, TypeScript and the setup check. Screen check at 375 and 1440 px: `[sunset-ui]` console check, overlay, foreign-kit, font, no-reload and axe checks. UI reviewer for the rest (§7d) |
| **Every change has tests** [S12] | `AGENTS.md` | Merge gate: a card that changes source files with no added or changed test files fails; the test count of each test file the card ran can't drop below its baseline |
| **No passwords or keys in code** [S12] | `AGENTS.md` | gitleaks in the code gate and in the merge gate. The gate fails closed if the gitleaks binary is missing |
| **Fast enough** [S8] | `rules/coditas/PERF.md` (starting budgets: new API p95 under 300 ms at 20 rps locally; new page LCP under 2.5 s on the mobile profile) | autocannon on new routes and Lighthouse CI on new pages, in integration |
| **Works with a keyboard, readable contrast** [S9] | `rules/coditas/A11Y.md` | axe with zero violations + a keyboard-only Playwright journey |
| **Every button does something** [S9] | `rules/coditas/JOURNEYS.md` | Click-crawler: on each new or changed page, click every button and link; fail on console errors, 5xx responses or dead clicks |

The Potato card is written from its docs (§7c) and the Sunset UI card from its docs (§7d). The two meet on the sign-in page (§7d, "Sign-in page").

**Hands-off adaptation of the skills.** Both skills open with an interactive intake (AskUserQuestion for change type, module and part name). Hands off means nobody answers it [S19]. When rule cards are generated, the intake step is dropped: the spec station decides the change type, module and part name itself and records them in `SPEC.md` as assumptions. A human is asked only if behaviour depends on the answer (§5, case a).

### 7c. Potato login ("Login with Coditas")

> **Optional.** Applies only when `services.potato` is `full` or `stub` (§0 "Optional Coditas services"). When it is `off`, none of this runs.

**Source:** https://potato.coditas.org/docs/auth/overview and the 7 Authentication pages after it (read 10 Dec 2026).

**What Potato is.** Coditas's central OAuth 2.0 / OpenID Connect provider. Users sign in with Google Workspace, and only `@coditas.com` accounts get through. Base URL `https://potato.coditas.org`.

| Endpoint | Use |
|---|---|
| `GET /auth` | Start sign-in: `response_type=code`, `client_id`, `redirect_uri`, `scope=openid profile email`, `code_challenge`, `code_challenge_method=S256`, `state` |
| `POST /auth/token` | `grant_type=authorization_code` (with `code_verifier` and `client_secret`), `refresh_token`, or `client_credentials` (server-to-server) |
| `GET /auth/userinfo` | Profile (`sub`, `name`, `email`, `picture`, `email_verified`); 401 if the token is invalid or expired |
| `POST /auth/logout` | Bearer access token + `refresh_token` in the body; revokes it |
| `/.well-known/jwks.json`, `/.well-known/openid-configuration` | Public keys to verify RS256 tokens locally |

Tokens: access token and ID token are RS256 JWTs valid 7 days. The refresh token is opaque, valid 30 days of inactivity, and **rotates**: each use returns a new one, and replaying an old one is rejected.

**Rule card `AUTH-POTATO`** (what the coder and reviewer get):

| ID | Rule | From the docs | Who checks it |
|---|---|---|---|
| AUTH-01 | Sign-in uses Authorization Code + PKCE with `S256`. No implicit flow, no other identity provider, no home-made password login. | "PKCE is required", `code_challenge_method` must be `S256` | semgrep (no `response_type=token`, `S256` present) + login test 1 |
| AUTH-02 | Send `state` and verify it on the callback. | `state` is "recommended" for CSRF; we make it required | Login test 2 |
| AUTH-03 | The code exchange runs on the backend. `client_secret` and `code_verifier` never reach the browser. | "The verifier stays on your server"; the backend exchanges the code | gitleaks + a check that the frontend bundle contains no `client_secret` + security reviewer |
| AUTH-04 | `POTATO_CLIENT_ID`, `POTATO_CLIENT_SECRET`, `POTATO_REDIRECT_URI` and `POTATO_BASE_URL` come from env, with names listed in `.env.example`. *(These names are our convention; the docs name no env vars.)* | The secret "is shown only once" and is stored hashed | gitleaks + a check that `.env.example` lists them |
| AUTH-05 | Protected backend routes verify the RS256 access token with the JWKS (issuer and expiry). Where revocation matters (admin actions, deactivated users), call `/auth/userinfo` instead. | "Local verification does not see revocation" | Login tests 4–5 + reviewer |
| AUTH-06 | Store the newest refresh token after every refresh; never reuse an old one. | "Refresh token rotation" | Login test 6 |
| AUTH-07 | Logout calls `POST /auth/logout` with the refresh token, then clears every token the app stored. | "Client-side cleanup" | Login test 7 |
| AUTH-08 | Server-to-server calls with no user use the `client_credentials` grant, not a user's token. | "Client Credentials Grant" | Reviewer |
| AUTH-09 | Dev, test and the factory's preview use a **non-production** Potato app. Production apps send `X-Potato-Origin` (or the browser `Origin`) matching an Authorised URL. | "Non-Production: instant credentials… one registration for all dev, QA, staging, UAT" | Preflight checks which credentials are loaded |

**Testing without a person (hands off [S19]).** A real Potato sign-in goes through Google SSO and needs a human, so the factory can't do it during the run. Instead:
- **Potato stub.** A small local server in the factory's harness that copies Potato's contract: `/auth`, `/auth/token` (all three grants, with PKCE checks and refresh rotation), `/auth/userinfo`, `/auth/logout`, and a JWKS signed with a test RSA key. The app under test points at it through `POTATO_BASE_URL`.
- **Login test suite** (part of the sealed tests, run in integration):
  1. An anonymous request to a protected page redirects to `/auth` with `code_challenge`, `S256`, `state` and `scope=openid profile email`; a protected API returns 401.
  2. A callback with the wrong `state` is rejected.
  3. A good callback is exchanged with the matching `code_verifier`, and the protected route then returns 200.
  4. An expired token, a token with a bad signature or a token from another issuer gets 401.
  5. A user whose email isn't `@coditas.com` is rejected (Potato blocks them already; this is defence in depth).
  6. After a refresh the app uses the new refresh token; the stub rejects the old one.
  7. Logout calls `/auth/logout` and leaves no tokens in cookies or storage.
- **Real Potato, once, in preflight.** A `client_credentials` call with the non-production credentials proves they work, with no human and no user data.

**The sign-in page's UI is Sunset's AuthSplit template** (§7d, UI-21). Its button starts the flow above: it goes to the backend route that creates the `code_verifier` and `state`, then redirects to `/auth`. Login test 1 also takes the sign-in page screenshots used by the screen check (§7d, S-8).

**Before Saturday (a human does this, not the factory):** register one **non-production** Potato app (instant; via `POST /auth/applications` or the portal at `/register-app`) with callback URLs for `localhost` and the preview. Save the client secret straight into the factory's `.env`, because it is shown only once and must never be committed.

### 7d. Sunset UI

> **Optional.** Applies only when `services.sunset` is `on` (§0 "Optional Coditas services"). When it is `off`, none of this runs and UI follows the codebase's own kit.

**Source:** https://sunset-ui.therixai.com/docs/getting-started, `/docs/agents`, `/docs/agents/agents-md`, `/docs/accessibility` and `/docs/patterns` (read 10 Dec 2026). The site needs a Coditas sign-in, so at run time agents read the docs **inside the installed package**, never the site. The docs mark form patterns, empty and error states, and loading as "not written yet" (open items at the end of this section).

**What Sunset UI is.** The Coditas React component library, `@coditas-ai/sunset-ui`, published on a private npm registry. Its components are **sealed**: an app places them but can't restyle them. The package ships what a hands-off factory needs: its own ESLint rules (the checkers), agent docs (the coder's context) and an `AGENTS.md` template.

**Setup facts**

| Topic | Fact |
|---|---|
| Registry | `https://npm.therixai.com`. The project's committed `.npmrc` has `@coditas-ai:registry=https://npm.therixai.com/`. A personal token lives only in `~/.npmrc`, never in the project. It lasts 30 days, and an expired one gives a 401 on install. |
| CI access | No personal token. The read-only CI account's username is `NPM_THERIXAI_USERNAME` and its password the secret `NPM_THERIXAI_PASSWORD`; `scripts/npm-login.sh` logs in before `npm ci` (non-interactive: `PUT /-/user/org.couchdb.user:<name>`, token written only to the user-level npm config). In Docker the password is a build secret, so it never lands in an image layer. |
| Install | `npm install @coditas-ai/sunset-ui recharts`. Peer dependencies: `react`/`react-dom` 19.2+ and `recharts` 3.8+. recharts is needed even with no charts. |
| Versions | 0.x, so a minor release can break things and a patch never does. **The factory pins the exact version for the run** and reads `CHANGELOG.md` before any minor upgrade, which never happens during a run. |
| Entry points | One per component, e.g. `@coditas-ai/sunset-ui/button`. A Next.js App Router page uses these, because the main entry ships every component. |
| CSS | `styles.css` once at the app entry. Its rules are `!important`, so app CSS can't override them. `base.css` gives fonts and typography to plain content inside the provider; every Coditas app imports it, and `data-sunset-base="off"` is only for opting a legacy screen out. Default theme only: never import the lime, outfit or violet theme files. |
| Provider | The app is wrapped once in `<SunsetProvider theme="light\|dark\|system">` and given the router's `navigate` (React Router `useNavigate`, Next `router.push`) so links don't reload the page. Without the provider, Dialog, Select, Tooltip and DropdownMenu throw in development and the page goes blank. |
| Contrast | Meets WCAG 2.2 AA except field outlines and text on or in brand blue `#4A93FF`. `<SunsetProvider contrast="aa">` meets both. The default look is the house style for internal tools. |
| Tests | Renders in jsdom (Vitest/Jest) with no provider while overlays are closed. Tests that open a dialog, menu or select wrap in `SunsetProvider`. Vitest needs no setup. Jest needs `transformIgnorePatterns: ["/node_modules/(?!(@coditas-ai/sunset-ui\|@shadcn/react)/)"]`. |
| Agent docs | In `node_modules/@coditas-ai/sunset-ui/`: `agents/global.md` (entry point), `agents/rules.md` (the rules in full), `agents/setup.md`, `agents/components/<name>.md` (index in `agents/components/index.md`), `agents/icons.md`, `agents/motion.md`, `agents/tokens.md` + `tokens.json`, `agents/templates/auth-split.md` (AuthSplit), and `agents/sunset-full.md` + `llms-full.txt` (everything in one file), plus `CHANGELOG.md` and a shadcn registry of example pages (`registry/<item>.json`). |

**The shipped ESLint rules are the main checker.** Config, from the docs:

```js
import sunset from "@coditas-ai/sunset-ui/eslint"
// ESLint 9 + typescript-eslint parser
{ files: ["**/*.{jsx,tsx}"], languageOptions: { parser: tseslint.parser }, ...sunset.configs.recommended }
```

- The code gate (station 4) runs this config on every `.jsx`/`.tsx` file a frontend card changes. The factory keeps it in its own file (`gates/eslint-sunset.config.mjs`), so it works even if the repo's lint config, a protected path, doesn't include it yet.
- Errors: `sunset/no-seal-bypass`, `no-raw-color`, `no-arbitrary-values`, `no-token-override`, `no-foreign-ui-imports`, `require-provider`, `controlled-pair`, `trigger-child`, `overlay-stacking`.
- `sunset/icon-weight`, `no-own-gap` and `card-size` ship as warnings. The gate runs with `--max-warnings 0`, so they fail the card too.
- Violations already on the base branch are recorded at preflight as a baseline (as for dependency-cruiser, §7e). Only new ones fail a card, so the factory never has to fix legacy screens to land a feature.
- The config only covers `.jsx`/`.tsx`. CSS files get a semgrep check for UI-07 and UI-08.

**Rule card `UI-SUNSET`** (what the coder and reviewers get):

| ID | Rule | From the docs | Who checks it |
|---|---|---|---|
| UI-01 | Every screen control comes from `@coditas-ai/sunset-ui`. No other component kit or icon set, no copied `components/ui`, no Sunset source copied into the app, no component code fetched from upstream vendors. Example pages come only from the package's own registry (`npx shadcn add ./node_modules/@coditas-ai/sunset-ui/registry/<item>.json`). | Styling policy; the shipped shadcn registry | `sunset/no-foreign-ui-imports` + dependency check (screen check S-3) |
| UI-02 | Import `styles.css` and `base.css` once, at the app entry. Default theme only: no lime, outfit or violet theme files. New screens never set `data-sunset-base="off"`. | Setup; "every Coditas app uses the default theme" | Setup check (`gates/sunset-setup.ts`) + font check (S-5) |
| UI-03 | Wrap the app once in `SunsetProvider`, with `theme` and the router's `navigate`. | Overlays throw in development without it; `navigate` stops page reloads | `sunset/require-provider` + console check (S-2) + overlay check (S-1) + no-reload check (S-6) |
| UI-04 | No `className`, `style`, `asChild` or `render` on any Sunset component. | Sealed components: TypeScript rejects them, and at runtime they're dropped with a `[sunset-ui] … dropped` warning | TypeScript (typecheck gate) + `sunset/no-seal-bypass` + console check (S-2) |
| UI-05 | Layout only through layout props, the app's own wrapper element (`<div className="mt-4"><Button/></div>`), or `Page`, `PageHeader`, `Section`, `Grid`/`GridItem` (12 columns) and `Stack`. Never target Sunset's internal classes, `data-slot` or DOM structure. | Styling policy | semgrep (`data-slot` in app CSS or selectors) + UI reviewer (page built from `Page`/`PageHeader`/`Section`) |
| UI-06 | No raw colours and no arbitrary values. Status colours only through `var(--sunset-status-success\|warning\|info)` (with `-foreground`, `-subtle`, `-subtle-foreground`) and `--sunset-destructive`. | Styling policy | `sunset/no-raw-color` + `sunset/no-arbitrary-values` |
| UI-07 | Never set a `--sunset-*` or `--sn-*` variable. | Styling policy | `sunset/no-token-override` + semgrep on CSS files |
| UI-08 | No own `gap` (blocks are 12 px apart) and no card heights or widths. | Styling policy | `sunset/no-own-gap` + `sunset/card-size` (`--max-warnings 0`) + semgrep on CSS files |
| UI-09 | Dialog to confirm, for a one-step create or edit form, or for a blocking decision. Side Sheet for row detail, filters and settings, never for a create or edit form. A multi-step form gets its own page. | Decision rules | The planner writes the choice into the card; UI reviewer checks the diff and the journey screenshots. No lint rule covers it. |
| UI-10 | Never a dialog on a dialog or a drawer on a drawer. A dialog on a drawer is fine. | Decision rules | `sunset/overlay-stacking` |
| UI-11 | Picture icons are Phosphor with `weight="duotone"`. Glyphs (check, x, carets, arrows, chevrons, spinner) use the default weight. | Decision rules | `sunset/icon-weight` (`--max-warnings 0`) + `sunset/no-foreign-ui-imports` |
| UI-12 | A controlled prop comes with its handler (`checked` + `onCheckedChange`, `value` + `onValueChange`, `open` + `onOpenChange`), or use the `default…` prop. | Decision rules | `sunset/controlled-pair` |
| UI-13 | No own `<button>`, `<a>` or `<input>` inside a Trigger. | Decision rules | `sunset/trigger-child` |
| UI-14 | The app's own modal renders into `useSunsetPortalContainer(...)`. | Decision rules | semgrep (`createPortal` in a file with no `useSunsetPortalContainer`) + UI reviewer |
| UI-15 | A Next.js App Router page imports per-component entry points, never the main entry. Applies only if the codebase is Next.js. | Entry points | semgrep on `app/**` |
| UI-16 | Every field has a label, every icon-only button an `aria-label`, every image `alt` (`AvatarImage` too), every Dialog, Sheet, Drawer and AlertDialog a title. Headings go in order (`CardTitle` is an h3, so set `level`). | Accessibility: what the app must always supply | axe at both widths (S-7) |
| UI-17 | Status is shown in words, not only colour. | Accessibility | UI reviewer (vision) |
| UI-18 | The provider sets `contrast="aa"` (open question 9). | The default look misses AA on field outlines and brand-blue text | Setup check + axe `color-contrast` (S-7). axe doesn't measure field outlines, so that half rests on the setup check. |
| UI-19 | `@coditas-ai/sunset-ui` is pinned to an exact version (no `^` or `~`). The committed `.npmrc` has the scope line and no token. | Versioning; registry | Setup check + gitleaks |
| UI-20 | Unit tests that open a dialog, menu or select wrap in `SunsetProvider`. | Testing | The card's own tests fail without it + test reviewer |
| UI-21 | The sign-in page is built from AuthSplit (`agents/templates/auth-split.md`). | Templates | UI reviewer + sign-in screenshots (S-8); see "Sign-in page" below |

**The setup check** (`gates/sunset-setup.ts`, code, runs in the code gate and at preflight) reads files, not screens: `package.json` pins an exact Sunset version and has the peers; `.npmrc` has the scope line and no `_authToken`; `styles.css` and `base.css` are each imported once at the entry; no theme file is imported; no changed file sets `data-sunset-base="off"`; the provider sets `contrast="aa"`.

**How the card is generated.** Like the skill-based cards, `UI-SUNSET.md` is generated by a script (`scripts/gen-ui-sunset.ts`), never hand-edited. The script:
1. reads `agents/rules.md` from the **pinned** installed package;
2. splits it into one entry per rule and gives each a `UI-nn` ID;
3. attaches a checker from `rules/coditas/ui-sunset.checkers.yaml`, a hand-written map from rule to `sunset/*` lint rule, TypeScript, setup check, screen check, axe or reviewer;
4. routes any rule the map doesn't cover to the UI reviewer and lists it in `REGISTRY.md` as **reviewer only**, so it is visible rather than silently unchecked.

The table above is the expected result, written from the docs site. If the generated card differs, the generated card wins, because it comes from the version that will run.

**Screen check [S12].** "Reviewer + a screenshot check" is split into what a script asserts and what the vision reviewer judges. The script parts run in `harness/` with Playwright at **375 px and 1440 px** wide, on every new or changed page and on the pages its journeys open. Sunset's warnings and provider errors only appear in development, so this check runs against the **dev server**; the production build is checked by smoke tests at deploy (station 9). Problems already on the base branch are recorded at preflight, and only new ones fail.

| ID | Asserts | How (no human, no model) |
|---|---|---|
| S-1 | The page isn't blank, and stays that way after every overlay trigger the crawler finds is opened | Visible text in `<body>` and a screenshot that isn't one flat colour, before and after each click. This catches a missing provider, which blanks the page when an overlay opens. |
| S-2 | No `[sunset-ui]` message and no uncaught error in the console | `harness/sunset-console.ts` listens to `console` and `pageerror` for the whole journey and fails on any message containing `[sunset-ui]` (dropped-prop warnings and the rest) and on any page error |
| S-3 | No foreign component kit | Every dependency the run adds to `package.json` must be listed in a card, and none may be another UI kit or icon set; the DOM has no class names of the common kits (e.g. `Mui`, `ant-`, `chakra-`). Sunset itself uses `@shadcn/react` (the Jest setting has to transform it), so the check looks at the app's own dependencies, not Sunset's. |
| S-4 | Nothing breaks at 375 px | No horizontal scroll (`scrollWidth ≤ innerWidth`); every open overlay fits inside the viewport, and its title and buttons are visible. **Open item:** whether a Dialog or Sheet becomes a bottom Drawer on a phone isn't in the docs read. If `agents/components/` says so for the pinned version, S-4 also asserts it. |
| S-5 | `base.css` is in effect | The computed `font-family` of body text matches the font token in the package's `tokens.json` |
| S-6 | Links don't reload the page | Set a marker on `window`, click each internal link, and check the marker survives (the router's `navigate` was passed). The sign-in button is excluded: it leaves for Potato on purpose. |
| S-7 | Accessibility | `@axe-core/playwright` with the WCAG 2.2 AA tags plus `heading-order`, zero violations at both widths. If the app uses `theme="system"` or `"dark"`, run again with `colorScheme: "dark"`. |
| S-8 | The sign-in page renders | Screenshots of the sign-in page at both widths, taken during login test 1 (§7c) |

**UI reviewer (vision model)** gets the screenshots, the mock, the S-1 to S-8 JSON and the `UI-SUNSET` card, and answers only what a model can see:
- Is each page built from `Page`, `PageHeader` and `Section`, and does it match the mock?
- Does each overlay fit the decision rules (UI-09): no create or edit form in a Sheet, a multi-step form on its own page?
- Is status shown in words, not only colour (UI-17)?
- Does the sign-in page follow AuthSplit (UI-21)?
- Is anything clipped, overlapping or unreadable at 375 px?

Each finding cites a screenshot and a page, or it's dropped (station 5).

**Sign-in page: Potato + Sunset together.** The "Login with Coditas" page is built from Sunset's **AuthSplit** template (UI-21). Its button navigates to the backend route that creates the `code_verifier` and `state` and redirects to Potato's `/auth`, which is the PKCE flow in §7c (AUTH-01 to AUTH-03). The coder of the sign-in card gets both the `AUTH-POTATO` card and `agents/templates/auth-split.md`. The login tests prove the flow; the screen check (S-8) and the UI reviewer prove the page.

**If the codebase doesn't use Sunset yet** (open question 8), the planner's first frontend card is a **setup card** built from `agents/setup.md`: install the pinned version and `recharts`, commit `.npmrc`, import the two CSS files, wrap the app in the provider, and add the Jest setting if the repo uses Jest. Its allowed files include `package.json`, the lockfile, `.npmrc`, the app entry and the test config. Other cards may change `package.json` only to add a dependency their card lists (S-3), and never the Sunset version (setup check). Screens that existed before stay as they are, because the lint and screen checks only fail on new problems.

**Open items** (not in the docs read on 10 Dec):
- **Form patterns, empty and error states, and loading** are "not written yet". Until they are, the UI reviewer checks that every data view has the loading, empty and error states listed in `SPEC.md`, built from Sunset components. On Codisoc, the MSW test in §7e checks them as well. If a Sunset release before Saturday adds these pages, regenerate the card from the new pinned version.
- **The format of `agents/rules.md`** is unknown until the first install on Thursday. The generator's splitting step is written then.
- **Phone-width overlays** (S-4): see above.
- **Sunset's `AGENTS.md` template** is on the docs site (`/docs/agents/agents-md`). A human copies it into `templates/AGENTS.sunset.md` on Thursday, because the factory can't sign in to the site.

### 7e. Codisoc packs (only if the codebase is Codisoc)

Our `backend-standards` and `frontend-standards` stay the source of truth. Below is what research suggests **adding**, each with its checker, in priority order for Saturday:

| Add | Check |
|---|---|
| Object-level authorization on every `:id` route (OWASP API #1, which our permission chain doesn't cover) | Routes test "user B can't read user A's object"; security reviewer |
| Zod request schemas `.strict()`; responses use an attribute allowlist | Semgrep rule; test asserts no `password`/`token` keys in the response |
| Pagination max limit, body size limit, rate limit on auth | Supertest: 413, 400 on `limit=10000`, 429 |
| `helmet()`, no `x-powered-by`, no stack traces in errors | One Supertest header test |
| Raw SQL only with `replacements`/`bind` | `semgrep p/expressjs` |
| No floating promises | `@typescript-eslint/no-floating-promises`, `no-misused-promises` |
| Module boundary enforced (no cross-module repo/schema imports) | `dependency-cruiser` with a legacy baseline |
| Backend↔frontend permission keys match 1:1 | A test that compares both files |
| Features don't import features (frontend) | `import/no-restricted-paths` |
| Every query has `providesTags`, every mutation `invalidatesTags` | Reviewer rule + semgrep |
| Loading, error and empty states on every data view | MSW test per page |
| Zero axe violations, WCAG 2.2 AA; phone and desktop screenshots | `@axe-core/playwright` + UI reviewer |
| Agent can't silence its tools | `eslint-comments/no-unlimited-disable`, `no-focused-tests`, `no-disabled-tests`, test count must not drop |
| Secrets never committed | `gitleaks` in the gate |
| Test assertions must exist | `@vitest/eslint-plugin expect-expect` |

Also fix three gaps in the current skills:
1. Add `prettier --check` to the frontend done gate.
2. Decide the frontend PLAN step and remove its "Assumption" note.
3. Add a schema↔migration drift test plus a `migrate → undo:all → migrate` round-trip for backend.

---

## 8. Tech stack

- **Orchestrator:** Node 22 + TypeScript (our stack). `engines` is `>=22.12`, so Node 24 works too; `.nvmrc` says 22. TypeScript is pinned to 6.0.x because typescript-eslint doesn't support TypeScript 7 yet. A plain state machine plus a `p-queue` per pool. No agent framework is needed.
- **Coding agent:** **OpenCode** in headless mode (`opencode run --model … --agent …`). It is model-agnostic, Zen free models only work through it, and the organizer suggested it. The orchestrator gives each card its own git worktree.
- **Thinking and review calls:** direct OpenAI-compatible HTTP calls (no tools needed), with Zod-validated JSON output plus one repair retry on the fast model.
- **Checks:** existing `npm run typecheck/lint/test:be`, Vitest, Supertest, Playwright + axe, gitleaks, semgrep, dependency-cruiser, autocannon, Lighthouse CI, and the ESLint plugin shipped in `@coditas-ai/sunset-ui/eslint` (ESLint 9 + the typescript-eslint parser).
- **Sunset UI:** `@coditas-ai/sunset-ui` pinned to an exact version, from the private registry `https://npm.therixai.com`. Access is the read-only CI account: `NPM_THERIXAI_USERNAME` and `NPM_THERIXAI_PASSWORD` in the factory's `.env` (git-ignored) and `scripts/npm-login.sh` before every `npm ci`. The factory uses the codebase's `scripts/npm-login.sh` if it has one, otherwise its own copy. No personal token is used.
- **Deploy:** the codebase's own production build. The preview is a second local instance (or the organizer's target, open question 4). Rollback restores the last good git tag and rebuilds. If the build uses Docker, `NPM_THERIXAI_PASSWORD` is passed as a build secret so it never lands in an image layer.
- **Storage:** files under `.factory/`, plus SQLite for events. The factory also keeps an index of its runs (`var/runs.json`, run id → target path), so `factory status`, `answer` and `resume` find a run without being given the target; a `--target <path>` option overrides the index.
- **Dashboard:** Vite + React served on `localhost:4317`.

```
software-factory/
  src/
    orchestrator/   stations.ts, state-machine.ts, ladder.ts
    router/         models.yaml loader, budgets, capability map
    context/        packer.ts, repo-map.ts (ts-morph), truncate.ts (also masks secrets),
                    sunset-docs.ts (picks agents/components/<name>.md + matching UI-SUNSET rules per card)
    agents/         prompts/*.md per role, envelopes (zod)
    gates/          scope.ts, run-checks.ts, sealed-tests.ts, protected-paths.ts, tests-required.ts,
                    eslint-sunset.config.mjs (sunset.configs.recommended, --max-warnings 0),
                    sunset-setup.ts (pinned version, .npmrc, CSS imports, provider, contrast)
    harness/        screenshots.ts (375 + 1440), crawler.ts, keyboard.ts, axe.ts, perf.ts,
                    sunset-console.ts ([sunset-ui] warnings + page errors), sunset-screens.ts (S-1 to S-8),
                    potato-stub/ (OIDC stub + test RSA key), login.spec.ts (7 login tests)
    release/        deploy.ts, smoke.ts, rollback.ts, watch.ts
    status/         reporter.ts (own process), events.ts (sqlite)
    cli.ts          factory run | status | answer | resume
  scripts/          npm-login.sh (read-only CI account), gen-ui-sunset.ts (UI-SUNSET.md from agents/rules.md)
  dashboard/        vite react app
  rules/            REGISTRY.md, coditas/*.md, backend/*.md, frontend/*.md  (generated from skill files),
                    coditas/ui-sunset.checkers.yaml (rule → checker map, hand-written)
  templates/        AGENTS.md (factory rules merged with Sunset's template), AGENTS.sunset.md (copy of
                    Sunset's official template), status.md
  models.yaml
```

---

## 9. Build order before Saturday

Ordered by judging weight [S18]. "Feature works" counts most, so the gates, sealed tests and test harness come before polish. The last column is the criterion each step serves.

| When | Build | Done when | Serves |
|---|---|---|---|
| Thu (today) | (Services marked optional in §0 may arrive only on the day; build and test without them.) Register (the deadline is 10 Dec [S17]). Send the organizer open questions 1–6, 8 and 9. Register a non-production Potato app and put its credentials in `.env`. | Registered; answers, or our defaults, recorded in §0; a `client_credentials` call to Potato returns a token | — |
| Thu (today) | **Sunset registry access** (§7d): get the read-only CI account's `NPM_THERIXAI_PASSWORD` into `.env`; write or reuse `scripts/npm-login.sh`; install and pin the exact Sunset version; copy Sunset's `AGENTS.md` template from the docs site into `templates/AGENTS.sunset.md`; read the installed `agents/rules.md` to fix the generator's format | On a clean machine with no `~/.npmrc` token, `scripts/npm-login.sh && npm ci` installs the pinned `@coditas-ai/sunset-ui`, and `node_modules/@coditas-ai/sunset-ui/agents/rules.md` exists; a wrong password makes preflight stop with a clear "registry 401" | 1, 2 |
| Thu night | Router + `models.yaml` + preflight probe; OpenCode headless call with a chosen model | A tool-call probe passes on 3+ providers; one 429 falls through to the next model; an Anthropic endpoint is rejected | 3, 7 |
| Thu night | Card build loop: worktree, coder, code gates (incl. tests-required and gitleaks), failure note, reset, ladder | A hand-written card goes green, and a deliberately broken card climbs the ladder and never commits | 1, 3, 5 |
| Fri AM | Test harness: phone + desktop screenshots, click-crawler, keyboard journey, axe, autocannon, Lighthouse; Potato stub + the 7 login tests (§7c) | Runs against an existing page and route and writes one JSON report; a sample app with PKCE login passes all 7 login tests against the stub, and one without `state` checks fails test 2 | 1, 2, 5 |
| Fri AM | **Sunset checks** (§7d): `gates/eslint-sunset.config.mjs` and `sunset-setup.ts` in the code gate; `harness/sunset-console.ts` and `sunset-screens.ts` (S-1 to S-8) in the harness, with preflight baselines | A component with `className` fails lint and typecheck; a page without the provider fails the console check and S-1 when an overlay opens; a `[sunset-ui]` warning fails S-2; an MUI import fails lint; a `^` version range fails the setup check; a clean sample page passes at 375 and 1440 px | 1, 2, 5 |
| Fri AM | Spec + planner + plan checker; sealed test author + vault + integration run | A sample problem gives cards covering every criterion; sealed tests run red before the build and green after | 1, 4, 5 |
| Fri PM | Repo map + packer + nearest pattern + `AGENTS.md` + rule registry (Coditas-wide pack, then Codisoc packs) | A backend card prompt is under 10K tokens with the right rules; every rule in the registry has a checker | 2, 6 |
| Fri PM | **Sunset rule card and context** (§3, §7d): `scripts/gen-ui-sunset.ts` + `ui-sunset.checkers.yaml`; `context/sunset-docs.ts`; merge Sunset's template into `AGENTS.md` | `UI-SUNSET.md` is generated from the pinned package, and every rule has a checker or is listed as "reviewer only" in `REGISTRY.md`; a frontend card that uses Dialog gets the Dialog file from `agents/components/` and its rules, and never `sunset-full.md`; the generated `AGENTS.md` says to read the installed package, never the site | 2, 6 |
| Fri PM | Reviewers (standards, security, tests, UI) | Reviewers return file:line findings that become fix cards | 2, 4, 5 |
| Fri night | Deploy + smoke + rollback + watch; status reporter + dashboard + run report | A deliberately broken deploy rolls itself back; a status block in the exact shape appears every 3 min; killing the orchestrator shows up as "no progress" | 2, 8 |
| Sat AM | Dress rehearsal on a fresh feature end to end; swap in the organizer's model list | A full run with zero human touches, inside the expected run window | all |

**If code can't be written before Saturday** (open question 1): prepare on paper only (prompts, rule cards, the registry, the status template, `models.yaml`), then build in this order in the morning:
1. Router + OpenCode card loop + code gates.
2. One spec writer, planner, sealed test author.
3. Status reporter writing `status.md` (the CLI is the control screen).
4. Harness: screenshots + axe + click-crawler, plus the Sunset ESLint config and the `[sunset-ui]` console check (§7d). Registry access must still be done on Thursday, because it needs a human.
5. Deploy = production build + smoke + git-tag rollback.

**Cut list if time runs short.** Never cut what serves criteria 1–3: sealed tests, regression, code gates, the ladder, the rule checkers. Drop in this order: spec council (use one writer), UI vision reviewer (keep axe + screenshots + crawler), dashboard (keep `status.md`), parallel cards, Lighthouse (keep autocannon), watch window (keep smoke + rollback).

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Free models vanish or rate-limit mid-run | 3-deep pools across providers; preflight; `resume` command |
| The problem lands in a codebase other than Codisoc | Repo map and baseline are generic; the Coditas-wide pack applies anywhere; codebase packs are swappable (`rules/<pack>`) |
| Code can't be written before Saturday | The morning-only order in §9; everything else is prepared on paper |
| Sunset UI rules differ between the docs we read and the version that runs | `UI-SUNSET` is generated from `agents/rules.md` in the pinned package, not from the site (§7d); a rule with no mapped checker shows as "reviewer only" in the registry |
| The Sunset registry token expires and `npm ci` gets a 401 (personal tokens last 30 days) | No personal token: the read-only CI account via `NPM_THERIXAI_PASSWORD` + `scripts/npm-login.sh`; preflight fails fast on a 401 (station 0); `npm ci` is proven on Thursday and again in the Sat AM rehearsal |
| A Sunset minor release breaks the build (0.x: minors can break, patches never do) | Pin the exact version in `package.json` and the lockfile for the run; the setup check fails any card that changes the pinned version; read `CHANGELOG.md` before any upgrade, never during a run |
| Potato credentials or the Sunset account are not handed out | The services switch (§0): `auto` turns the service off, the run report says so, and criteria 1, 3 and 4 are unaffected. Everything is built and tested without them first (stub, fake registry) |
| The Sunset registry can't be reached on the day | Warm the npm cache in the Sat AM rehearsal and install with `npm ci --prefer-offline`; otherwise it's a missing service (§5, case c) |
| `NPM_THERIXAI_PASSWORD` leaks into the repo, an image or logs | Kept only in `.env` (git-ignored); the committed `.npmrc` holds no token (setup check, UI-19); Docker gets it as a build secret; gitleaks gate; the log truncator masks it and any npm `_authToken` |
| Sunset's rules clash with the codebase's own UI (e.g. Codisoc's shadcn components) | Coditas-wide pack first on new screens; lint and screen checks run against a preflight baseline, so old screens don't fail; open question 8 |
| Login can't be tested hands off (Google SSO needs a person) | Potato stub + login test suite (§7c); real Potato checked once in preflight with `client_credentials` |
| The Potato client secret leaks into the repo or logs | Kept only in `.env` (git-ignored); gitleaks gate; the log truncator masks `client_secret`, `refresh_token` and bearer tokens |
| The clock runs out mid-feature | Branch always green (idea 8); the run clock freezes at 90% |
| The status format changes on the day | One template file |
| Coder writes code to pass its own tests | Sealed tests on another model family; protected paths; test-count check |
| A weak model loops | Stuck detectors; family switch at attempt 3; park and continue |
| Rules drift between the skills and rule cards | Generate the rule cards from the skills with a script; never hand-edit them |
| Claude used at runtime by accident | The router allowlist rejects any Anthropic endpoint; preflight asserts it |
