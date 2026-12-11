<!-- vendored from .claude/skills/backend-standards/SKILL.md; sha256: b9ccc2a784cc7ceee14e05913340a5144d6776f906a077e0495bc9d60c1bda62 -->
---
name: backend-standards
description: >
  Codisoc backend standards for apps/backend (Node + Express + Sequelize modular monolith).
  Use whenever creating or changing an API, endpoint, service, repo, schema/model, migration,
  permission, or feature module in apps/backend — including bugfixes and enhancements. Enforces
  the change-type intake (feature / enhancement / bugfix), PLAN + TASKS files in
  apps/backend/plans/<module>/, the auth -> validate -> route -> service -> repo -> schema
  pipeline, service-to-service-only cross-module calls, transaction propagation, migrations,
  permission chain, spec updates, and the test/lint done gate.
---

# Codisoc Backend Standards

Architecture: **modular monolith**. Each feature module in `apps/backend/src/feature-modules/<module>/` owns its routes, service, repo, schema, types, constants, docs and tests. Modules talk to each other only through services.

Paths below are relative to `apps/backend/` unless they start with the repo root (`codisoc/`).

---

## Step 0 — Intake (always, before anything else)

Use **AskUserQuestion** to ask, in one call:

1. **Change type** — `feature` | `enhancement` | `bugfix`.
2. **Module** — the feature-module folder name (e.g. `audit`, `control`, `evidence`). Offer the likely ones from the request.
3. **Part name** — a short UPPER_SNAKE name for this piece of work (e.g. `CAP_FLOW`, `FINDING_REGISTER`). Suggest one.

Skip a question only if the user already answered it unambiguously in their message.

## Step 1 — Read context

- The module spec in `specifications/` — prefer `<mN>-<module>.as-built.md` when it exists (it is verified against code); otherwise the document-derived spec. See `specifications/AS-BUILT-SPECS.md`.
- Existing plans in `plans/<module>/` (and legacy flat files in `plans/*.md`).
- The module's current code, and `feature-modules/document/` as the reference implementation.

## Step 2 — PLAN and TASKS files (tiered by change type)

Location: `plans/<module>/<MODULE>_<PART>_PLAN.md` and `plans/<module>/<MODULE>_<PART>_TASKS.md`
Example: `plans/audit/AUDIT_CAP_FLOW_PLAN.md`, `plans/audit/AUDIT_CAP_FLOW_TASKS.md`.

| Change type     | PLAN                                                         | TASKS                         | Spec update                   |
| --------------- | ------------------------------------------------------------ | ----------------------------- | ----------------------------- |
| **feature**     | Required — full template                                     | Required                      | Required                      |
| **enhancement** | Required — new file, or append a dated section to the existing plan for that part | Required | Required                      |
| **bugfix**      | Not required                                                 | Required (short: root cause, fix, regression test) | Only if observable behaviour changes |

- Templates: [references/plan-template.md](references/plan-template.md), [references/tasks-template.md](references/tasks-template.md).
- Write the PLAN **before** writing code and show the user its key decisions. Tick TASKS checkboxes as work completes; record test/lint results at the end.
- Do not move or rewrite legacy plans in `plans/*.md`.

## Step 3 — Request pipeline (every endpoint)

```
request
  -> authenticate          CustomRouter { is_protected: true }      (authorizeToken)
  -> authorize             { has_Permission: [PERMISSIONS.X] }      (hasPermission)
  -> validate              validate(ZSchema) from utility/validate.ts
  -> route handler         one service call, ResponseWrapper, next(e) — NO logic
  -> service               all business logic, orchestration, AppError
  -> repo                  only place that touches Sequelize models
  -> schema                Sequelize model definition
```

### Layer rules

