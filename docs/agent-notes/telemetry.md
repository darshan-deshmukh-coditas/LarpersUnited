# Telemetry agent notes (verbose log pipeline)

## Done
- src/telemetry/redact.ts: Redactor (env values of secret-looking vars + .env.example names -> [REDACTED:NAME]; token patterns).
- src/telemetry/verbose-log.ts: VerboseLog -> <runDir>/logs/verbose.jsonl, seq, 64 KB per-string cap + truncated flag, rotation at 50 MB (verbose.<n>.jsonl).
- src/telemetry/shipper.ts: LOG_POST_URL shipper, batches 5 s / 200 lines, cursor <runDir>/logs/verbose.cursor, backoff, log-posts.jsonl.
- src/telemetry/index.ts: registry + hook helpers (mirrorEvent, logModelExchange, logCommand, logError, startRunTelemetry).
- Hooks inserted (marked `// telemetry hook`): src/status/events.ts EventLog.append, src/router/router.ts Router.send (ok + fail),
  src/router/opencode.ts runOpenCode, src/gates/exec.ts exec, src/orchestrator/git.ts git, src/orchestrator/state-machine.ts station catch.

## Left
- repo-level mirror logs/runs/<runId>/verbose.jsonl (FACTORY_LOG_DIR, FACTORY_LOG_VERBOSE)
- cli.ts drive(): startRunTelemetry + close; doctor check; .env.example; docs/LOGGING.md; tests; tsc.

## Env vars
LOG_POST_URL, LOG_POST_TOKEN, LOG_POST_FORMAT (json-array|jsonl), FACTORY_LOG_DIR, FACTORY_LOG_VERBOSE, FACTORY_VERBOSE_LOG (0 = off; vitest off unless 1)

## Tests
not run yet
