# M05 Potato stub and login tests: TESTS

These tests come from §7c and the M05 "Done when" list. They are written before the code.

**The stub's own contract tests**

| ID | Asserts | Level | File |
|---|---|---|---|
| M05.T01 | `GET /auth` without `code_challenge`, or with `code_challenge_method` other than `S256`, returns 400 | unit | `src/harness/potato-stub/stub.test.ts` |
| M05.T02 | `POST /auth/token` (`authorization_code`) with the right `code_verifier` and `client_secret` returns an access token, an ID token (both RS256 JWTs, valid 7 days) and an opaque refresh token | integration | `src/harness/potato-stub/stub.test.ts` |
| M05.T03 | The same exchange with a wrong `code_verifier` or a wrong `client_secret` returns 400/401 | integration | `src/harness/potato-stub/stub.test.ts` |
| M05.T04 | A refresh returns a new refresh token, and replaying the old one is rejected (rotation, AUTH-06) | integration | `src/harness/potato-stub/stub.test.ts` |
| M05.T05 | `client_credentials` returns a token with no user `sub` (AUTH-08 shape) | integration | `src/harness/potato-stub/stub.test.ts` |
| M05.T06 | `/auth/userinfo` returns the profile for a valid token and 401 for an expired, badly signed or revoked one | integration | `src/harness/potato-stub/stub.test.ts` |
| M05.T07 | `/auth/logout` revokes the refresh token, and `calls` records it | integration | `src/harness/potato-stub/stub.test.ts` |
| M05.T08 | The tokens verify against `/.well-known/jwks.json`, and `openid-configuration` lists the same issuer and endpoints | integration | `src/harness/potato-stub/stub.test.ts` |
| M05.T09 | `mintToken` produces each bad case for test 4 (expired, bad signature, other issuer) and the foreign-email user for test 5 | unit | `src/harness/potato-stub/stub.test.ts` |
| M05.T10 | The test RSA key is generated per stub start, and no key file exists in the repo | unit | `src/harness/potato-stub/stub.test.ts` |

**The login suite run against fixture apps**

| ID | Asserts | Level | File |
|---|---|---|---|
| M05.T11 | Against `test/fixtures/login-good/`, all 7 login tests pass (§9 done when) | integration | `test/m05/login-suite.test.ts` |
| M05.T12 | Against `test/fixtures/login-no-state/`, test 2 fails and the failure message names `AUTH-02` (§9 done when) | integration | `test/m05/login-suite.test.ts` |
| M05.T13 | Test 1 saves `signin-375.png` and `signin-1440.png` under `<run>/harness/screens/` for S-8 | integration | `test/m05/login-suite.test.ts` |
| M05.T14 | A failure message contains the test number, the rule ID and the observed vs expected value, and no test source | unit | `src/harness/login-report.test.ts` |
| M05.T15 | The AUTH-03 bundle check fails when the built frontend contains the `client_secret` value and passes when it doesn't | integration | `test/m05/bundle-secret.test.ts` |
| M05.T16 | Harness logs and `report.json` contain no `client_secret`, refresh token or bearer token value (M01 masking) | integration | `test/m05/login-suite.test.ts` |

**Real Potato**

| ID | Asserts | Level | File |
|---|---|---|---|
| M05.T17 | `checkPotatoCredentials()` with a fake server returning 401 gives `ok: false` with a clear error, and never throws | unit | `src/harness/potato-check.test.ts` |
| M05.T18 | **live:** `checkPotatoCredentials()` with the real non-production credentials gives `ok: true` and `environment: "non-production"` (AUTH-09) | live | `test/live/potato-cc.live.test.ts` |
| M05.T19 | With `potato: off` no Potato check is registered and the harness runs clean; with `stub`, `checkPotatoCredentials()` is skipped and reported as "not checked", not as a failure | unit | `src/harness/potato-check.test.ts` |
