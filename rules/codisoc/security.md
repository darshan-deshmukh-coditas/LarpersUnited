# Codisoc pack: security

<!-- Hand-written from spec §7e. Applies only when the target is a Codisoc repo (apps/backend + apps/frontend); the checkers are in rules/codisoc/checkers/. -->

---
id: CS-BOLA-01
layers: [route, service]
checker: 'codisoc/bola, reviewer'
checkerKind: test
where: 'OWASP API #1; the permission chain does not cover it'
---
Object-level authorization on every `:id` route: user B must not read or change user A's object. Check ownership in the service, not only the permission.

---
id: CS-ZOD-01
layers: [route]
checker: 'codisoc/zod-strict'
checkerKind: semgrep
where: 'OWASP API (mass assignment, excessive exposure)'
---
Zod request schemas end in `.strict()`. Responses use an attribute allowlist, never a whole model: no `password` or `token` keys.

---
id: CS-LIMITS-01
layers: [route]
checker: 'codisoc/limits'
checkerKind: test
where: 'OWASP API (unrestricted resource consumption)'
---
List endpoints cap the page size (a `limit` over the maximum gets 400), request bodies have a size limit (413), and auth routes are rate limited (429).

---
id: CS-HEADERS-01
layers: [route]
checker: 'codisoc/headers'
checkerKind: test
where: 'OWASP API (security misconfiguration)'
---
The app uses `helmet()`, sends no `x-powered-by`, and never returns a stack trace in an error.

---
id: CS-SQL-01
layers: [repo]
checker: 'codisoc/raw-sql'
checkerKind: semgrep
where: 'SQL injection; semgrep p/expressjs'
---
Raw SQL only with `replacements` or `bind`, never built from strings, and only inside a repo.
