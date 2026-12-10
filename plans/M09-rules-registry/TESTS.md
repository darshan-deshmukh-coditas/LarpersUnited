# M09 Rules registry: TESTS

These tests come from §3, §7a–§7e and the §9 Fri PM rows. They are written before the code. Fixtures are in `test/fixtures/skills/`: trimmed copies of both skills, and a fake `agents/rules.md` in the format found at M00.09.

| ID | Asserts | Level | File |
|---|---|---|---|
| M09.T01 | `loadRules()` parses every `rules/**/*.md` into `RuleCard`s, and a file with bad front-matter fails with the file name and field | unit | `src/rules/load.test.ts` |
| M09.T02 | `gen-rule-cards` on the fixture `frontend-standards` gives one card per rule bullet, with IDs like `FE-API-01`, and emits **no** card from "Step 0: Intake" or "Step 2: Plan and tasks" | unit | `scripts/gen-rule-cards.test.ts` |
| M09.T03 | `gen-rule-cards` routes each card to at least one layer; a bullet about RTK `injectEndpoints` lands in `rtk-endpoint`, and one about migrations lands in `migration` | unit | `scripts/gen-rule-cards.test.ts` |
| M09.T04 | Rewording a bullet keeps its ID (via `ids.lock.json`), and a new bullet gets the next free number | unit | `scripts/gen-rule-cards.test.ts` |
| M09.T05 | A rule missing from `checkers.yaml` gets `checkerKind: "reviewer"` and appears in `REGISTRY.md` with "reviewer only" | unit | `scripts/gen-registry.test.ts` |
| M09.T06 | **Factory gate:** `checkRegistry` fails when a rule has an empty checker, and when a checker names something not in the known-checker set (e.g. `sunset/no-such-rule`) | unit | `src/rules/registry.test.ts` |
| M09.T07 | **Drift:** `checkRegistry` fails when a generated rule file differs from a fresh regeneration | integration | `src/rules/registry.test.ts` |
| M09.T08 | **The real registry:** `checkRegistry(knownCheckers)` on the committed `rules/` returns no missing, unknown or drift entries (runs in `npm run check`) | integration | `src/rules/registry.test.ts` |
| M09.T09 | `AUTH-POTATO.md` holds AUTH-01 to AUTH-09, each with the checker named in §7c | unit | `src/rules/coditas.test.ts` |
| M09.T10 | `gen-ui-sunset` on the fixture `agents/rules.md` gives `UI-nn` cards; rules mapped in `ui-sunset.checkers.yaml` get their checker; the rest are "reviewer only" | unit | `scripts/gen-ui-sunset.test.ts` |
| M09.T11 | `gen-ui-sunset` reads from the **pinned** installed version (`templates/sunset-version.txt`) and refuses if the installed version differs | integration | `scripts/gen-ui-sunset.test.ts` |
| M09.T12 | `rulesFor(["route", "service"], ["coditas", "backend"])` returns only route, service and `any` cards, and never a frontend card | unit | `src/rules/load.test.ts` |
| M09.T13 | A frontend rule marked `superseded-by: UI-xx` is left out of `rulesFor` results | unit | `src/rules/load.test.ts` |
| M09.T14 | **Codisoc semgrep:** raw `sequelize.query` with string concatenation is flagged; with `replacements` it isn't | integration | `rules/codisoc/checkers/semgrep.test.ts` |
| M09.T15 | **Codisoc dependency-cruiser:** a new cross-module repo import is flagged; one already in the legacy baseline isn't | integration | `rules/codisoc/checkers/depcruise.test.ts` |
| M09.T16 | **Codisoc ESLint additions:** a new `it.only`, `it.skip`, unlimited `eslint-disable` or test without `expect` is flagged | integration | `rules/codisoc/checkers/eslint.test.ts` |
| M09.T17 | **Permission-key match:** the test fails when the backend and frontend permission key files differ | unit | `rules/codisoc/checkers/tests/permission-keys.test.ts` |
| M09.T18 | **BOLA probe template:** with user B's token, user A's `:id` returns 403/404 on a fixture route that checks ownership, and the probe fails on one that doesn't | integration | `rules/codisoc/checkers/tests/bola.test.ts` |
| M09.T19 | The Codisoc pack loads only when the target has `apps/backend` and `apps/frontend`; on the M00 sample app only the Coditas-wide pack is active | unit | `src/rules/load.test.ts` |
| M09.T20 | With a service off, its rule card is absent from the loaded set and shown as "off" in `REGISTRY.md`; the "every rule has a checker" test still passes | unit | `src/gates/registry.test.ts` |
