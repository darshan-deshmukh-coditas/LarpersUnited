# Run view Overview / Details / Report tabs (A11, A12)

## Done
- dashboard/src/run/shared.tsx: useJson, stepState (halted run's current/active stage = Failed), StateBadge, KeyValueTable/Value (no JSON), DataTable.
- dashboard/src/run/Overview.tsx: latest question, problem, steps, criteria, cards summary, cost/time/calls.
- dashboard/src/run/Details.tsx: stations timeline + durations, model calls (usage.byModel), last gate per card, files changed (/api/output).
- dashboard/src/run/Report.tsx: RUN_REPORT.md + SPEC.md via existing safe Markdown.tsx, Tailwind prose styles.
- App.tsx: tabs mount new components (no `.legacy`), new "report" tab, Report button -> report tab; `events` state now write-only.

## Build status
- tsc --noEmit: pass. npm run build: pass.

## Left
- Run App.test.tsx to see if old SimpleView/DetailedView assertions break.
