# M02 Model router: TESTS

These tests come from §4, §8 and the §9 Thu night "Done when". They are written before the code. Integration tests use `test/support/fake-llm.ts`. Live tests use real free providers.

| ID | Asserts | Level | File |
|---|---|---|---|
| M02.T01 | `loadModels` accepts the sample `models.yaml` and exposes the pools, models, providers, families and caps | unit | `src/router/models.test.ts` |
| M02.T02 | `loadModels` throws `ForbiddenProvider` for a provider with base URL `api.anthropic.com`, and for model ids containing `claude`, `opus`, `sonnet` or `haiku` [S19] | unit | `src/router/models.test.ts` |
| M02.T03 | A token bucket refuses a call once the RPM, RPD or TPM limit is reached, and refills RPM after 60 s on a fake clock | unit | `src/router/budgets.test.ts` |
| M02.T04 | Budgets persist to `var/budgets.json` and reload, so the daily count survives a restart | integration | `src/router/budgets.test.ts` |
| M02.T05 | `pick(pool)` returns the first model with budget left, and skips a model whose provider is out of budget | unit | `src/router/pick.test.ts` |
| M02.T06 | `pick(pool, { notFamily: "qwen" })` never returns a model of that family, and returns `null` when only that family has budget (§4 rule 3) | unit | `src/router/pick.test.ts` |
| M02.T07 | `pick(pool, { needs: ["vision"] })` returns only models whose caps include vision | unit | `src/router/pick.test.ts` |
| M02.T08 | `pick` skips a model when the estimated prompt tokens exceed the provider's `maxPromptTokens` or its remaining TPM (Groq 8K case, §4) | unit | `src/router/pick.test.ts` |
| M02.T09 | `stripUnsupported` removes `tools`, `tool_choice`, `response_format` and image parts for a model whose caps lack them (§4 rule 4) | unit | `src/router/capabilities.test.ts` |
| M02.T10 | `call`: the first model returns 429, the second answers. The result names the second model, and a `model.429` and a `model.fallback` event are recorded (§4 rule 2, §9) | integration | `src/router/router.test.ts` |
| M02.T11 | `call`: a 5xx and a timeout each fall through to the next model, and the whole call takes no longer than the timeout plus one reply (no sleeping) | integration | `src/router/router.test.ts` |
| M02.T12 | `call` with a `schema`: valid JSON returns typed output, and malformed JSON triggers exactly one repair call on the `fast` pool, which then succeeds (§8) | integration | `src/router/router.test.ts` |
| M02.T13 | `call` with a `schema`: still invalid after the repair, so it throws `SchemaError` with the raw output attached | integration | `src/router/router.test.ts` |
| M02.T14 | `call` throws `NoModelAvailable` when every model in the pool fails or is out of budget | integration | `src/router/router.test.ts` |
| M02.T15 | Every call appends one `cost.jsonl` line and one `model.call` event with `model`, `provider`, `tokensIn`, `tokensOut` and `ms`. The API key never appears in either (§4 rule 5, [S18 #7]) | integration | `src/router/usage.test.ts` |
| M02.T16 | `probeModels` marks a model healthy only if it calls the `ping` tool with `{ ok: true }`. A model that answers in text is marked "no tool-calling" (§2 station 0) | integration | `src/router/probe.test.ts` |
| M02.T17 | `probeModels` fails the run if any configured endpoint is Anthropic (§0 "preflight asserts it") | unit | `src/router/probe.test.ts` |
| M02.T18 | `runOpenCode` runs a fake `opencode` binary (a test shim) in the worktree, passes `--model` and `--agent`, returns the exit code and transcript, and kills the process at `timeoutMs` | integration | `src/router/opencode.test.ts` |
| M02.T19 | `fake-llm` serves scripted replies per model id, injects 429/5xx/timeout/malformed JSON on request and records received requests | unit | `test/support/fake-llm.test.ts` |
| M02.T20 | **live:** `probeModels` against the real roster passes on 3+ providers (§9) | live | `test/live/probe.live.test.ts` |
| M02.T21 | **live:** `runOpenCode` with one `code-S` model edits one file in a temp copy of the sample app | live | `test/live/opencode.live.test.ts` |
