<!-- vendored from .claude/skills/frontend-standards/SKILL.md; sha256: f48102bb845f6400779654fb41ea93a98e3b2254bbb5e383ed08d03ec40b6bef -->
---
name: frontend-standards
description: >
  Codisoc frontend standards for apps/frontend (React 19 + Vite + TypeScript + RTK Query +
  React Router v7 + shadcn/Tailwind v4). Use whenever creating or changing a page, route,
  feature component, modal, form, table, RTK Query endpoint, permission check or test in
  apps/frontend, including bugfixes and enhancements. Enforces the feature-folder layout under
  src/features/<Module>/, the single baseApi with injectEndpoints and tag invalidation, lazy
  routes in App.routes.tsx, RHF + Zod forms through the shared FormField, TanstackTable with a
  columns/Columns.tsx builder and filters stored in the URL, <Can>/useAccessControl permission
  gating, the m4-*/fg-* design tokens and Phosphor icons, building from the design mocks in
  public/design/, and the typecheck/lint/vitest done gate.
---

# Codisoc Frontend Standards

Paths are relative to `apps/frontend/` unless stated. Where this skill and `docs/FE_PROJECT_STRUCTURE.md` disagree, **follow the code**: that doc describes `app/`, `services/baseApi.ts`, `components/common/` and `features/*/api/`, none of which exist.

## Step 0: Intake (always, before anything else)

Use **AskUserQuestion** to ask, in one call:

1. **Change type**: `feature` | `enhancement` | `bugfix`.
2. **Module**: M1 to M9 (offer the likely ones from the request).
3. **Part name**: short UPPER_SNAKE name for the piece of work (suggest one).

Skip a question only if the user already answered it unambiguously.

## Step 1: Read context

- The matching design mock in `public/design/*.html`. Build from it; don't invent layouts.
- The backend plan/contract in `apps/backend/plans/<module>/` (M7 keeps its frontend tasks there) and the module's API docs.
- The nearest existing screen in `src/features/<Module>/` as the pattern to copy.
- For turning a design into code, defer to `ui-reference-implementer` instead of repeating its rules.

## Step 2: Plan and tasks

Write before coding, and show the user the key decisions.

| Change type | PLAN | TASKS |
| --- | --- | --- |
| feature | Required | Required |
| enhancement | Required (new file or dated section) | Required |
| bugfix | Not required | Required (root cause, fix, regression test) |

Location: `apps/backend/plans/<module>/<MODULE>_<PART>_FE_PLAN.md` and `_FE_TASKS.md`. Tick tasks as they complete; record typecheck/lint/test results at the end.

## Step 3: Folder layout

- `features/<Module>/{components,hooks,schemas,services,types,utils,constants.ts}`
- Each screen gets its own subfolder (e.g. `RiskRegister/` with `columns/`).
- Code shared across modules goes in `src/components/` and `src/components/table/`.
- `components/ui` is shadcn-managed: don't hand-edit.

## Step 4: API layer

- Always `baseApi.injectEndpoints` from `@/store/baseApi`. Never call `createApi` again.
- Add any new tag to `API_TAG_TYPES`; use tag invalidation for cache updates.
- Use `axiosBaseQuery`, the `ApiResponse<T>` wrapper and `getAxiosErrorMessage`.
- A 403 already shows a global toast; don't duplicate it.
- In components call mutations with `.unwrap()` and show success/error with `toast` (sonner).

## Step 5: Routing

- Add routes in `routes/App.routes.tsx` with the `page(() => import(...))` lazy helper.
- Place them inside the authenticated `AccessProvider` + `AppLayout` tree with `RouteErrorBoundary`.
- Sub-tabs are child routes with an index `<Navigate>`.

## Step 6: Permissions

- Keys live in `config/permissions.ts` and mirror the backend constants. Keep them in sync.
- Gate UI with `<Can permission | anyPermission | role | module>` or `useAccessControl()`.
- Roles come from `config/role-codes.ts`.

## Step 7: Forms and modals

- `react-hook-form` + `zodResolver`. Schemas in `schemas/*.schema.ts`; types from `z.infer`.
- Wrap fields in `FormField`. On invalid submit, show a toast.
- Modals use the shadcn Dialog structure (`DialogHeader` / `DialogBody` / `DialogFooter`).
- The parent controls `open` / `onOpenChange` / `onSubmit` / `isSaving`.
- Remount with `key` to clear old drafts.
- Unsaved changes: `UnsavedChangesDialog` / `useDiscardGuard`.

## Step 8: Tables and lists

- `TanstackTable` with a `buildXColumns()` returning `ColumnDef[]`.
- Use `SearchBar` + `useDebounce`, `FilterPillTabs`, `FiltersDrawer`, `PaginationFooter`, `TableShimmer`.
- Filters, page and sort live in `useSearchParams`.
- Pagination and sorting happen on the server.

## Step 9: Styling

- Tailwind v4 with the `m4-*` / `fg-*` tokens from `styles/colors.css` and `cn()`.
- Prefer shared components: `PageHeader`, `StatStrip`, `StatusBadge` (tone maps in `constants.ts`), `SegmentedTabs`, `ActionMenu`, `ConfirmationModal`.
- Icons: Phosphor (used far more than lucide in the codebase).

## Step 10: State

- RTK Query holds server state; local state stays in `useState`.
- One Redux slice exists (`userManagement`). Don't add slices without a real reason.

## Step 11: Code style

- Prettier: single quotes, 100-character lines.
- Use the `@/` alias and `I*Request` / `I*Response` type names.
- Comments explain *why*, citing the backend contract or design mock.

## Step 12: Tests

- `*.test.tsx` next to each component; Vitest + Testing Library.
- Mock RTK hooks with `vi.mock`.
- Add `ResizeObserver` / pointer-capture polyfills for Radix.
- MSW is set up in `__tests__/mocks`.

## Done gate

Run and report results for:

```
npm run typecheck
npm run lint
npx prettier --check <files you touched>
npx vitest run <files you touched>
```

Do not call the work finished until all four pass. Record results in the TASKS file.
