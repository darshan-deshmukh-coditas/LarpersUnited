# Coditas-wide: Every button does something (JOURNEYS)

<!-- Hand-written from spec §7b [S9]. -->

## Key journeys

The release smoke test runs these journeys when the target provides them. Each file exports a default harness journey or an async journey function.

- `journeys/login.spec.ts` exercises the application's sign-in flow.
- `journeys/primary-flow.spec.ts` exercises the main task a user completes in the application.

Projects can list additional paths in `release.journeys`.

## Rule

---
id: JOURNEY-01
layers: [page, form, overlay, table]
checker: crawler, console
checkerKind: harness
where: 'spec §7b "Every button does something" [S9]'
---
On each new or changed page, every button and link does something: no dead clicks, no console errors, no 5xx responses.
