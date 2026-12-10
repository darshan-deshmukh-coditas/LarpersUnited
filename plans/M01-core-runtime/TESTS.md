# M01 Core runtime: TESTS

| ID | Asserts | Level | File |
|---|---|---|---|
| M01.T01 | `parseEnvelope` accepts a full valid envelope and returns the typed value | unit | `src/core/schemas.test.ts` |
| M01.T02 | `parseEnvelope` rejects an envelope missing `why`, `agent` or `model` (one case each), and the error lists the missing path | unit | `src/core/schemas.test.ts` |
| M01.T03 | `why` longer than 300 characters or empty is rejected | unit | `src/core/schemas.test.ts` |
| M01.T04 | `Card` rejects an empty `allowedFiles` or `criteria` list, and a `contextTier` outside S/M/L | unit | `src/core/schemas.test.ts` |
| M01.T05 | `RunStore.create(target)` makes `<target>/.factory/runs/<runId>/` with `state.json` and the `cards/`, `envelopes/` and `logs/` folders | integration | `src/core/run-store.test.ts` |
| M01.T06 | `saveState` is atomic: a crash simulated between the temp write and the rename leaves the old `state.json` readable and valid | integration | `src/core/run-store.test.ts` |
| M01.T07 | `events.append` then `tail(5)` returns events in order; a second read-only connection sees them while the writer is open (WAL) | integration | `src/status/events.test.ts` |
| M01.T08 | `truncate` keeps the head and the last 40 lines, inserts a `[… N lines …]` marker and returns a handle that `expand(handle)` resolves to the full text | unit | `src/context/truncate.test.ts` |
| M01.T09 | `mask` replaces every `.env` value and the patterns for bearer tokens, `refresh_token=…`, `"client_secret": "…"` and `_authToken=…` with `***` | unit | `src/context/truncate.test.ts` |
| M01.T10 | Event and log writers pass text through `mask` before they write it (a secret in `data` never reaches `events.db`) | integration | `src/status/events.test.ts` |
| M01.T11 | The state machine runs the 8 stations in order and records `station` before and after each one | unit | `src/orchestrator/state-machine.test.ts` |
| M01.T12 | Resume: a run stopped after `plan` continues at `build` and doesn't re-run `understand`, `specify` or `plan` | integration | `src/orchestrator/state-machine.test.ts` |
| M01.T13 | The CLI exposes exactly `run`, `status`, `answer` and `resume`, and any other command exits non-zero | unit | `src/cli.test.ts` |
| M01.T14 | `factory run <sample-app> --problem p.md` with no-op stations exits 0 and leaves `state.json` with `station: "done"` | integration | `src/cli.test.ts` |
| M01.T15 | `config.load()` fails with a clear message that names a required env var missing from `.env` | unit | `src/core/config.test.ts` |
| M01.T16 | `resolveServices`: `auto` follows the credentials in `.env` (none → both off, nothing missing); `stub` keeps the login rule without credentials; `sunset: on` without the account lists the missing vars; an unknown mode is rejected | unit | `src/core/services.test.ts` |
