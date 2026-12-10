# M02 Model router: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M02.01 Fake LLM server
- [ ] Status
- **Files:** `test/support/fake-llm.ts`, `test/support/fake-llm.test.ts`
- **Tests:** M02.T19
- **Steps:**
  1. Start a local HTTP server with `POST /v1/chat/completions` in OpenAI shape.
  2. Script replies per model id, including tool calls.
  3. Add fault injection: `429`, `500`, `timeout` and `malformed`.
  4. Record every request so tests can assert on what was sent.
- **Done when:** M02.T19 passes. Every later router test uses this server.

### M02.02 `models.yaml` and loader with the Anthropic guard
- [ ] Status
- **Files:** `models.yaml`, `src/router/models.ts`, `src/router/models.test.ts`
- **Tests:** M02.T01, M02.T02
- **Steps:**
  1. Write the Zod schema for providers, models, pools and rules.
  2. Write the starting roster from §4, and the provider limits from §4 "Budget reality".
  3. Add the allowlist guard that throws `ForbiddenProvider`.
  4. Add a `family(modelId)` lookup.
- **Done when:** M02.T01 and M02.T02 pass.

### M02.03 Budgets
- [ ] Status
- **Files:** `src/router/budgets.ts`, `src/router/budgets.test.ts`
- **Tests:** M02.T03, M02.T04
- **Steps:**
  1. Write token buckets per provider for `rpm`, `rpd` and `tpm`, with an injectable clock.
  2. Add `canSpend(provider, estTokens)` and `spend(provider, tokens)`.
  3. Save to `var/budgets.json` (keyed by date) after each spend.
- **Done when:** M02.T03 and M02.T04 pass.

### M02.04 Capabilities and `pick`
- [ ] Status
- **Files:** `src/router/capabilities.ts`, `src/router/pick.ts`, their tests
- **Tests:** M02.T05–T09
- **Steps:**
  1. Write `stripUnsupported(request, caps)`.
  2. Write `estimateTokens(messages)`.
  3. Write `pick(pool, { notFamily?, needs?, estTokens })`, which follows pool order, then the budget, then caps, family and prompt size.
- **Done when:** M02.T05–T09 pass.

### M02.05 HTTP client and `router.call` with fallback
- [ ] Status
- **Files:** `src/router/client.ts`, `src/router/router.ts`, `src/router/router.test.ts`
- **Tests:** M02.T10, M02.T11, M02.T14
- **Steps:**
  1. Write an OpenAI-compatible `fetch` with `AbortController` timeouts.
  2. Classify errors as `rate`, `server`, `timeout` or `bad-request`.
  3. On rate, server or timeout errors, mark the model failed for this call and try the next pick. Never sleep (§4 `on_429: next-in-pool`).
  4. Emit `model.429` and `model.fallback` events.
- **Done when:** M02.T10, M02.T11 and M02.T14 pass.

### M02.06 Schema validation and repair retry
- [ ] Status
- **Files:** `src/router/router.ts`, `src/router/router.test.ts`
- **Tests:** M02.T12, M02.T13
- **Steps:**
  1. If `schema` is given, parse the JSON from the reply (strip code fences first) and validate it with Zod.
  2. On failure, make one `call` on the `fast` pool with the raw output, the Zod issues and the schema, asking for corrected JSON only.
  3. If that still fails, throw `SchemaError`.
- **Done when:** M02.T12 and M02.T13 pass.

### M02.07 Usage log
- [ ] Status
- **Files:** `src/router/usage.ts`, `src/router/usage.test.ts`
- **Tests:** M02.T15
- **Steps:**
  1. After every attempt (including failed ones), append a masked line to `<run>/cost.jsonl` and emit a `model.call` event.
  2. Expose `totals(runId)` by model and by station. M13 reads it.
- **Done when:** M02.T15 passes.

### M02.08 Model probe
- [ ] Status
- **Files:** `src/router/probe.ts`, `src/router/probe.test.ts`, `test/live/probe.live.test.ts`
- **Tests:** M02.T16, M02.T17, M02.T20
- **Steps:**
  1. For each model, send a one-message request with a `ping` tool and `tool_choice` where supported.
  2. Mark the model healthy, "no tool-calling" or "down".
  3. Write the table to `<run>/logs/probe.json`.
  4. Drop unhealthy models from the pools for this run.
  5. Re-assert the Anthropic guard.
- **Done when:** M02.T16 and M02.T17 pass, and M02.T20 passes live on 3+ providers.

### M02.09 OpenCode runner
- [ ] Status
- **Files:** `src/router/opencode.ts`, `src/router/opencode.test.ts`, `test/support/fake-opencode.js`, `test/live/opencode.live.test.ts`
- **Tests:** M02.T18, M02.T21
- **Steps:**
  1. Spawn `opencode run --model <provider/model> --agent <agent>` with `cwd` set to the worktree and the prompt on stdin.
  2. Kill the process on `timeoutMs`.
  3. Parse the transcript into `{ exitCode, transcript, toolCalls }`.
  4. Pin the OpenCode version in `package.json`.
  5. Log the call to `cost.jsonl` through `usage.ts` (tokens from the transcript if reported, otherwise estimated).
- **Done when:** M02.T18 passes, and M02.T21 passes live.
