# M00 Foundation and prerequisites: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M00.01 (human) Register and send the organizer questions
- [ ] Status
- **Do:**
  - Register for the Buildathon (deadline 10 Dec [S17]).
  - Send open questions 1–6, 8 and 9 from spec §0.
- **Done when:** registration is confirmed, and the questions are sent with the date noted in spec §0.

### M00.02 Scaffold the factory repo
- [x] Status
  - Note: Repo already existed, so no `git init`. Node `>=22.12` (runs on 24), TypeScript 6.0.3 (typescript-eslint doesn't support TS 7), typescript-eslint `strictTypeChecked`. Also added `tsconfig.build.json`, `.prettierignore` (Markdown and HTML docs are hand-formatted) and `.nvmrc`. T01 runs the gate minus Vitest to avoid recursion (TESTS.md updated).
- **Files:** `package.json`, `tsconfig.json`, `eslint.config.mjs`, `.prettierrc`, `vitest.config.ts`, `.gitignore`, `src/**/index.ts` placeholders from the §8 layout, `var/.gitkeep`
- **Tests:** M00.T01
- **Steps:**
  1. `git init`.
  2. Node 22 engines field; TypeScript strict.
  3. Configure ESLint 9 with typescript-eslint, `no-floating-promises` and `no-misused-promises`.
  4. Add Vitest with two projects, `default` and `live`. Live tests match `*.live.test.ts`.
  5. Add the `check` script.
- **Done when:** M00.T01 passes.

### M00.03 Env handling
- [x] Status
  - Note: Added `NPM_THERIXAI_USERNAME`, needed for a non-interactive login (spec §7d and §8 updated). Dropped `FACTORY_BACKEND_SKILL`: the backend-standards skill is now in the repo at `.claude/skills/backend-standards/`.
- **Files:** `.env.example`, `.gitignore`
- **Tests:** M00.T02
- **Done when:** M00.T02 passes. `.env` is ignored, and every name in the PLAN is listed with an empty value.

### M00.04 Sample target app
- [x] Status
  - Note: Single package (not workspaces): `server/` (Express 5) + `src/` (React 19, Vite 8), Vitest 5 with jsdom only for the page test. `start` serves the built page and the API on `PORT` (default 3001). Its `.gitignore` uses `node_modules` with no slash so a linked `node_modules` is ignored too.
- **Files:** `test/fixtures/sample-app/**` (Express backend with `GET /api/items` + Supertest test; Vite React page listing items with one button + Vitest test; its own `package.json` with `typecheck`, `lint`, `test`, `build`, `start` scripts)
- **Tests:** M00.T04
- **Done when:** the sample app's own scripts pass when run from a copy.

### M00.05 Temp repo helper
- [x] Status
  - Note: Dependencies install once with `npm ci` into `var/cache/fixture-deps/<name>-<lockhash>/` and are linked in (a junction on Windows) after the baseline commit. Option `deps: "none"` skips them. The first run takes about 2 minutes.
- **Files:** `test/support/tmp-repo.ts`, `test/support/tmp-repo.test.ts`
- **Tests:** M00.T03, M00.T04
- **Steps:**
  1. Copy the fixture to an OS temp dir.
  2. Run `git init`, then commit everything as "baseline".
  3. Return `{ dir, sha, cleanup }`.
  4. Install the fixture's dependencies once and reuse a cached `node_modules` (a symlink or copy) so tests stay fast.
- **Done when:** M00.T03 and M00.T04 pass.

### M00.06 (human) Register the non-production Potato app
- [ ] Status
- **Do:**
  - Register via `POST /auth/applications` or the portal at `/register-app`, with callback URLs for `localhost` and the preview.
  - Put `POTATO_CLIENT_ID`, `POTATO_CLIENT_SECRET`, `POTATO_REDIRECT_URI` and `POTATO_BASE_URL` straight into `.env`. The secret is shown only once.
- **Tests:** M00.T08
- **Done when:** M00.T08 passes.
- Note: `test/live/potato-cc.live.test.ts` is written. It reads `token_endpoint` from Potato's OIDC discovery and uses `client_secret_post`, which discovery lists. It skips until the credentials are in `.env`.

### M00.07 (human) Get Sunset registry access
- [ ] Status
- **Do:**
  - Get the read-only CI account's `NPM_THERIXAI_USERNAME` and `NPM_THERIXAI_PASSWORD` into `.env`.
  - Confirm that `https://npm.therixai.com` is reachable from the Buildathon network (open question 9).
- **Done when:** the password is in `.env`, and the reachability answer is recorded in spec §0.

### M00.08 `scripts/npm-login.sh`
- [x] Status
  - Note: Uses curl `PUT /-/user/org.couchdb.user:<name>`, with the password on stdin. Reads env, falling back to `.env`. `NPM_THERIXAI_REGISTRY` overrides the URL. Exit 2 means the registry can't be reached. On Windows, tests run Git Bash and replace env names case-insensitively (`envWith`), because an inherited `NPM_CONFIG_USERCONFIG` otherwise wins. T07 is written and skips until M00.07 and M00.09 are done.
- **Files:** `scripts/npm-login.sh`, `test/m00/npm-login.test.ts`, `test/support/fake-registry.ts`
- **Tests:** M00.T05, M00.T06, M00.T07
- **Steps:**
  1. Log in to `https://npm.therixai.com` with the CI account, using the password from the env.
  2. Write the token only to the user-level npm config.
  3. Map a 401 to the message `registry 401` and a non-zero exit.
  4. If the target repo has its own `scripts/npm-login.sh`, the factory uses that one instead (§8). Record this in the script's header comment.
- **Done when:** M00.T05 and M00.T06 pass, and M00.T07 passes live.

### M00.09 (human) Pin Sunset and copy its AGENTS.md template
- [ ] Status
- **Do:**
  1. In a scratch project, install `@coditas-ai/sunset-ui` and `recharts`, and record the exact version.
  2. Write that version into `templates/sunset-version.txt`. M06 and M09 read it.
  3. Copy the `AGENTS.md` template from `/docs/agents/agents-md` into `templates/AGENTS.sunset.md`.
  4. Open `agents/rules.md` and note its format in `plans/M09-rules-registry/PLAN.md` under "Open items".
- **Done when:** the version file and the template exist, and the rules.md format is noted.

### Fallback notes (services off)

- **M00.06, M00.07, M00.09 (human)** are no longer blockers (spec §0 "Optional Coditas services"). If the credentials are not available yet, leave the `.env` values empty and carry on; `services.potato` / `services.sunset` resolve to `off` under `auto`. Do them when the credentials arrive, and until then `templates/sunset-version.txt` and `templates/AGENTS.sunset.md` may stay as placeholders.
- **M00.08** (`npm-login.sh`) is still built and tested against the fake registry; it is only run when `sunset` is `on`.
