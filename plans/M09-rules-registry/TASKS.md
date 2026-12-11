# M09 Rules registry: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M09.01 Rule card type and loader
- [x] Status
- **Files:** `src/rules/types.ts`, `src/rules/load.ts`, `src/rules/load.test.ts`
- **Tests:** M09.T01, M09.T12, M09.T13
- **Steps:**
  1. Write `RuleCard` and `Layer`.
  2. Parse the front-matter and body.
  3. Write `rulesFor(layers, packs)`. It always includes `any` and skips `superseded-by` rules.
- **Done when:** M09.T01, M09.T12 and M09.T13 pass.

### M09.02 Vendor the skill sources
- [x] Status
- **Files:** `rules/sources/backend-standards.SKILL.md`, `rules/sources/frontend-standards.SKILL.md`, `scripts/sync-skill-sources.ts`
- **Steps:**
  1. Copy `.claude/skills/backend-standards/SKILL.md` and `.claude/skills/frontend-standards/SKILL.md` (both in this repo since M00) into `rules/sources/`, with their sha256 in a header.
  2. Record the decision (vendor vs. read live) under Open items in PLAN.md.
- **Done when:** both copies exist, and the sync script refreshes them.

### M09.03 Generate backend and frontend rule cards
- [x] Status
- **Files:** `scripts/gen-rule-cards.ts`, `scripts/gen-rule-cards.test.ts`, `rules/{backend,frontend}/ids.lock.json`, `rules/{backend,frontend}/*.md`
- **Tests:** M09.T02, M09.T03, M09.T04
- **Steps:**
  1. Split by `## Step N:` heading, skipping intake, read-context and plan/tasks steps.
  2. Make one card per bullet.
  3. Map the heading to an ID stem and a layer (`API` → `rtk-endpoint`, `Forms` → `form`, …).
  4. Keep IDs stable through `ids.lock.json`.
  5. Write one file per step.
- **Done when:** M09.T02–T04 pass, and a human has skimmed the first generated set once (note any manual split decisions here).
- **Split notes:** the generator splits on sentence boundaries only where a bullet holds two imperatives. Frontend styling and form bullets that clash with Sunset carry `superseded-by: UI-xx` (see `rules/frontend/style.md`, `form.md`) and are not sent to coders. `BE-DB-05` (schema-migration drift test) stays reviewer-only because it needs a database. Checker assignments live in `rules/{backend,frontend}/checkers.yaml`. The first-set skim is by the owner, still to be confirmed.

### M09.04 Coditas-wide pack (hand-written from the spec)
- [x] Status
- **Files:** `rules/coditas/AUTH-POTATO.md`, `PERF.md`, `A11Y.md`, `JOURNEYS.md`, `BRIEFING.md` (tests required, no secrets), `rules/coditas/checkers.yaml`, `src/rules/coditas.test.ts`
- **Tests:** M09.T09
- **Steps:**
  1. Copy AUTH-01 to AUTH-09 from §7c.
  2. Write PERF (p95 < 300 ms at 20 rps; LCP < 2.5 s on mobile), A11Y (axe zero violations + keyboard journey) and JOURNEYS (click-crawler) from §7b.
  3. Map each rule to its checker name from M03, M04 and M05.
- **Done when:** M09.T09 passes.

### M09.05 Registry generator and the "every rule has a checker" gate
- [x] Status
- **Files:** `scripts/gen-registry.ts`, `scripts/gen-registry.test.ts`, `src/rules/registry.ts`, `src/rules/registry.test.ts`, `src/rules/known-checkers.ts`, `rules/REGISTRY.md`
- **Tests:** M09.T05, M09.T06, M09.T07, M09.T08
- **Steps:**
  1. Write `known-checkers.ts`, which collects checker names exported by `src/gates/`, `src/harness/` and the Sunset ESLint rule list.
  2. Generate `REGISTRY.md` with a "reviewer only" column.
  3. Write `checkRegistry`: missing, unknown and drift, where drift means regenerating into a temp dir and diffing.
  4. Add M09.T08 to `npm run check`.
- **Done when:** M09.T05–T08 pass. This is the §9 done-when "every rule in the registry has a checker".

