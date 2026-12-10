# M00 Foundation and prerequisites: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M00.01 (human) Register and send the organizer questions
- [ ] Status
- **Do:**
  - Register for the Buildathon (deadline 10 Dec [S17]).
  - Send open questions 1–6, 8 and 9 from spec §0.
- **Done when:** registration is confirmed, and the questions are sent with the date noted in spec §0.

### M00.02 Scaffold the factory repo
- [ ] Status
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
- [ ] Status
- **Files:** `.env.example`, `.gitignore`
- **Tests:** M00.T02
- **Done when:** M00.T02 passes. `.env` is ignored, and every name in the PLAN is listed with an empty value.

### M00.04 Sample target app
- [ ] Status
- **Files:** `test/fixtures/sample-app/**` (Express backend with `GET /api/items` + Supertest test; Vite React page listing items with one button + Vitest test; its own `package.json` with `typecheck`, `lint`, `test`, `build`, `start` scripts)
- **Tests:** M00.T04
- **Done when:** the sample app's own scripts pass when run from a copy.

### M00.05 Temp repo helper
- [ ] Status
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

### M00.07 (human) Get Sunset registry access
- [ ] Status
- **Do:**
  - Get the read-only CI account's `NPM_THERIXAI_PASSWORD` into `.env`.
  - Confirm that `https://npm.therixai.com` is reachable from the Buildathon network (open question 9).
- **Done when:** the password is in `.env`, and the reachability answer is recorded in spec §0.

### M00.08 `scripts/npm-login.sh`
- [ ] Status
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
