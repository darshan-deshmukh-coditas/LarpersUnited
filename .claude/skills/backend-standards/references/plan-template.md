# <MODULE> — <Part title>: Implementation Plan

**Change type:** feature | enhancement
**Module:** `<module>`  ·  **Date:** YYYY-MM-DD  ·  **Author:** <name>

One-paragraph summary of what this delivers and why.

References:

- **Spec:** `specifications/<file>.md` §…
- **Design / PRD / BDD:** links or paths, if any
- **Code:** files this touches

---

## 1. Where things stand

What exists today that this builds on; what's missing.

## 2. Decisions

Numbered list of product/technical decisions, each with a one-line reason. Note anything decided with the user and the date.

## 3. API

| Method | Path | Permission | Request (Zod) | Response | Status codes |
| ------ | ---- | ---------- | ------------- | -------- | ------------ |

Mark any public route (`is_protected: false`) and why.

## 4. Service logic

Per service function: inputs (DTO), steps, rules, `AppError`s thrown, state transitions.

Cross-module calls (service → service only):

| From | To | Function | New? |
| ---- | -- | -------- | ---- |

## 5. Transactions & side effects

Which operations run in one transaction, who opens it, which other services receive it, what runs in `afterCommit`.

## 6. Data model

Tables/columns/indexes added or changed, migration file names, associations, and any data backfill + rollback.

## 7. Permissions

Existing permission reused, or new key(s) + roles granted + seeders.

## 8. Spec & docs updates

Which spec sections and `.docs.ts` entries change.

## 9. Tests

Route / service / repo test cases to add.

## 10. Out of scope / follow-ups

Things deliberately not done (including legacy cross-module violations noticed).
