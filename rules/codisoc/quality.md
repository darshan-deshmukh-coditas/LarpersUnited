# Codisoc pack: code quality and test integrity

<!-- Hand-written from spec §7e. Applies only when the target is a Codisoc repo (apps/backend + apps/frontend); the checkers are in rules/codisoc/checkers/. -->

---
id: CS-PROMISE-01
layers: [service, route, repo, page]
checker: '@typescript-eslint/no-floating-promises, @typescript-eslint/no-misused-promises'
checkerKind: lint
where: '@typescript-eslint/no-floating-promises'
---
No floating promises: `await` them, return them or handle the rejection.

---
id: CS-MODULE-01
layers: [service, repo]
checker: 'codisoc/depcruise'
checkerKind: lint
where: 'backend-standards, cross-module rule'
---
No cross-module repo or schema imports: call the other module's service. Only new violations fail; legacy ones sit in the baseline.

---
id: CS-PERM-01
layers: [auth, route, page]
checker: 'codisoc/permission-keys'
checkerKind: test
where: 'backend-standards step 7; frontend-standards step 6'
---
Backend and frontend permission keys match 1:1: a key added on one side is added on the other.

---
id: CS-FEATURE-01
layers: [page, form, table]
checker: 'import/no-restricted-paths'
checkerKind: lint
where: 'frontend layout; spec §7e'
---
A frontend feature folder does not import another feature's folder: share code through `src/components` or `src/hooks`.

---
id: CS-TAGS-01
layers: [rtk-endpoint]
checker: 'codisoc/rtk-tags'
checkerKind: semgrep
where: 'frontend-standards, API layer'
---
Every RTK Query query has `providesTags` and every mutation has `invalidatesTags`.

---
id: CS-STATES-01
layers: [page, table]
checker: 'codisoc/msw-states'
checkerKind: test
where: 'spec §7d open items and §7e'
---
Every data view has loading, empty and error states, built from Sunset components, each with text of its own.

---
id: CS-SILENCE-01
layers: [any]
checker: 'eslint-comments/no-unlimited-disable, vitest/no-focused-tests, vitest/no-disabled-tests'
checkerKind: lint
where: 'spec §5 guards'
---
Never silence a tool: no unlimited `eslint-disable`, no `it.only`, no `it.skip`, and a test count that does not drop.

---
id: CS-ASSERT-01
layers: [test]
checker: 'vitest/expect-expect'
checkerKind: lint
where: 'spec §7e'
---
Every test asserts something: a test without an `expect` fails.
