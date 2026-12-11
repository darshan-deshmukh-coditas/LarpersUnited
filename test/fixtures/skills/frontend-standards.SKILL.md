---
name: frontend-standards
description: >
  Trimmed copy of the Codisoc frontend standards, for the rule card generator's tests.
---

# Codisoc Frontend Standards

Paths are relative to `apps/frontend/` unless stated.

## Step 0: Intake (always, before anything else)

Use **AskUserQuestion** to ask, in one call:

1. **Change type**: `feature` | `enhancement` | `bugfix`.
2. **Module**: M1 to M9.

## Step 1: Read context

- The matching design mock in `public/design/*.html`.

## Step 2: Plan and tasks

Write before coding, and show the user the key decisions.

| Change type | PLAN | TASKS |
| --- | --- | --- |
| feature | Required | Required |

## Step 3: Folder layout

- `features/<Module>/{components,hooks,schemas,services,types,utils,constants.ts}`
- `components/ui` is shadcn-managed: don't hand-edit.

## Step 4: API layer

- Always `baseApi.injectEndpoints` from `@/store/baseApi`. Never call `createApi` again.
- Add any new tag to `API_TAG_TYPES`; use tag invalidation for cache updates.
- In components call mutations with `.unwrap()` and show success/error with `toast` (sonner).

## Step 7: Forms and modals

- `react-hook-form` + `zodResolver`. Schemas in `schemas/*.schema.ts`; types from `z.infer`.
- Modals use the shadcn Dialog structure (`DialogHeader` / `DialogBody` / `DialogFooter`).

## Step 9: Styling

- Tailwind v4 with the `m4-*` / `fg-*` tokens from `styles/colors.css` and `cn()`.

## Step 12: Tests

- `*.test.tsx` next to each component; Vitest + Testing Library.
- Mock RTK hooks with `vi.mock`.

## Done gate

Run and report results for:

```
npm run typecheck
npm run lint
```

Do not call the work finished until both pass.
