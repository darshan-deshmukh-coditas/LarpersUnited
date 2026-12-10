# <MODULE> — <Part title>: Tasks

**Change type:** feature | enhancement | bugfix
**Plan:** `plans/<module>/<MODULE>_<PART>_PLAN.md` (n/a for bugfix)

<!-- Bugfix only: fill these three, then the checklist -->
**Bug:** what is wrong, how to reproduce.
**Root cause:** file:line and why.
**Fix:** what changes.

## Checklist

- [ ] Zod schemas in `<module>.type.ts`
- [ ] Migration(s) + `<module>.schema.ts` + `associations.ts`
- [ ] Repo functions (accept/pass `transaction`)
- [ ] Service functions (logic, `AppError`, messages in constants, transaction propagation)
- [ ] Other modules' service functions added/changed (service-to-service only)
- [ ] Routes (`validate`, one service call, `ResponseWrapper`, `CustomRouter` options)
- [ ] Permissions: constants (BE + FE mirror) + seeders + `permissions-mapping-sync`
- [ ] `<module>.docs.ts` OpenAPI
- [ ] Spec updated: `specifications/<file>.md` §… (or "spec unchanged — internal fix")
- [ ] Tests: routes / service / repo (bugfix: regression test fails before, passes after)
- [ ] `npm run test:be` ✅
- [ ] `npm run lint` ✅ · `npm run typecheck` ✅

Delete rows that don't apply.

## Results

```
test:be:   <passed/failed counts>
lint:      <ok / issues>
typecheck: <ok / issues>
```

## Follow-ups

- Legacy violations noticed (not fixed): …
- Possible improvements outside scope: …
