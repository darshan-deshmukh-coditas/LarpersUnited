# Seeded review fixture (M11.T09)

`diff.patch` adds a route with a hard-coded secret (line 5, a fake value), a `:id` route with no
ownership check (line 9) and a test with no `expect` (test line 6). `security.json` and `tests.json`
are the fake-LLM answers the reviewers replay; each has one finding the evidence filter must drop.
`gitleaks.log` is the gate log the security reviewer reads.