| Layer | File | Must | Must not |
| --- | --- | --- | --- |
| Route | `<module>.routes.ts` | `validate()`, exactly one service call, `res.status(HttpStatusCodes.X).send(new ResponseWrapper(result))`, `catch (e) { next(e) }`. Read validated query via `req.parsedQuery`, user via `req.payload` | Business rules, repo/schema imports, multiple service calls, manual `authenticateToken` |
| Service | `<module>.service.ts` | All use-case logic; take typed DTOs (Zod `infer`); throw `AppError(ERROR_CODES.*, MESSAGE)`; export a default object of public functions; keep helpers unexported | Accept `req`/`res`; call another module's repo or schema |
| Repo | `<module>.repo.ts` | Thin wrappers over its **own** module's models; accept Sequelize options (incl. `transaction`) and pass them through | Business validation; open transactions; call services |
| Schema | `<module>.schema.ts` | Sequelize model definition matching the migration | Associations (those go in `src/database/associations.ts`) |
| Types | `<module>.type.ts` | Zod request schemas as `z.object({ body / query / params })` + inferred DTOs | Runtime logic |
| Constants | `<module>.constants.ts` | Enums, error/log/success message strings | Functions, re-exports from `utility/` |
| Docs | `<module>.docs.ts` | OpenAPI registration for new/changed endpoints | — |

Route handler shape (~10 lines):

```ts
router.post(
  '/resource',
  [
    validate(ZCreateResourceRequest),
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const result = await resourceService.createResource({ ...req.body, createdBy: req.payload!.id });
        res.status(HttpStatusCodes.CREATED).send(new ResponseWrapper(result));
      } catch (e) {
        next(e);
      }
    },
  ],
  { is_protected: true, has_Permission: [PERMISSIONS.CREATE_RESOURCE] }
);
```

Public routes (`{ is_protected: false }`) need an explicit reason in the PLAN.

## Step 4 — Cross-module rule (modular monolith boundary)

**A module talks to another module only through that module's service.**

- ✅ `auditService` → `userService.getUserById()`
- ❌ `auditService` → `userRepo.findOne()` / `UserSchema.findAll()`
- ✅ A repo may reference another module's model **only inside a Sequelize `include`** for a join in its own query.
- If the other service lacks the function you need, add it to **that** service (and its repo) — that counts as in-scope for the task.

Legacy code has ~20 existing violations (e.g. `audit.service.ts` imports `userRepo`, `controlRepo`, `UserSchema`). Enforce the rule on **new or changed code only**. If you touch a file that has violations, list them under "Follow-ups" in TASKS — don't refactor them unless asked.

## Step 5 — Transactions

Pass the transaction explicitly through every layer. No CLS, no implicit propagation.

- Any service operation with **2+ writes** (in one or several modules) runs in one `sequelize.transaction(async (transaction) => { ... })` (import `sequelize` from `connections/pg.connection`). The **orchestrating service** opens it.
- Every repo write/read used inside a transaction receives `{ transaction }` in its Sequelize options.
- Every **service function that writes** accepts an optional last arg `opts: { transaction?: Transaction } = {}` and forwards it to its repo calls, so a caller in another module can include it in its transaction:

  ```ts
  // task.service.ts
  const createTask = async (dto: CreateTaskDto, opts: { transaction?: Transaction } = {}) =>
    taskRepo.create(dto, { transaction: opts.transaction });

  // audit-finding.service.ts (orchestrator)
  await sequelize.transaction(async (transaction) => {
    const finding = await auditRepo.createFinding(dto, { transaction });
    await taskService.createTask({ findingId: finding.id, ... }, { transaction });
    transaction.afterCommit(() => notificationService.notifyOwners(finding.id));
  });
  ```

- If a writing service function does **2+ writes itself** and can also be called standalone, join-or-open:
  `return opts.transaction ? run(opts.transaction) : sequelize.transaction(run);`
- Repos never open transactions.
- Side effects that can't roll back (email, notifications, S3/file moves, external HTTP) run in `transaction.afterCommit(...)` or before the transaction opens — never mid-transaction.

