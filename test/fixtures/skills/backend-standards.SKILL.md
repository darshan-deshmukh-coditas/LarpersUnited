---
name: backend-standards
description: >
  Trimmed copy of the Codisoc backend standards, for the rule card generator's tests.
---

# Codisoc Backend Standards

Architecture: **modular monolith**.

## Step 0 — Intake (always, before anything else)

Use **AskUserQuestion** to ask, in one call:

1. **Change type** — `feature` | `enhancement` | `bugfix`.

## Step 2 — PLAN and TASKS files (tiered by change type)

- Write the PLAN **before** writing code and show the user its key decisions.

## Step 3 — Request pipeline (every endpoint)

```
request -> authenticate -> validate -> route handler -> service -> repo -> schema
```

### Layer rules

| Layer | File | Must | Must not |
| --- | --- | --- | --- |
| Route | `<module>.routes.ts` | `validate()`, exactly one service call | Business rules, repo/schema imports |
| Repo | `<module>.repo.ts` | Thin wrappers over its **own** module's models | Business validation; open transactions |

Public routes (`{ is_protected: false }`) need an explicit reason in the PLAN.

## Step 4 — Cross-module rule (modular monolith boundary)

**A module talks to another module only through that module's service.**

- ✅ `auditService` → `userService.getUserById()`
- ❌ `auditService` → `userRepo.findOne()`
- If the other service lacks the function you need, add it to **that** service.

## Step 6 — Database changes

- Every model/column/index change gets a timestamped migration in `migrations/` with a working `down()`. Never `sequelize.sync()`.
- New or changed relationships go in `src/database/associations.ts` only.
