# M01 Core runtime: PLAN

## Goal

Build the parts every station shares:
- the typed shapes that agents hand to each other;
- the run folder that holds the trail;
- the event log the status reporter and dashboard read;
- the resumable `state.json`;
- the station interface;
- secret masking;
- the CLI shell.

After M01, a station is "a function that reads files and writes files and events". Nothing passes through chat.

## Spec references

- §1 idea 5 (trust the diff: typed envelopes)
- §2 "Every envelope records `agent`, `model`, `card`, `why` and `evidence`" [S10]
- §3 "Handoffs are files"; "Tool output is truncated … masks secrets"
- §6 Event log (SQLite WAL, read-only consumers)
- §0 rules table, the rows "Hands off" (CLI has only `run`, `status`, `answer`, `resume`) and "Leave a trail"

## Depends on

M00

## Scope

**In**
- **`src/core/schemas.ts`:** Zod schemas and the inferred types `Envelope`, `Card`, `RunState`, `FactoryEvent`, `Question`, `StationName`, as listed in the plans README.
- **`src/core/run-store.ts`:** creates and opens `<target>/.factory/runs/<runId>/`. It reads and writes `state.json` atomically (write to a temp file, then rename), and it writes envelopes, cards and logs as files.
- **`src/status/events.ts`:** an SQLite event log (`events.db`, WAL mode), with `append(event)` and read-only `tail(n)` / `since(ts)` / `countBy(type)`.
- **`src/core/station.ts`:** the `Station` interface, `RunContext` (run store, events, config, clock) and `StationResult`.
- **`src/orchestrator/state-machine.ts` (skeleton):** runs a list of stations in order and persists the current station before and after each one. On restart it continues from the persisted station. M14 fills in the real list.
- **`src/context/truncate.ts`:** keeps the head and the last 40 lines and returns a handle for the full output. It also masks secrets: every value in `.env`, plus the patterns for bearer tokens, `refresh_token`, `client_secret` and npm `_authToken`.
- **`src/core/config.ts`:** loads `.env` and the factory config, and validates them with Zod.
- **`src/cli.ts`:** the commands `run <target> --problem <file>`, `status [runId]`, `answer <questionId> "<text>"` and `resume <runId>`. In M01, `run` and `resume` drive the skeleton state machine with no-op stations. There is no command that edits code.

**Out**
- Real stations (M03 onward). Model calls (M02). Status formatting (M13).

## Design

```ts
// src/core/schemas.ts (shape only; Zod source is the truth)
StationName = "understand" | "specify" | "plan" | "build" | "test" | "review" | "deploy" | "watch"
Envelope = { agent: string; model: string; station: StationName; cardId?: string;
             status: "done" | "failed" | "blocked"; why: string /* 1–2 sentences */;
             evidence: { files: string[]; testOutput?: string; citations?: { file: string; line: number }[] };
             payload: unknown }
Card = { id; title; kind: "build" | "fix" | "setup"; criteria: string[] /* criterion IDs from SPEC.md */;
         layers: string[]; allowedFiles: string[]; targetSymbols: string[]; nearestPattern?: string;
         sunsetComponents?: string[]; ruleIds: string[]; testCommand: string; dependsOn: string[];
         priority: number; contextTier: "S" | "M" | "L" }
RunState = { runId; target; startedAt; station: StationName | "done";
             cards: Record<string, { status: "queued" | "building" | "review" | "committed" | "parked";
                                     attempts: number; startCommit?: string; model?: string; parkedReason?: string }>;
             gates: Record<string, { ok: boolean; at: string; log?: string }>;
             questions: Question[]; clock: { windowMinutes?: number; startedAt: string } }
FactoryEvent = { ts: string; runId: string; station: StationName; cardId?: string; type: string; data: unknown }
```

- **Envelope validation** happens at the boundary: `parseEnvelope(raw)` either returns a typed value or throws `EnvelopeError` with the Zod issues. M02 uses those issues for its one repair retry.
- **The `why` field** is required and must be 1–300 characters. This is how "who did what, and why" gets enforced [S10].
- **The events table:** `events(id INTEGER PK, ts TEXT, run_id TEXT, station TEXT, card_id TEXT, type TEXT, data TEXT)` with an index on `(run_id, ts)`.
- **Library choice:** `better-sqlite3`. It is synchronous and simple, and WAL lets the reporter and dashboard read while the orchestrator writes.

## Decisions made while building

- **Required env vars are per caller.** Every var in `.env.example` is optional in the schema. `loadConfig({ require: [...] })` names what a caller needs, and the error lists every missing one. A missing secret then stops only the station that needs it (§5, case c), and the M01 no-op run needs none.
- **Finding a run.** `factory run` records `runId → target` in `<factory>/var/runs.json`. `status` (latest run when no id is given), `answer` (searches runs newest first for the question id) and `resume` look runs up there. Each takes `--target <path>` to skip the index. This adds options, not commands.
- **`RunState.completed`** lists the stations that have ended. Resume skips them; `station` is the one running now, or the one that failed.

## Done when

- A no-op run creates the run folder, `state.json` and `events.db`, and walks every station name in order.
- Killing that run mid-way and calling `factory resume <runId>` finishes from the persisted station.
- An envelope missing `why`, `agent` or `model` is rejected.
- No secret from `.env` appears in any log the factory writes.

## Risks

- **Native module.** `better-sqlite3` needs a prebuilt binary for Node 22 on Windows. If it fails, fall back to `node:sqlite` (Node 22.5+).

## Fallback when a service is off

`factory.config.yaml` gains `services.potato` (`auto|stub|off`) and `services.sunset` (`auto|on|off`). `src/core/services.ts` exports `resolveServices(config)` → `{ potato: "full"|"stub"|"off", sunset: "on"|"off", missing, notes }`. It is the only reader of these settings; every other module asks it. `notes` go in the run report header. Test: `src/core/services.test.ts` (M01.T16).
