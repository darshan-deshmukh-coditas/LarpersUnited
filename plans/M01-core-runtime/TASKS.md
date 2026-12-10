# M01 Core runtime: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M01.01 Schemas
- [ ] Status
- **Files:** `src/core/schemas.ts`, `src/core/schemas.test.ts`
- **Tests:** M01.T01–T04
- **Steps:**
  1. Write the Zod schemas for `StationName`, `Envelope`, `Card`, `RunState`, `FactoryEvent` and `Question`, and export the inferred types.
  2. Add `parseEnvelope` and `EnvelopeError`, which carries the Zod issues.
- **Done when:** M01.T01–T04 pass.

### M01.02 Config loader
- [ ] Status
- **Files:** `src/core/config.ts`, `src/core/config.test.ts`
- **Tests:** M01.T15
- **Steps:**
  1. Load `.env` with `dotenv`.
  2. Validate it with Zod, with required and optional vars per `.env.example`.
  3. Expose `secretValues()` for the masker.
- **Done when:** M01.T15 passes.

### M01.03 Truncate and mask
- [ ] Status
- **Files:** `src/context/truncate.ts`, `src/context/truncate.test.ts`
- **Tests:** M01.T08, M01.T09
- **Steps:**
  1. Write `truncate(text, { head, tail: 40 })`, which returns `{ text, handle }`. The full text is stored under `logs/full/<handle>.txt`.
  2. Write `mask(text)`, which uses `config.secretValues()` plus the regex list.
- **Done when:** M01.T08 and M01.T09 pass.

### M01.04 Run store
- [ ] Status
- **Files:** `src/core/run-store.ts`, `src/core/run-store.test.ts`
- **Tests:** M01.T05, M01.T06
- **Steps:**
  1. Write `create(target)` and `open(target, runId)`.
  2. Write `loadState()` and `saveState()`. Saving writes to a temp file, fsyncs, then renames.
  3. Write `writeEnvelope`, `writeCard` and `writeLog`. All text passes through `mask`.
  4. Make sure `.factory/` is in the target's `.git/info/exclude`.
- **Done when:** M01.T05 and M01.T06 pass.

### M01.05 Event log
- [ ] Status
- **Files:** `src/status/events.ts`, `src/status/events.test.ts`
- **Tests:** M01.T07, M01.T10
- **Steps:**
  1. Open `events.db` with `better-sqlite3` in WAL mode and create the table and index.
  2. Write `append`, which masks `data`.
  3. Write `openReadOnly(path)`, with `tail`, `since` and `countBy`.
  4. If the native module won't install on Windows, switch to `node:sqlite` and note it here.
- **Done when:** M01.T07 and M01.T10 pass.

### M01.06 Station interface and state machine skeleton
- [ ] Status
- **Files:** `src/core/station.ts`, `src/orchestrator/state-machine.ts`, `src/orchestrator/state-machine.test.ts`
- **Tests:** M01.T11, M01.T12
- **Steps:**
  1. Define `Station`, `RunContext` and `StationResult` (`{ ok, next?: StationName, note? }`).
  2. Write `runPipeline(ctx, stations)`, which persists the station, emits `station.start` and `station.end` events, and on resume skips stations that already ended.
- **Done when:** M01.T11 and M01.T12 pass.

### M01.07 CLI shell
- [ ] Status
- **Files:** `src/cli.ts`, `src/cli.test.ts`, the `bin` entry in `package.json`
- **Tests:** M01.T13, M01.T14
- **Steps:**
  1. Use `commander` with exactly four commands.
  2. `run` creates a run and drives `runPipeline` with no-op stations.
  3. `resume` opens the existing run.
  4. `status` prints `state.json` raw. M13 replaces it with the status block.
  5. `answer` appends the answer to `questions` in `state.json` and emits a `question.answered` event.
- **Done when:** M01.T13 and M01.T14 pass.
