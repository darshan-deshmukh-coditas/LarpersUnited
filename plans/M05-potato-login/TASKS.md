# M05 Potato stub and login tests: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M05.01 Stub server: discovery, JWKS and token minting
- [x] Status
- **Files:** `src/harness/potato-stub/index.ts`, `src/harness/potato-stub/keys.ts`, `src/harness/potato-stub/stub.test.ts`
- **Tests:** M05.T08, M05.T09, M05.T10
- **Steps:**
  1. Write `startPotatoStub()` on a free port.
  2. Generate an RSA key at start with `jose`.
  3. Serve `/.well-known/jwks.json` and `/.well-known/openid-configuration`.
  4. Add `mintToken({ sub, email, expired?, wrongKey?, issuer? })`.
  5. Record every request in `calls`.
- **Done when:** M05.T08–T10 pass.

### M05.02 Stub: authorization code + PKCE
- [x] Status
- **Files:** `src/harness/potato-stub/routes-auth.ts`, `src/harness/potato-stub/stub.test.ts`
- **Tests:** M05.T01, M05.T02, M05.T03
- **Steps:**
  1. `GET /auth` validates `response_type=code`, `client_id`, `redirect_uri` (from the registered list), `scope`, `code_challenge`, `S256` and `state`. It then redirects to `redirect_uri?code=…&state=…` for the configured test user. No real sign-in.
  2. `POST /auth/token` (`authorization_code`) checks `client_secret` and `sha256(code_verifier) == code_challenge`.
  3. A code is single use.
- **Done when:** M05.T01–T03 pass.

### M05.03 Stub: refresh rotation, client credentials, userinfo, logout
- [x] Status
- **Files:** `src/harness/potato-stub/routes-token.ts`, `src/harness/potato-stub/stub.test.ts`
- **Tests:** M05.T04, M05.T05, M05.T06, M05.T07
- **Steps:**
  1. Refresh issues a new token and marks the old one used. A replay returns 400 `invalid_grant`.
  2. `client_credentials` gives a token with no user.
  3. `/auth/userinfo` verifies the token and the revocation list.
  4. `/auth/logout` revokes the token.
  5. Only `@coditas.com` users get a code, unless the user is flagged `allowForeign` for test 5.
- **Done when:** M05.T04–T07 pass.

### M05.04 Login fixtures
- [x] Status
- **Files:**
  - `test/fixtures/login-good/`: built from the M00 sample app, with backend `/auth/login` + `/auth/callback`, PKCE, `state` stored server-side, JWKS verification, rotation and logout.
  - `test/fixtures/login-no-state/`: the same app without the `state` check.
- **Tests:** used by M05.T11, M05.T12
- **Done when:** both apps start with `POTATO_BASE_URL` set to a running stub, and a manual `curl` of the protected API returns 401.

### M05.05 The 7 login tests
- [x] Status
- **Files:** `src/harness/login.spec.ts`, `src/harness/login-target.ts`, `test/m05/login-suite.test.ts`
- **Tests:** M05.T11, M05.T12, M05.T13
- **Steps:**
  1. Write tests 1–7 exactly as in the PLAN table, parametrised by `LoginTarget`.
  2. Test 1 saves the sign-in screenshots at 375 and 1440 px.
  3. Test 7 checks cookies, `localStorage` and `sessionStorage` after logout.
- **Done when:** `login-good` passes all 7, and `login-no-state` fails test 2 (the §9 done when).

### M05.06 Failure messages and harness registration
- [x] Status
- **Files:** `src/harness/login-report.ts`, `src/harness/login-report.test.ts`, `src/harness/index.ts` (register the `login` section via `harness.register`)
- **Tests:** M05.T14, M05.T16
- **Steps:**
  1. Map each Playwright failure to `{ test: n, rule: "AUTH-0x", expected, observed }`.
  2. Strip the test source and stack frames from inside `login.spec.ts`, so M08 can hand the result to a coder (idea 2).
  3. Run everything through `mask`.
- **Done when:** M05.T14 and M05.T16 pass.

### M05.07 AUTH-03 bundle secret check
- [x] Status
- **Files:** `src/harness/bundle-secret.ts`, `test/m05/bundle-secret.test.ts`
- **Tests:** M05.T15
- **Steps:** after the production build, scan the frontend output folder for the `POTATO_CLIENT_SECRET` value and for the literal `client_secret`. Register it as a harness check.
- **Done when:** M05.T15 passes.

### M05.08 Preflight credential check
- [x] Status
- **Files:** `src/harness/potato-check.ts`, `src/harness/potato-check.test.ts`, `test/live/potato-cc.live.test.ts`
- **Tests:** M05.T17, M05.T18
- **Steps:**
  1. Write `checkPotatoCredentials(env)`, which makes one `client_credentials` call to `POTATO_BASE_URL`.
  2. Report which environment the credentials belong to (AUTH-09). On a 401 or no network, return `ok: false` with a message M14 shows as a §5 case (c) "missing secret or service".
- **Done when:** M05.T17 passes, and M05.T18 passes live.

### Fallback notes (services off)

- **M05.T18** (live) needs real credentials and is skipped when `potato` is not `full`. All other tasks run against the stub.
