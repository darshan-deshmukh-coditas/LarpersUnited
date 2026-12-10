# M10 Context packer and repo map: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M10.01 Fixtures
- [ ] Status
- **Files:** `test/fixtures/codisoc-mini/**`, `test/fixtures/sunset-pkg/**`
- **Steps:**
  1. Build `codisoc-mini`: `apps/backend` with 2 modules (route, service, repo, schema each), and `apps/frontend` with one feature page and one table.
  2. Build `sunset-pkg`: `agents/global.md`, `rules.md`, `setup.md`, `components/index.md`, `components/dialog.md`, `components/button.md`, `templates/auth-split.md`, `sunset-full.md`, `llms-full.txt`, `registry/dashboard-page.json`.
  3. Once M00.09 shows the real file names, rename the fixture files to match.
- **Done when:** the fixtures exist and typecheck.

### M10.02 Repo map: symbol index
- [ ] Status
- **Files:** `src/context/repo-map.ts`, `src/context/repo-map.test.ts`
- **Tests:** M10.T01, M10.T02, M10.T03
- **Steps:**
  1. Run a ts-morph project per `tsconfig` found.
  2. Collect exports, routes (`router|app.<method>(path, …)`), Sequelize `Model.init`/`define`, React components and pages, import edges, and module folders.
  3. Write `symbolSource` and `neighbours`.
  4. Cache in `var/map/<repoHash>/symbols.json`.
- **Done when:** M10.T01–T03 pass.

### M10.03 Module summaries and `map.md`
- [ ] Status
- **Files:** `src/context/module-summaries.ts`, `src/context/module-summaries.test.ts`
- **Tests:** M10.T04
- **Steps:**
  1. Make one think-L call per module through `router.call`, with the module's symbol list and file names as input and one paragraph as output.
  2. Skip the calls when the budget is under 20%.
  3. Render `map.md` for planners.
- **Done when:** M10.T04 passes with `fake-llm`.

### M10.04 Packer core: parts, order, prefix, budgets
- [ ] Status
- **Files:** `src/context/packer.ts`, `src/context/tokens.ts`, `src/agents/prompts/*.md` (role prompts with S-tier trimmed variants), `src/context/packer.test.ts`
- **Tests:** M10.T05, M10.T06, M10.T08, M10.T10, M10.T11
- **Steps:**
  1. Count tokens with `gpt-tokenizer` plus a 10% margin.
  2. Build the parts in §3 order, with per-part budgets.
  3. Make the prefix deterministic (no timestamps or IDs).
  4. Get rules from `rulesFor`, capped at 10.
  5. Cut the failure note to 5 lines and mask it.
  6. Drop parts in order, then return `fits: false`.
- **Done when:** M10.T05, T06, T08, T10 and T11 pass.

### M10.05 Packer code by tier and nearest pattern
- [ ] Status
- **Files:** `src/context/packer.ts`
- **Tests:** M10.T07, M10.T09
- **Steps:**
  1. Tier S: `symbolSource` per `targetSymbols`, or the whole file for files under 200 lines.
  2. Tier M: whole files plus `neighbours(file, 1)`.
  3. Reject tier L for coder roles.
  4. Inline the nearest pattern, falling back to the same-kind file with the closest path.
- **Done when:** M10.T07 and M10.T09 pass.

### M10.06 Sunset docs per card
- [ ] Status
- **Files:** `src/context/sunset-docs.ts`, `src/context/sunset-docs.test.ts`
- **Tests:** M10.T13, M10.T14, M10.T15
- **Steps:**
  1. Resolve component names through `agents/components/index.md`.
  2. Match UI-SUNSET rules by component name and layer.
  3. Return `setup.md` only for the setup card, and `auth-split.md` + `AUTH-POTATO` only for the sign-in card.
  4. Fall back to the registry example page when the repo has no page of that kind.
  5. Hard-deny `sunset-full.md` and `llms-full.txt`.
  6. Plug the result into the packer's `sunset` part.
- **Done when:** M10.T13–T15 pass. This is the §9 done-when for the Dialog card.

### M10.07 Generated `AGENTS.md`
- [ ] Status
- **Files:** `templates/AGENTS.md`, `src/context/agents-md.ts`, `src/context/agents-md.test.ts`
- **Tests:** M10.T16, M10.T17
- **Steps:**
  1. Write the template: Coditas-wide rules (tests required, no secrets, Potato, Sunset), the commands from `baseline.json` and the protected paths.
  2. Merge in `templates/AGENTS.sunset.md`.
  3. Keep any existing content on top, inside an idempotent `<!-- factory:start -->` / `<!-- factory:end -->` block.
  4. Ask M03 to add `AGENTS.md` to the protected paths (note it here once done).
- **Done when:** M10.T16 and M10.T17 pass. This is the §9 done-when for `AGENTS.md`.

### M10.08 Session budget and edit hygiene
- [ ] Status
- **Files:** `src/context/packer.ts` (`sessionBudget`), `src/context/edit-hygiene.ts`, `src/context/edit-hygiene.test.ts`
- **Tests:** M10.T18, M10.T19
- **Steps:**
  1. Write `sessionBudget` = 0.6 × window.
  2. Write `normalizeForMatch`, `preferWholeFile(file, tier)` and `toolArgError(raw)`.
  3. Export them for M03's coder wrapper.
- **Done when:** M10.T18 and M10.T19 pass.

### M10.09 Plug into the build loop and prove the budget
- [ ] Status
- **Files:** `src/context/index.ts`, `test/m10/backend-card-budget.test.ts`
- **Tests:** M10.T12, M10.T20
- **Steps:**
  1. Register `pack` as M03's `hooks.pack(card, model)`.
  2. Write each prompt snapshot to `<run>/logs/prompts/`.
  3. Run the backend card budget test on `codisoc-mini`.
- **Done when:** M10.T12 and M10.T20 pass. This is the §9 done-when "a backend card prompt is under 10K tokens with the right rules".

### Fallback notes (services off)

- **M10.06** (Sunset docs per card) returns nothing when `sunset` is `off`, and the `AUTH-POTATO` part of the sign-in card is dropped when `potato` is `off`. **M10.07** (generated `AGENTS.md`) leaves out the Sunset and Potato lines and does not merge `templates/AGENTS.sunset.md` when they are off.
