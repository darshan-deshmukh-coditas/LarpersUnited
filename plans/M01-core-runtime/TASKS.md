# M01 Core runtime: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M01.01 Schemas
- [x] Status
  - Note: Zod 4. `RunState` also has `completed: StationName[]` (stations that ended), which resume uses to skip them. `Question` is `{ id, station, cardId?, reason: spec-conflict | ladder-exhausted | missing-secret, text, askedAt, answer?, answeredAt? }` (§5 cases a–c). `parseEnvelope` also accepts a JSON string; bad JSON is an `EnvelopeError` too.
- **Files:** `src/core/schemas.ts`, `src/core/schemas.test.ts`
- **Tests:** M01.T01–T04
- **Steps:**
  1. Write the Zod schemas for `StationName`, `Envelope`, `Card`, `RunState`, `FactoryEvent` and `Question`, and export the inferred types.
  2. Add `parseEnvelope` and `EnvelopeError`, which carries the Zod issues.
- **Done when:** M01.T01–T04 pass.

### M01.02 Config loader
- [x] Status
  - Note: Every env var is optional in the schema (an empty value counts as unset). `loadConfig({ require })` takes the vars a caller needs and names every missing one, so a missing secret stops only the station that needs it (decided with the user). The process env wins over `.env`. `factory.config.yaml` is optional: strict Zod with defaults (`card.maxAttempts` 5, `maxMinutes` 20, `maxTokens` 200000, `queue.parallel` 2, every cut flag on), and an unknown key is an error. `config()`/`setConfig()` hold the process-wide config; `secretValues()` returns every non-empty `.env` value.
- **Files:** `src/core/config.ts`, `src/core/config.test.ts`
- **Tests:** M01.T15
- **Steps:**
  1. Load `.env` with `dotenv`.
  2. Validate it with Zod, with required and optional vars per `.env.example`.
  3. Expose `secretValues()` for the masker.
- **Done when:** M01.T15 passes.

### M01.03 Truncate and mask
- [x] Status
  - Note: `truncate(text, { dir, head = 20, tail = 40 })` masks first, then cuts; `dir` is the run's `logs/` folder, so the full text goes to `logs/full/<handle>.txt`. The handle is 16 hex chars of the text's SHA-256, and `expand(handle, { dir })` refuses anything else. Text that fits is returned whole with no handle. `mask` skips values under 4 characters, masks longer values first, and also covers `access_token` and `id_token`.
- **Files:** `src/context/truncate.ts`, `src/context/truncate.test.ts`
- **Tests:** M01.T08, M01.T09
- **Steps:**
  1. Write `truncate(text, { head, tail: 40 })`, which returns `{ text, handle }`. The full text is stored under `logs/full/<handle>.txt`.
  2. Write `mask(text)`, which uses `config.secretValues()` plus the regex list.
- **Done when:** M01.T08 and M01.T09 pass.

### M01.04 Run store
- [x] Status
  - Note: `RunStore.create/open` are synchronous. Run ids are `YYYYMMDD-HHMMSS-<6 hex>` (UTC). `saveState` validates, writes `state.json.<pid>.<rand>.tmp`, fsyncs, then renames, retrying briefly on Windows `EPERM`/`EBUSY`; a `beforeRename` hook simulates the crash for T06. Envelopes are `envelopes/<seq>-<station>-<agent>[-<cardId>].json`. `writeText` (also used for `PROBLEM.md`) refuses `..` and other unsafe segments. The exclude file is found with `git rev-parse --git-path info/exclude`, so worktrees work; outside git it does nothing.
- **Files:** `src/core/run-store.ts`, `src/core/run-store.test.ts`
- **Tests:** M01.T05, M01.T06
- **Steps:**
  1. Write `create(target)` and `open(target, runId)`.
  2. Write `loadState()` and `saveState()`. Saving writes to a temp file, fsyncs, then renames.
  3. Write `writeEnvelope`, `writeCard` and `writeLog`. All text passes through `mask`.
  4. Make sure `.factory/` is in the target's `.git/info/exclude`.
