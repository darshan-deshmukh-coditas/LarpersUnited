# coder-context agent notes

## Done
- Fix 1 (coder sees criteria text + API contract): src/context/index.ts `specContext(runDir)` reads <runDir>/SPEC.md lazily in the pack hook (parseSpecMd), passes criteria (id -> text) and routes; src/context/packer.ts adds `ApiRoute`, `PackOptions.routes`, and an "API contract (build exactly these routes):" block in cardText. line.ts untouched.
- Fix 2 (sealed tests not coupled to module data): src/agents/test-author/station.ts `isExportedData` drops exported data (`export const X: T[] = [`, `= {`, `new Map`, literals) from publicContracts; functions/classes/types/app objects stay. prompt.md rule 7 added.
- Tests added: packer.test.ts (route block, installPacker lazy SPEC.md, missing SPEC.md), station.test.ts (isExportedData cases, prompt rule; publicContracts no longer lists ITEMS).
- tsc --noEmit: no errors in touched files.

## Left
- Nothing. vitest packer.test.ts + station.test.ts: 29/29 pass. Not committed.
