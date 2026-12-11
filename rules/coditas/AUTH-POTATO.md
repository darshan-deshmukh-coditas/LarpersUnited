# Coditas-wide: Login uses Potato (AUTH-POTATO)

<!-- Hand-written once from spec §7c, rule card `AUTH-POTATO`. Loaded only when services.potato is `full` or `stub`. -->

---
id: AUTH-01
layers: [auth]
checker: login-test-1
checkerKind: harness
where: 'spec §7c AUTH-POTATO, "PKCE is required"'
service: potato
---
Sign-in uses Authorization Code + PKCE with `S256`. No implicit flow, no other identity provider, no home-made password login.

---
id: AUTH-02
layers: [auth]
checker: login-test-2
checkerKind: harness
where: 'spec §7c AUTH-POTATO, "state is recommended" (we make it required)'
service: potato
---
Send `state` and verify it on the callback.

---
id: AUTH-03
layers: [auth]
checker: gitleaks, auth-bundle, reviewer
checkerKind: gate
where: 'spec §7c AUTH-POTATO, "The verifier stays on your server"'
service: potato
---
The code exchange runs on the backend. `client_secret` and `code_verifier` never reach the browser.

---
id: AUTH-04
layers: [auth]
checker: gitleaks, reviewer
checkerKind: gate
where: 'spec §7c AUTH-POTATO (names are our convention; the docs name no env vars)'
service: potato
---
`POTATO_CLIENT_ID`, `POTATO_CLIENT_SECRET`, `POTATO_REDIRECT_URI` and `POTATO_BASE_URL` come from env, with their names listed in `.env.example`.

---
id: AUTH-05
layers: [auth, route]
checker: login-test-4, login-test-5, reviewer
checkerKind: harness
where: 'spec §7c AUTH-POTATO, "Local verification does not see revocation"'
service: potato
---
Protected backend routes verify the RS256 access token with the JWKS (issuer and expiry). Where revocation matters (admin actions, deactivated users), call `/auth/userinfo` instead.

---
id: AUTH-06
layers: [auth]
checker: login-test-6
checkerKind: harness
where: 'spec §7c AUTH-POTATO, "Refresh token rotation"'
service: potato
---
Store the newest refresh token after every refresh; never reuse an old one.

---
id: AUTH-07
layers: [auth]
checker: login-test-7
checkerKind: harness
where: 'spec §7c AUTH-POTATO, "Client-side cleanup"'
service: potato
---
Logout calls `POST /auth/logout` with the refresh token, then clears every token the app stored.

---
id: AUTH-08
layers: [auth, service]
checker: reviewer
checkerKind: reviewer
where: 'spec §7c AUTH-POTATO, "Client Credentials Grant"'
service: potato
---
Server-to-server calls with no user use the `client_credentials` grant, not a user's token.

---
id: AUTH-09
layers: [auth]
checker: potato-check
checkerKind: gate
where: 'spec §7c AUTH-POTATO, "Non-Production: instant credentials"'
service: potato
---
Dev, test and the factory's preview use a **non-production** Potato app. Production apps send `X-Potato-Origin` (or the browser `Origin`) matching an Authorised URL.