- **Done when:** M01.T05 and M01.T06 pass.

### M01.05 Event log
- [x] Status
  - Note: `better-sqlite3` 13.2 installed from a prebuilt binary on Windows + Node 24, so no `node:sqlite` fallback. `EventLog.open(file)` is the writer (WAL, `synchronous=NORMAL`, `busy_timeout=5000`); `openReadOnly(file)` returns an `EventReader` with `tail(n)`, `since(ts)` and `countBy(column)`, where the column is `type` (default), `station` or `cardId`. `append` validates against `FactoryEventSchema`, stores `ts` as UTC ISO so text order is time order, and masks every string in `data`, keys included, so the stored JSON stays valid.
- **Files:** `src/status/events.ts`, `src/status/events.test.ts`
- **Tests:** M01.T07, M01.T10
- **Steps:**
  1. Open `events.db` with `better-sqlite3` in WAL mode and create the table and index.
  2. Write `append`, which masks `data`.
  3. Write `openReadOnly(path)`, with `tail`, `since` and `countBy`.
  4. If the native module won't install on Windows, switch to `node:sqlite` and note it here.
- **Done when:** M01.T07 and M01.T10 pass.

### M01.06 Station interface and state machine skeleton
- [x] Status
  - Note: `RunContext` is `{ store, events, config, clock }`. Before a station runs, `state.station` is set to it; when it succeeds it is added to `state.completed`, and resume skips completed stations. A failed station stops the pipeline (`{ status: "failed", station, note }`) and stays current. A thrown error emits `station.error` and is rethrown, which is how T12 simulates a kill. `next` jumps back and re-runs that station and the ones after it, with a 100-step guard. Events: `run.start` or `run.resume`, `station.start`, `station.end` (`{ ok, ms, note? }`), `run.done`. The no-op stations are in `src/orchestrator/stations.ts`.
- **Files:** `src/core/station.ts`, `src/orchestrator/state-machine.ts`, `src/orchestrator/state-machine.test.ts`
- **Tests:** M01.T11, M01.T12
- **Steps:**
  1. Define `Station`, `RunContext` and `StationResult` (`{ ok, next?: StationName, note? }`).
  2. Write `runPipeline(ctx, stations)`, which persists the station, emits `station.start` and `station.end` events, and on resume skips stations that already ended.
- **Done when:** M01.T11 and M01.T12 pass.

### M01.07 CLI shell
- [x] Status
  - Note: `main(argv, deps)` returns the exit code, and `buildProgram(deps)` builds the `commander` program (implicit `help` command off, so `factory help` exits 1 like any other unknown command; `--help` still works). `run` checks the target and problem file, copies the problem to `PROBLEM.md`, records the run in `var/runs.json` (`src/core/run-index.ts`) and drives the no-op stations. A failed station makes `run`/`resume` exit 1. `status`, `answer` and `resume` find the run through the index or `--target` (decided with the user; spec §8 and the plans README updated). T14 runs the CLI in-process; the built `dist/cli.js` was also run by hand against a temp repo.
- **Files:** `src/cli.ts`, `src/cli.test.ts`, the `bin` entry in `package.json`
- **Tests:** M01.T13, M01.T14
- **Steps:**
  1. Use `commander` with exactly four commands.
  2. `run` creates a run and drives `runPipeline` with no-op stations.
  3. `resume` opens the existing run.
  4. `status` prints `state.json` raw. M13 replaces it with the status block.
  5. `answer` appends the answer to `questions` in `state.json` and emits a `question.answered` event.
- **Done when:** M01.T13 and M01.T14 pass.

### Fallback notes (services off)

- **M01.11 `resolveServices`** (added after the fact): `services.potato` and `services.sunset` in `factory.config.yaml`, and `src/core/services.ts` with `src/core/services.test.ts` (M01.T16). Done.