### M09.06 `UI-SUNSET` generator
- [x] Status
- **Files:** `scripts/gen-ui-sunset.ts`, `scripts/gen-ui-sunset.test.ts`, `rules/coditas/ui-sunset.checkers.yaml`, `rules/coditas/UI-SUNSET.md`, `test/fixtures/skills/sunset-rules.md`
- **Tests:** M09.T10, M09.T11
- **Steps:**
  1. Read `node_modules/@coditas-ai/sunset-ui/agents/rules.md` at the version in `templates/sunset-version.txt`.
  2. Split it per rule. The splitter is written to the format found at M00.09.
  3. Assign `UI-nn` IDs through `ids.lock.json`.
  4. Attach checkers from the YAML, which is hand-written from the §7d table.
  5. Mark unmapped rules "reviewer only".
  6. Until M00.09 is done, hand-seed `UI-SUNSET.md` from the §7d table with `source: docs-site`.
- **Done when:** M09.T10 and M09.T11 pass, and the generated `UI-SUNSET.md` replaces the seed. This is the §9 done-when for UI-SUNSET.

### M09.07 Codisoc pack: Semgrep, dependency-cruiser and ESLint additions
- [x] Status
- **Files:** `rules/codisoc/checkers/semgrep/*.yml`, `rules/codisoc/checkers/depcruise.cjs`, `rules/codisoc/checkers/eslint.codisoc.mjs`, `rules/codisoc/checkers.yaml`, the tests under `rules/codisoc/checkers/`
- **Tests:** M09.T14, M09.T15, M09.T16, M09.T19
- **Steps:**
  1. Add Semgrep `p/expressjs` plus local rules (raw SQL, `.strict()`, RTK tags).
  2. Configure dependency-cruiser with a baseline written at preflight.
  3. Add the ESLint additions from §7e.
  4. Load the pack only on Codisoc targets.
- **Done when:** M09.T14–T16 and M09.T19 pass.

### M09.08 Codisoc pack: API probes and the permission-key test
- [x] Status
- **Files:** `rules/codisoc/checkers/tests/permission-keys.test.ts`, `bola.ts`, `headers.ts` (helmet, no `x-powered-by`, no stack traces), `limits.ts` (413, 400 on `limit=10000`, 429 on auth)
- **Tests:** M09.T17, M09.T18
- **Steps:**
  1. Write the probe templates. The integration station (M08) runs them against new `:id` routes found in the repo map.
- **Done when:** M09.T17 and M09.T18 pass.

### M09.09 (cut-7) Codisoc pack: MSW states test
- [x] Status
- **Files:** `rules/codisoc/checkers/tests/msw-states.ts`
- **Steps:**
  1. Write a template that renders a new page with MSW handlers for loading, empty and error.
  2. Assert that each state renders a Sunset component and visible text.
- **Done when:** the template passes on a fixture page with all three states and fails on one missing the empty state.
- **Built with:** Playwright route mocks instead of MSW (user's choice); fixtures in `test/fixtures/states-site`.
- **Note:** this is cut-7, dropped after everything else on the cut list if time is short. The UI reviewer still checks these states (§7d open items).

### M09.10 (optional) Fix the three skill gaps
- [x] Status
- **Files:** `rules/sources/*.SKILL.md` (and the upstream skill files, with the skill owner's OK)
- **Steps:**
  1. Add `prettier --check` to the frontend done gate.
  2. Decide the frontend PLAN step and remove its "Assumption" note.
  3. Add a schema↔migration drift test and a `migrate → undo:all → migrate` round-trip to backend-standards.
  4. Regenerate the rule cards.
- **Done when:** the three changes are in the skills, regeneration passes the drift check, and the new rules have checkers.

### Fallback notes (services off)

- **M09.04** (`AUTH-POTATO`, in the Coditas-wide pack) is loaded only when `potato` is `stub` or `full`. **M09.06** (`UI-SUNSET` generator) runs only when `sunset` is `on`; it can still be built and tested against the `sunset-pkg` fixture. **M09.05** counts only loaded rules in the "every rule has a checker" gate.
