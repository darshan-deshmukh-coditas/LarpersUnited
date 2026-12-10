# M10 Context packer and repo map: TESTS

These tests come from §1 idea 3, §3 and the §9 Fri PM rows. They are written before the code. Fixtures:
- the M00 sample app;
- `test/fixtures/codisoc-mini/`: two modules with route, service, repo and page files, in Codisoc layout;
- `test/fixtures/sunset-pkg/`: a fake installed `@coditas-ai/sunset-ui` with `agents/` files, `sunset-full.md`, `llms-full.txt` and one `registry/*.json`.

| ID | Asserts | Level | File |
|---|---|---|---|
| M10.T01 | `buildRepoMap` on `codisoc-mini` lists every exported symbol, each Express route as method + path + handler file, each Sequelize model and each React page component | integration | `src/context/repo-map.test.ts` |
| M10.T02 | `neighbours(file, 1)` returns the file's imports and its importers, and nothing two hops away | unit | `src/context/repo-map.test.ts` |
| M10.T03 | The repo map is cached in `var/map/<repoHash>/`; a second call on the same commit does no ts-morph parse; a new commit rebuilds | integration | `src/context/repo-map.test.ts` |
| M10.T04 | Module summaries: one `router.call` per module (fake-llm); with the think-L budget under 20% they are skipped and `map.md` still renders from symbols only | unit | `src/context/module-summaries.test.ts` |
| M10.T05 | `pack` puts parts in the §3 order: prefix, rules, card, code, pattern, sunset, failure | unit | `src/context/packer.test.ts` |
| M10.T06 | **Prefix caching:** the prefix part is byte-identical for two different cards with the same role and model | unit | `src/context/packer.test.ts` |
| M10.T07 | **Tier S:** the card gets only its `targetSymbols` text, not whole files. **Tier M:** whole target files plus 1-hop neighbours. **Tier L** is rejected for a coder role | unit | `src/context/packer.test.ts` |
| M10.T08 | Rules come from `rulesFor(card.layers, activePacks)`, capped at 10. A route card has no `FE-*` rule | unit | `src/context/packer.test.ts` |
| M10.T09 | The nearest pattern is inlined. With `nearestPattern` empty, the packer picks the same-kind file with the closest path from the repo map | unit | `src/context/packer.test.ts` |
| M10.T10 | The failure note is cut to 5 lines and passed through `mask` | unit | `src/context/packer.test.ts` |
| M10.T11 | Over budget: parts drop in the fixed order, and if it still doesn't fit `pack` returns `{ fits: false, over }` without throwing | unit | `src/context/packer.test.ts` |
| M10.T12 | **§9 done-when:** a backend route card on `codisoc-mini` for a 32K-window model packs to **under 10,000 tokens**, and its rule IDs are all route, service, repo or `any` rules | integration | `test/m10/backend-card-budget.test.ts` |
| M10.T13 | **§9 done-when:** `sunsetDocsFor` for a card with `sunsetComponents: ["Dialog"]` returns the Dialog file (resolved via `index.md`) and the Dialog and overlay UI-SUNSET rules, and never `sunset-full.md` or `llms-full.txt` | unit | `src/context/sunset-docs.test.ts` |
| M10.T14 | `setup.md` is returned only for `kind: "setup"`; `auth-split.md` (plus the `AUTH-POTATO` rules) only for the sign-in card | unit | `src/context/sunset-docs.test.ts` |
| M10.T15 | With no existing page of the card's kind, a `registry/<item>.json` example page is used as the nearest pattern | unit | `src/context/sunset-docs.test.ts` |
| M10.T16 | **§9 done-when:** `writeAgentsMd` output says to read `node_modules/@coditas-ai/sunset-ui/` and never the site, and contains the real typecheck, lint and test commands from `baseline.json` and the protected-paths list | integration | `src/context/agents-md.test.ts` |
| M10.T17 | An existing `AGENTS.md` is kept on top, unchanged, and the factory and Sunset sections are appended once (running twice doesn't duplicate them) | integration | `src/context/agents-md.test.ts` |
| M10.T18 | `sessionBudget(model)` is 60% of the model's window; M03's coder-session wrapper starts a fresh session past it (contract test against `hooks.pack`) | unit | `src/context/packer.test.ts` |
| M10.T19 | **Edit hygiene:** search/replace matches despite CRLF vs LF, tabs vs spaces and curly vs straight quotes; a malformed tool-argument JSON becomes an error string, not a throw | unit | `src/context/edit-hygiene.test.ts` |
| M10.T20 | Every packed prompt is written to `<run>/logs/prompts/<cardId>-<attempt>.json` with its parts and token counts | integration | `src/context/packer.test.ts` |
| M10.T21 | With `sunset: off`, packed prompts and the generated `AGENTS.md` contain no Sunset text and stay within the tier budget | unit | `src/context/pack.test.ts` |
