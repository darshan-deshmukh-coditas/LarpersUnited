# Card panel agent notes (A5, A6, A8)

Status: DONE. Build passes (`npm run build` in dashboard). New tests pass (`npx vitest run src/card`, 9 tests).
`tsc --noEmit` shows one error, in App.tsx (`events` unused), which belongs to another agent.

## Done
- A5: `dashboard/src/card/placeholder.ts` (`isPlaceholderPath`, `isPlaceholderCommand`) + test; red "not a real file/command" badge (`NotReal`) in CardPanel.
- A6: `dashboard/src/card/CardChips.tsx`: AC-n chip opens a shadcn Popover (text, met or not, reason, cards) using `/api/run` criteria fetched by the panel; status chip has a tooltip (CARD_STATUS_TEXT help + parked reason); agent chip scrolls to Model calls. New `components/ui/popover.tsx` (shadcn). Button audit: only Close, which has a handler.
- A8: `dashboard/src/card/CardFacts.tsx` + test: why parked, duration (wall time + model time), tokens in/out, last gate + headline, attempts list (model, rung, notes, outcome, failing gate, start time). Replaced the old "Parked:" line.

## Missing backend fields
- Per-attempt tokens and per-attempt duration/end time (attempts only have startedAt).
- Calls are not tagged by agent/attempt, so the agent chip scrolls to all model calls.
- Criterion text is not in the card payload (fetched from /api/run instead).
