# M00 Foundation and prerequisites: TESTS

These tests come from the M00 "Done when" list and §7d. They are written before the code.

| ID | Asserts | Level | File |
|---|---|---|---|
| M00.T01 | Every part of `npm run check` except Vitest (`typecheck`, `lint`, `format:check`) exits 0, and a trivial test runs. Vitest itself isn't re-run from inside a test (it would recurse); the outer `npm run check` covers it. | integration | `test/m00/check.test.ts` |
| M00.T02 | `.env` is git-ignored and `.env.example` lists every variable name in the PLAN, with no values | unit | `test/m00/env-example.test.ts` |
| M00.T03 | `tmpRepo(fixture)` copies the sample app into a fresh temp dir, runs `git init`, makes one commit and returns its path and commit SHA | integration | `test/support/tmp-repo.test.ts` |
| M00.T04 | In that temp copy, the sample app's `npm run typecheck`, `npm run lint` and `npm test` all exit 0 | integration | `test/m00/sample-app.test.ts` |
| M00.T05 | `scripts/npm-login.sh` fails with exit code ≠ 0 and the message `registry 401` when `NPM_THERIXAI_PASSWORD` is wrong (uses a local fake registry that returns 401) | integration | `test/m00/npm-login.test.ts` |
| M00.T06 | `scripts/npm-login.sh` never writes `_authToken` into the project's `.npmrc` (it only goes to the user-level config) | integration | `test/m00/npm-login.test.ts` |
| M00.T07 | **live:** with the real CI password, `npm-login.sh && npm ci` installs the pinned Sunset version and `agents/rules.md` exists | live | `test/live/sunset-install.live.test.ts` |
| M00.T08 | **live:** `POST /auth/token` with `grant_type=client_credentials` against real Potato returns `access_token` | live | `test/live/potato-cc.live.test.ts` |

## Manual checks (human tasks, no automated test)

- [ ] Buildathon registration confirmed (deadline 10 Dec).
- [ ] Organizer answers to open questions 1–6, 8 and 9 recorded in spec §0.
- [ ] `templates/AGENTS.sunset.md` matches the template on the Sunset docs site (`/docs/agents/agents-md`).
