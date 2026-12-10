# M05 Potato stub and login tests: PLAN

## Goal

Prove that a feature's login follows the `AUTH-POTATO` rule card with no human present. A real Potato sign-in goes through Google SSO, so the factory can't run it during a hands-off run [S19]. Instead:
- a local stub copies Potato's contract;
- 7 login tests run against the stub;
- one `client_credentials` call checks the real credentials at preflight.

## Spec references

- §7c Potato login: endpoints, tokens, rule card AUTH-01 to AUTH-09, "Testing without a person"
- §7b "Login uses Potato" [S12]
- §7d UI-21 and S-8 (the sign-in page screenshots are taken during login test 1)
- §0 rules table, row "Follows our rules: Potato login"
- §3 secret masking (`client_secret`, `refresh_token`, bearer tokens)

## Depends on

- M01: run store, masking
- M04: harness registration, Playwright, screenshots at 375/1440

## Scope

**In**
- **`src/harness/potato-stub/`:** a small local HTTP server that implements:
  - `GET /auth`;
  - `POST /auth/token` with all three grants;
  - `GET /auth/userinfo`;
  - `POST /auth/logout`;
  - `/.well-known/jwks.json` and `/.well-known/openid-configuration`;
  - RS256 tokens signed with a test RSA key that is generated per run and never committed.
- **Stub behaviour:**
  - checks PKCE (`code_challenge_method=S256` is required, and the `code_verifier` must match);
  - checks `client_secret`;
  - rotates refresh tokens and rejects a replayed old one;
  - revokes on logout;
  - returns 401 on a bad or expired token at `/auth/userinfo`;
  - only issues tokens for users whose email ends in `@coditas.com`, unless a test asks for a foreign user (test 5).
- **`src/harness/login.spec.ts`:** the 7 login tests from §7c, run by the integration station (M08) against the app under test, with `POTATO_BASE_URL` pointing at the stub. Test 1 also saves the sign-in page screenshots at 375 and 1440 px for S-8 (M06).
- **`src/harness/potato-check.ts`:** `checkPotatoCredentials()` does one `client_credentials` call against real Potato with the non-production credentials. The preflight station (M14) calls it. It also reports which credential set is loaded (AUTH-09).
- **A static check for AUTH-03:** the frontend production bundle contains no `client_secret` value. It is a harness check that runs after the build.

**Out**
- Semgrep rules for AUTH-01 (owned by the rule registry, M09).
- The security reviewer (M11).
- Writing the app's login code. That is a card the planner makes (M07); this module only checks it.

## Design

```ts
// src/harness/potato-stub/index.ts
startPotatoStub({ port?: number, users: StubUser[], clientId, clientSecret, redirectUris })
  → { baseUrl, jwks, issuer, stop(): Promise<void>,
      rejectReplayedRefresh: boolean,          // always true; exposed so tests can assert it
      calls: StubCall[],                       // every request, for assertions (e.g. logout was called)
      mintToken(opts): string }                // for tests 4/5: expired, bad signature, other issuer, foreign email

StubUser = { sub, email, name, email_verified: boolean }

// src/harness/login.spec.ts — Playwright test file, parametrised by:
LoginTarget = { appUrl, protectedPage, protectedApi, callbackPath, loginStartPath, stub }

// src/harness/potato-check.ts
checkPotatoCredentials(env) → { ok: boolean, environment: "non-production" | "production" | "unknown", error? }
```

**The 7 login tests (§7c):**

| # | Test | Rules |
|---|---|---|
| 1 | Anonymous request to a protected page redirects to `/auth` with `code_challenge`, `S256`, `state` and `scope=openid profile email`; a protected API returns 401. Saves sign-in screenshots (S-8). | AUTH-01, AUTH-02, UI-21 |
| 2 | A callback with the wrong `state` is rejected | AUTH-02 |
| 3 | A good callback is exchanged with the matching `code_verifier`; the protected route then returns 200 | AUTH-01, AUTH-03 |
| 4 | An expired token, a bad signature or another issuer gets 401 | AUTH-05 |
| 5 | A user whose email isn't `@coditas.com` is rejected (defence in depth) | AUTH-05 |
| 6 | After a refresh, the app uses the new refresh token; the stub rejects the old one | AUTH-06 |
| 7 | Logout calls `/auth/logout` and leaves no tokens in cookies or storage | AUTH-07 |

**Registration.** M05 registers a `login` section with `harness.register(check)` (M04). Results land under `report.json → login`. A failure message names the test number and the rule ID, never the test source (M08 turns it into a fix card).

**Where the login routes are.** The test file can't know the app's paths ahead of time. They come from `SPEC.md`'s API contract (M07), which the planner writes into a `login` block of the run config. The default is `/auth/login` (start) and `/auth/callback`.

## Done when

- **From §9 (Fri AM):** a sample app with PKCE login passes all 7 login tests against the stub, and one without `state` checks fails test 2.
- The stub rejects a replayed refresh token and a wrong `code_verifier`.
- `checkPotatoCredentials()` returns `ok: true` against real Potato with the `.env` credentials (live test).
- No `client_secret`, refresh token or bearer token appears in any harness log (masking from M01).

## Risks and open items

- **Contract drift.** Potato's real behaviour may differ from the docs read on 10 Dec. The stub follows the docs. The live `client_credentials` check is the only real contact, so a mismatch in the code flow shows up only on a real sign-in after the event.
- **Fixtures needed.** The two sample apps for the §9 "done when" (one correct, one missing `state`) are new fixtures: `test/fixtures/login-good/` and `test/fixtures/login-no-state/`.

## Fallback when a service is off

Applies when `potato` is `stub` or `off`.
- **`full`:** everything in this plan.
- **`stub`:** the stub and the 7 login tests run as written. `checkPotatoCredentials()` is skipped and reported as "not checked: no credentials", not as a failure.
- **`off`:** nothing in this module is registered: no stub, no login tests, no AUTH-03 bundle check, no preflight call. The harness list from M04 simply has no Potato entries.
Everything here is built and tested against the stub first, so only T18 (live) needs real credentials.
