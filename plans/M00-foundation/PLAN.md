# M00 Foundation and prerequisites: PLAN

## Goal

Get a factory repo every later module can build in, a sample target app the tests can run against, and the outside access only a human can arrange. "Done" means the next module can start writing tests on Thursday night without waiting on anyone.

## Spec references

- §8 Tech stack and folder layout
- §9, the two "Thu (today)" rows: registration, the Potato app, Sunset registry access
- §0 Open questions 1–9
- §7c "Before Saturday (a human does this)"
- §7d Setup facts: registry, CI access, pinning

## Depends on

Nothing.

## Scope

**In**
- Node 22 + TypeScript repo with ESLint 9, Prettier and Vitest. One `npm run check` gate.
- The folder layout from §8, with empty, typed entry points.
- `.env.example` listing every secret by name; `.env` git-ignored.
- `test/fixtures/sample-app/`: a tiny Express + React (Vite) app with one API route, one page, one passing test and a `typecheck`/`lint`/`test` script. Later modules run gates, harness checks and the build loop against it.
- `scripts/npm-login.sh`: logs in to the Sunset registry with the read-only CI account.
- The human tasks: Buildathon registration, organizer questions, the non-production Potato app, the Sunset CI password, the pinned Sunset version, and Sunset's `AGENTS.md` template copied into `templates/AGENTS.sunset.md`.

**Out**
- Any factory behaviour. That starts in M01.

## Design

```
package.json           engines node >=22.12 (Node 24 works; .nvmrc says 22); scripts: build, typecheck, lint,
                       format:check, test, test:live, check; TypeScript pinned to 6.0.x (typescript-eslint
                       doesn't support TS 7 yet)
tsconfig.json          strict, ES2023, NodeNext
eslint.config.mjs      typescript-eslint strict + no-floating-promises
vitest.config.ts       projects: unit+integration (default), live (tag)
.env.example           POTATO_CLIENT_ID, POTATO_CLIENT_SECRET, POTATO_REDIRECT_URI, POTATO_BASE_URL,
                       NPM_THERIXAI_USERNAME, NPM_THERIXAI_PASSWORD, one key per model provider (GEMINI_API_KEY, NVIDIA_API_KEY,
                       OPENROUTER_API_KEY, GROQ_API_KEY, OPENCODE_API_KEY, ZAI_API_KEY)
.gitignore             .env, var/, node_modules, dist, .factory/
src/…                  folders from §8, each with an index.ts placeholder
scripts/npm-login.sh   non-interactive login against https://npm.therixai.com: curl PUT /-/user/org.couchdb.user:<name>
                       with NPM_THERIXAI_USERNAME + NPM_THERIXAI_PASSWORD (env, else .env); token goes to the
                       user-level npm config only, never the project .npmrc; NPM_THERIXAI_REGISTRY overrides the
                       URL (tests use a fake registry); 401 -> "registry 401", exit 1; unreachable -> exit 2
test/fixtures/sample-app/
test/support/          shared helpers (tmp git repo, fixture copy, run/npmRun/envWith, fake registry, bash path)
var/                   runtime state (vault, worktrees, map); git-ignored
```

**`npm run check`** = `typecheck && lint && format:check && vitest run --project default`.

**Sample app.** Kept deliberately small, about 10 files:
- the backend has `GET /api/items` with one Supertest test;
- the frontend has one page listing items, one button and one Vitest test;
- it needs no Sunset, so it installs without registry access. M06 adds a Sunset variant once access exists.

## Done when

- `npm run check` passes on a clean clone.
- `test/support/tmp-repo.ts` can copy the sample app into a temp git repo, and the sample app's own `typecheck`, `lint` and `test` pass there.
- On a machine with no `~/.npmrc` token, `scripts/npm-login.sh && npm ci` installs the pinned `@coditas-ai/sunset-ui` in a scratch project, and `node_modules/@coditas-ai/sunset-ui/agents/rules.md` exists. A wrong password gives a clear "registry 401".
- A `client_credentials` call to Potato with the non-production credentials returns a token.
- The organizer's answers (or our defaults) are written into §0 of the spec.

## Risks and open items

- **The Sunset CI password or registry may not be available Thursday.** M06 and M09's `UI-SUNSET` generator then wait, and the rest goes on.
- **Open question 1** (can code be written before Saturday?) may move this whole plan to the morning-only order in the README.

## Fallback when a service is off

Potato credentials and the Sunset registry account may only arrive on the day (spec §0 "Optional Coditas services"). The human tasks for them (Potato app, registry account, `templates/AGENTS.sunset.md`) are therefore **not blockers**: leave the `.env` values empty and everything else proceeds. `.env.example` keeps the names. Items that need them are marked "(when provided)".