## Step 6 — Database changes

- Every model/column/index change gets a timestamped migration in `migrations/` (`YYYYMMDDHHMMSS-<verb>-<what>.js`) with a working `down()`. Never `sequelize.sync()`.
- `<module>.schema.ts` must match the migration exactly.
- New or changed relationships go in `src/database/associations.ts` only.
- If existing data must be moved/backfilled, the PLAN describes the backfill and rollback.
- A schema-migration drift test fails when `<module>.schema.ts` and the migrations disagree on a column, type or index.
- A migration change must pass a round trip on a clean database: `migrate`, then `undo:all`, then `migrate` again.

## Step 7 — Permissions (full chain)

When an endpoint needs a **new** permission:

1. Add the key to the module's `M<N>_PERMISSIONS` in `src/feature-modules/permission/permission.constants.ts`.
2. Mirror it in `codisoc/apps/frontend/src/config/permissions.ts` (must match 1:1).
3. Add seeders: `seeders/<ts>-seed-m<N>-<what>-permissions.js` (the key) and `seeders/<ts>-seed-m<N>-<what>-role-permissions.js` (role grants — confirm which roles with the user).
4. Use it on the route via `has_Permission: [PERMISSIONS.X]`.
5. Run the `permissions-mapping-sync` skill to update `codisoc/docs/development/PERMISSION_MAPPING.md`.

Prefer reusing an existing permission when one fits; state which in the PLAN.

## Step 8 — Conventions

- **Responses:** always `new ResponseWrapper(data)` with the right `HttpStatusCodes` (201 for create).
- **Errors:** services throw `AppError(ERROR_CODES.*, MESSAGE)` from `common/errors`; never return error objects; routes only `next(e)`.
- **Messages:** error/log/success strings live in `<module>.constants.ts` — no inline string literals in services.
- **Pagination:** list endpoints use `utility/pagination.util.ts` — `createPaginationQuery([...allowedSortColumns])` for the Zod query, `toSequelizeOptions` in the service/repo, `toPaginatedResult` for the response shape (`{ page, limit, sortOrder, searchText }` in; `PaginatedResult<T>` out). Escape search text with `escapeLikePattern`.
- **Utilities:** import directly from `src/utility/` (`validate`, `logger`, `encryption.util`, `raw-query.util`, …). Raw SQL only inside repos.

## Step 9 — Spec update

On every change, check and update:

- **`specifications/<module spec>.md`** — endpoints, request/response shapes, business rules, state machines, tables. Prefer the `.as-built.md` file when one exists. If the module has no spec, say so and ask whether to create one.
- **`<module>.docs.ts`** — when an endpoint is added or its request/response contract changes.

Bugfix: update the spec only if observable behaviour changed; note "spec unchanged — internal fix" in TASKS otherwise.

## Step 10 — Definition of done

Not done until all are true (record results in TASKS):

- [ ] Tests for every touched layer:
  - `<module>.routes.test.ts` — Supertest: 401 (no token), 403 (missing permission), 400 (validation), 2xx happy path, service error → status.
  - `<module>.service.test.ts` — every branch and every `AppError`; repos and other services mocked with `vi.mock()`.
  - `<module>.repo.test.ts` — query options incl. `transaction` passthrough.
- [ ] Bugfix: a regression test that fails before the fix and passes after.
- [ ] From repo root: `npm run test:be` passes.
- [ ] When a migration changed: the schema-migration drift test and the `migrate` -> `undo:all` -> `migrate` round trip pass.
- [ ] `npm run lint` and `npm run typecheck` pass.
- [ ] Spec (and `.docs.ts` if needed) updated; TASKS fully ticked.

## Scope discipline

Build only what was asked. Don't change existing endpoints, services, tests or spec sections beyond what the task needs — put possible improvements under "Follow-ups" in TASKS and mention them in the summary.
