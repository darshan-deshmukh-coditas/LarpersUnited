# Coditas-wide: the briefing rules held in AGENTS.md

<!-- Hand-written from spec §7b [S12]. -->

---
id: TESTS-REQUIRED-01
layers: [any]
checker: tests-required
checkerKind: gate
where: 'spec §7b "Every change has tests" [S12]; AGENTS.md'
---
Every change has tests. A change to source files adds or changes a test file, and a test file's test count never drops below its baseline.

---
id: NO-SECRETS-01
layers: [any]
checker: gitleaks
checkerKind: gate
where: 'spec §7b "No passwords or keys in code" [S12]; AGENTS.md'
---
No passwords, tokens or keys in code, config or tests. Read them from the environment and list their names in `.env.example`.
