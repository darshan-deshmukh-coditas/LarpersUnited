# M10 Context packer and repo map: PLAN

## Goal

"Small context is a packaging problem, not a model problem." Build the code that turns a card into one self-contained prompt that fits the chosen model's window. The prompt holds:
- a stable prefix,
- the 5–10 rule cards that apply,
- the card itself,
- the code it needs,
- the nearest existing example to copy,
- the Sunset docs for the components it uses,
- the last failure note.

The coder is never told to "go read the spec". This module also builds the repo map that planners read, and writes the `AGENTS.md` that OpenCode reads in every session. This is how the factory "knows the code" [S18 #6].

## Spec references

- §1 idea 3 (small context is packaging; one self-contained task card)
- §3 Context strategy in full:
  - packer layout and token budgets
  - context tiers S/M/L
  - repo map (ts-morph + module summaries, cached)
  - nearest pattern
  - `AGENTS.md` in the target repo (merged with Sunset's template; keeps existing content; coders can't edit it)
  - Sunset docs for frontend cards
  - fresh session per card at about 60% of the window
  - edit hygiene for weak models
- §7d "Sign-in page" (the sign-in card gets `AUTH-POTATO` and `auth-split.md`) and "If the codebase doesn't use Sunset yet" (the setup card gets `setup.md`)
- §9 Fri PM rows:
  - "A backend card prompt is under 10K tokens with the right rules"
  - "A frontend card that uses Dialog gets the Dialog file from `agents/components/` and its rules, and never `sunset-full.md`"
  - "The generated `AGENTS.md` says to read the installed package, never the site"

## Depends on

- **M02:** model context sizes from `models.yaml`; `router.call` for module summaries on a cheap large-context model; a tokenizer estimate.
- **M09:** `rulesFor(layers, packs)` and the `UI-SUNSET` rule cards.
- **Plugs into M03:** `hooks.pack(card, model)`. Until M10 lands, M03 uses a hand-written card prompt.
- **Feeds M07:** the planner reads the repo map summary and names `nearestPattern`, `targetSymbols`, `sunsetComponents` and `ruleIds` per card.

## Scope

**In**
- **`src/context/repo-map.ts`:** `buildRepoMap(target)`. It is a deterministic ts-morph symbol index covering exports, Express routes (method + path + handler file), Sequelize models, React components and pages, imports and importers. It is cached in `var/map/<repoHash>/symbols.json`, where `repoHash` is the base commit SHA plus the lockfile hash.
- **`src/context/module-summaries.ts`:** a one-paragraph summary per module (top-level folder under `apps/*/src/modules` or the equivalent), written by a cheap large-context model through `router.call({ pool: "think-L" })`. Cached in `var/map/<repoHash>/summaries.json`. Also renders `map.md`, the compact view the planners read.
- **`src/context/packer.ts`:** `pack(card, model)` → `{ prompt, tokens, parts }`, built in the §3 order:
  1. stable prefix (role prompt trimmed for the model's tier + the output schema; byte-identical across calls for prefix caching);
  2. rule cards from `rulesFor(card.layers, activePacks)`, capped at 10;
  3. the card (goal, verbatim criteria, allowed files, test command);
  4. code by tier;
  5. the nearest pattern file;
  6. Sunset docs (frontend cards);
  7. the last failure note, 5 lines max.

  Each part has a token budget. If the prompt doesn't fit, parts are dropped in a fixed order, and if it still doesn't fit the result is `{ fits: false }` so M03 can widen the tier or the fixer can split the card.
- **Tiers (§3 table):**
  - S (≤32K): the card + target symbols only, with whole-file edit format for files under 200 lines.
  - M (32–128K): the card + whole target files + 1-hop neighbours (imports and callers from the repo map).
  - L (128K+): the whole module folder, for planning and review only.
- **Nearest pattern:** the file named in `card.nearestPattern` is inlined whole if small, or as its main symbol otherwise. If the planner left it empty, the packer picks the repo-map file of the same kind (route, service, page, table, test) with the closest path.
- **`src/context/sunset-docs.ts`:** `sunsetDocsFor(card)` returns, from the installed pinned package:
  - `agents/components/<name>.md` for each name in `card.sunsetComponents`;
  - the `UI-SUNSET` rule cards that match those components and the card's layers;
  - `agents/setup.md` **only** for `kind: "setup"`;
  - `agents/templates/auth-split.md` **only** for the sign-in card, together with the `AUTH-POTATO` card;
  - a `registry/<item>.json` example page as the nearest pattern when the repo has no page of that kind.

  It **never** returns `agents/sunset-full.md` or `llms-full.txt` for a coder.
- **`src/context/agents-md.ts`:** `writeAgentsMd(worktree)`. It writes `AGENTS.md` from `templates/AGENTS.md`, which contains:
  - the Coditas-wide rules;
  - the real typecheck, lint and test commands from `baseline.json`;
  - the protected paths;
  - the merged `templates/AGENTS.sunset.md` section (read `agents/global.md`, then `agents/rules.md`, then the component file, in `node_modules/@coditas-ai/sunset-ui/`; read the installed package, never the site).

  If the repo already has an `AGENTS.md`, its content is kept on top and the factory's and Sunset's sections are appended below. `AGENTS.md` is added to M03's protected paths.
- **Session budget:** `sessionBudget(model)` returns 60% of the model's window. M03 starts a fresh session when a card's running context passes it (§3).
- **Edit hygiene helpers** (`src/context/edit-hygiene.ts`):
  - normalize whitespace and quotes before search/replace;
  - choose whole-file rewrite for files under 200 lines on tier S;
  - turn malformed tool arguments into a feedback error string instead of a crash.

**Out**
- Choosing which components, rules or patterns a card needs. The planner does that (M07); the packer only fetches.
- Running OpenCode (M02/M03).
- Generating rule cards (M09).
- Masking secrets. `truncate`/`mask` live in M01; the packer calls them on every part.

## Design

```ts
// src/context/packer.ts
type PackPart = { name: "prefix" | "rules" | "card" | "code" | "pattern" | "sunset" | "failure"; text: string; tokens: number }
pack(card: Card, model: ModelInfo, opts?: { failureNote?: string }):
  { fits: true; prompt: string; tokens: number; parts: PackPart[] } | { fits: false; tokens: number; over: number }
// budgets (fraction of the usable window): prefix 10%, rules 15%, card 10%, code 40%, pattern 15%, sunset 15%, failure 2%
// drop order when over: pattern trimmed to symbol → code neighbours → sunset rules beyond component docs → fits:false

// src/context/repo-map.ts
buildRepoMap(target: string): Promise<RepoMap>   // { symbols, routes, models, components, edges, modules }
symbolSource(map, symbolId): string               // exact text of one symbol, for tier S
neighbours(map, file, hops = 1): string[]

// src/context/sunset-docs.ts
sunsetDocsFor(card: Card): { files: { path: string; text: string }[]; rules: RuleCard[] }

// src/context/agents-md.ts
writeAgentsMd(worktree: string, baseline: Baseline): void
```

- **Token counting.** `gpt-tokenizer` is used as a conservative estimate for every model, plus a 10% safety margin, so no per-provider tokenizer is needed.
- **Parts are a snapshot.** Parts are written to `<run>/logs/prompts/<cardId>-<attempt>.json`, so a judge or reviewer can see exactly what the coder saw (§3 "Handoffs are files").

## Done when

- **§9:** a backend card prompt for a tier-S model is under 10K tokens and contains the right rules: only route, service or repo rules from `rulesFor`, plus `any`.
- **§9:** a frontend card that uses Dialog gets `agents/components/dialog.md` and its UI-SUNSET rules, and never `sunset-full.md` or `llms-full.txt`.
- **§9:** the generated `AGENTS.md` says to read the installed package, never the site, and keeps any existing `AGENTS.md` content.
- The stable prefix is byte-identical across two cards of the same role and model (prefix caching, §3).
- The repo map is built once per base commit and reused from `var/map/<repoHash>/`. (§3)

## Risks and open items

- **Unusual repo layouts.** ts-morph route detection assumes `router.<method>(path, …)` / `app.<method>(…)`. If the revealed codebase uses another pattern, routes fall back to "file exports only", and the planner relies on module summaries.
- **Summary budget.** Module summaries use think-L calls, which are the scarce free-tier budget (§4). Cap them at one call per module, batch small modules together, and skip summaries if the budget is under 20% at preflight. The planner then gets the symbol index only.
- **File names inside the Sunset package** (e.g. `dialog.md` vs `Dialog.md`) are only known after M00.09. `sunsetDocsFor` resolves names through `agents/components/index.md`, never by guessing.
- **The tokenizer estimate may be off.** It can be wrong for some free models (e.g. GLM, Kimi). The 10% margin and the 60% session budget absorb this. Log real usage from M02 next to the estimate to check it.

## Fallback when a service is off

With `sunset: off` the packer sends no Sunset docs, no `UI-SUNSET` rules, and the generated `AGENTS.md` leaves out the Sunset section (the template is not merged). The tier budgets are unchanged; the space goes to the nearest-pattern example.
