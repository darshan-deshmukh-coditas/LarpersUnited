# M07 Manager agents: PLAN

## Goal

Build the "Manager" job [S10]:
- turn one problem statement into a `SPEC.md` with verbatim acceptance criteria;
- turn the spec into a DAG of small, self-contained task cards that keeps the branch green and shippable after each one;
- turn failures into fix cards.

No human answers the skills' intake questions [S19]. The spec station decides them itself and records them as assumptions.

## Spec references

- §2 station 1 (Spec), station 3 (Plan), the roster rows for spec writer ×2, spec judge, planner, plan checker and fixer
- §1 idea 3 (small self-contained cards), idea 8 (thin end-to-end slice per criterion first)
- §3 "Nearest pattern", "Sunset docs for frontend cards" (the planner names the components), context tiers
- §5 ladder rung 4 (the fixer re-plans), human case (a)
- §7b "Hands-off adaptation of the skills"
- §7d UI-09 (the overlay choice is written into the card), "If the codebase doesn't use Sunset yet" (setup card)
- §0 rows "Built the right thing" [S8] and "Every handoff written down" [S10]
- §9 Fri AM row "Spec + planner + plan checker"

## Depends on

- **M01:** `Card`, `Envelope`, `Question` and `RunState` schemas, the run store, `Station`.
- **M02:** `router.call` with the `think-L` and `think-M` pools and the `fast` repair; `test/support/fake-llm.ts`.
- **Stubbed until later:**
  - the M10 repo map: the planner reads a plain file listing (`git ls-files` + the first 20 lines of each module's index file). M10 has landed, but the planner is not yet switched to its map (it is built in preflight and used by the packer);
  - M09 rule IDs: until they exist, `ruleIds` is an empty list. (M09 has landed.)

## Scope

**In**
- **`specStation`** (station `specify`):
  - Two spec writers draft independently, on different models in `think-L` if the budget allows.
  - The judge merges them into `<run>/SPEC.md`, checks that every sentence of the problem maps to a criterion, and lists the assumptions and the disagreements.
  - **cut-1:** one writer and no judge. The writer runs the coverage check itself.
- **SPEC.md format:**
  - change type (feature / enhancement / bugfix), module and part name, decided by the station and recorded as assumptions (§7b);
  - user stories;
  - acceptance criteria with IDs `AC-1…`, the problem's words copied **verbatim**;
  - API contract (routes, request and response shapes, status codes, including login routes if any). A `needsLogin: true | false` line and the login route paths (default `/auth/login`, `/auth/callback`) sit at the top of this section, so M08 and M05 can read them without a model;
  - UI states (loading, empty, error, success) per data view;
  - assumptions;
  - open questions.
- **Human question, case (a).** When the drafts disagree on behaviour and the repo gives no default, write a `Question` to `state.json`, emit `question.asked` and carry on with everything that doesn't depend on the answer. Otherwise pick a default and record it as an assumption.
- **`planStation`** (station `plan`) writes `<run>/cards/*.json`. Each card follows the `Card` schema and has:
  - `kind: "build"`;
  - the criteria it serves;
  - `layers` (route, service, repo, schema, migration, page, form, table, rtk-endpoint);
  - `allowedFiles`, `targetSymbols` and `nearestPattern` (the closest existing file of the same kind);
  - `sunsetComponents` for frontend cards, picked from `agents/components/index.md`;
  - `testCommand`, `dependsOn`, `priority` and `contextTier`.
- **Card ordering (idea 8).** Every criterion first gets a thin end-to-end slice (backend route → frontend call → minimal page) at high priority. Depth cards come after.
- **The overlay choice (UI-09)** is written into a frontend card's `title` and payload, e.g. "create form in Dialog", or "multi-step form on its own page".
- **A setup card** (`kind: "setup"`) from `agents/setup.md` comes first when preflight recorded `notInstalled` for Sunset. Every frontend card depends on it.
- **A sign-in card**, when the spec needs login, gets the `AUTH-*` rule IDs and the AuthSplit template reference (UI-21).
- **`planChecker`** is code first, then one `think-M` call:
  - every `AC-n` is covered by some card;
  - every card fits the coder's context budget (an estimated token size under the `code-S` limit);
  - cards that can run in parallel (no `dependsOn` path between them) have disjoint `allowedFiles`;
  - the DAG has no cycles and a setup card exists when needed.

  Failures go back to the planner once with the list. A second failure blocks the station.
- **`fixer`** (`think-M`):
  - `fromFailures(failures)` turns truncated failure output (test names, messages, file:line, never test source) into `kind: "fix"` cards;
  - `replan(card, notes)` splits a card into smaller ones or raises its `contextTier`.

  `replan` plugs into M03's `hooks.replan` (ladder rung 4).

**Out**
- Sealed test writing (M08).
- Rule card content (M09).
- Packing prompts with code (M10). The planner only *names* files and symbols.

## Design

```ts
// src/agents/spec.ts
specStation: Station                      // name "specify"
draftSpec(problem, repoSummary, model) → SpecDraft
judgeSpec(problem, drafts) → { spec: SpecDoc, disagreements: Disagreement[] }
renderSpecMd(spec) → string               // SPEC.md; parseSpecMd(text) → SpecDoc for later stations
// src/agents/plan.ts
planStation: Station                      // name "plan"
planCards(spec, repoView, sunsetIndex?) → Card[]
// src/agents/plan-checker.ts
planChecker(cards, spec, { budgetTokens }) → { ok, problems: PlanProblem[] }
// src/agents/fixer.ts
fixer.fromFailures(failures: Failure[], spec) → Card[]
fixer.replan(card, notes: string[]) → Card[]
// src/agents/prompts/*.md                spec-writer.md, spec-judge.md, planner.md, plan-checker.md, fixer.md
```

- `SpecDoc` and `PlanProblem` are local to M07. `SpecDoc` is exported for M08 and M11, which read `SPEC.md` through `parseSpecMd`.
- Every model call goes through `router.call({ pool, station, messages, schema })`, and each output is saved as an `Envelope` with `agent`, `model` and `why`.
- A coverage map `AC-n → sentences` and `AC-n → cards` is written to `<run>/plan/coverage.json` for the status report and the acceptance reviewer.

## Done when

- **From §9 (Fri AM):** a sample problem gives cards that cover every criterion. (The sealed-test half of that row is M08's.)
- Every sentence of the sample problem maps to an `AC-n` in `SPEC.md`, and the criteria text is verbatim.
- Change type, module and part name appear under assumptions. No intake question is ever asked.
- A behaviour disagreement with no repo default creates exactly one `Question`, and the station still finishes.
- Cards are ordered thin slice first; parallel cards have disjoint files; each card fits the `code-S` budget.
- `fixer.replan` returns smaller cards for an oversized card and is wired into `hooks.replan`.

## Risks

- **Weak models paraphrase.** The "verbatim" criteria are checked by code: each `AC-n` text must be a substring of the problem, after whitespace normalisation.
- **Free-tier budget.** `think-L` daily limits are small (§4). The two writers plus the judge cost 3 calls. cut-1 brings it to 1.
- **Planning blind.** Without the M10 repo map, the planner has less to go on. The file-listing stub is enough for the sample app, and quality improves once M10 lands.

## Fallback when a service is off

The planner gets the services from `resolveServices`. With `potato: off` it plans no Potato login card. With `sunset: off` it plans no Sunset setup card and names no Sunset components; frontend cards use the codebase's own kit. The spec writers and the judge do not mention Potato or Sunset in `SPEC.md` unless the problem does.
