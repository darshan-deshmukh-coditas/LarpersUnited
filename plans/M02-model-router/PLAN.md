# M02 Model router: PLAN

## Goal

Every model call in the factory goes through one router. The router does four jobs:
- picks a free model from the right pool and spreads work across providers so rate limits don't stop the line;
- enforces the family rules and blocks Anthropic;
- validates structured output;
- logs tokens and minutes for every call.

The router also wraps OpenCode for coding calls, and it ships the fake LLM server that every later integration test uses.

## Spec references

- §4 Model routing: the `models.yaml` sketch, the five router duties, budget reality
- §1 idea 7 (rate limits are the real enemy)
- §8 "Coding agent: OpenCode in headless mode"; "Thinking and review calls: direct OpenAI-compatible HTTP calls … Zod-validated JSON output plus one repair retry on the fast model"
- §0 rules table: "Free or open models only. No Claude, no Opus [S19]" (the router rejects any Anthropic endpoint, and preflight asserts it)
- §0 criterion 7: tokens used and minutes taken [S18 #7]
- §2 station 0 (preflight: "Every model answers a tool-call probe")
- §9 Thu night row

## Depends on

M01: schemas, run store, events, config, mask.

## Scope

**In**
- **`models.yaml` and its loader:**
  - pools `think-L`, `think-M`, `code-S`, `review-M`, `vision`, `fast`;
  - per model: `id`, `provider`, `family`, `context`, `caps` (`tools`, `vision`, `toolChoice`, `jsonMode`);
  - per provider: `baseUrl`, `keyEnv`, `rpm`, `rpd`, `tpm`, `maxPromptTokens`;
  - rules: `reviewer_family_must_differ_from`, `test_author_family_must_differ_from`, `on_429`, `escalate_family_on_retry`.
- **Allowlist guard.** The loader refuses any provider or model whose base URL or id matches Anthropic (`anthropic.com`, `claude`, `opus`, `sonnet`, `haiku`). The probe asserts the same.
- **Budgets.** A token bucket per provider for RPM, RPD and TPM, kept in memory and saved to `var/budgets.json` so a `resume` doesn't forget the daily use.
- **`router.pick(pool, { notFamily?, needs? })`:** the first model in the pool whose provider has budget left, whose caps include `needs` and whose family isn't `notFamily`. It is pure given the budget state.
- **`router.call({ pool, station, cardId?, messages, schema? })`:**
  1. picks a model;
  2. strips any parameter the model's caps don't support;
  3. sends an OpenAI-compatible request;
  4. on a 429, a 5xx or a timeout, records it and moves to the next model in the pool (it never sleeps the whole line);
  5. validates the output against `schema` with Zod, and on failure makes one repair call on the `fast` pool;
  6. returns `{ output, model, family, usage: { tokensIn, tokensOut, ms } }`.
- **`router.family(modelId)`** and **`router.poolContext(pool)`**: the smallest `context` among the pool's healthy models. M07's plan checker and M10's packer size cards against it.
- **Usage log.** Each call appends a line to `<run>/cost.jsonl` (`ts, station, cardId, model, provider, tokensIn, tokensOut, ms, status, cost: 0`) and emits a `model.call` event. It emits `model.429` and `model.fallback` events too.
- **`src/router/opencode.ts`:** `runOpenCode({ worktree, model, agent, prompt, timeoutMs })` → `{ exitCode, transcript, toolCalls }`. It wraps `opencode run --model … --agent …` as a child process in the worktree, kills it on timeout and counts tool calls from the transcript.
- **`probeModels()`:** sends each model a tiny tool-call probe (a function `ping` that must be called with `{ "ok": true }`) and returns a health table. It also checks the allowlist.
- **`test/support/fake-llm.ts`:** an OpenAI-compatible fake server. It plays scripted replies per model id, can inject a 429, a 5xx, a timeout or malformed JSON, and records the requests it received.

**Out**
- The ladder's choice of when to switch family (M03 calls `pick` with `notFamily`).
- Prompt content (M07, M10 and M11).
- The preflight station that calls the probe (M14).
- Status formatting of usage (M13).

## Design

```
src/router/
  models.ts       load + validate models.yaml (Zod), allowlist guard, family lookup
  budgets.ts      token buckets per provider (rpm, rpd, tpm), persist to var/budgets.json
  capabilities.ts strip unsupported params (tools, tool_choice, response_format, image parts)
  pick.ts         pick(pool, { notFamily?, needs? }) → ModelEntry | null
  client.ts       OpenAI-compatible fetch with timeout + error classification (rate | server | timeout | bad-request)
  router.ts       call(): pick → send → fallback → validate → repair → log
  usage.ts        cost.jsonl writer + events
  opencode.ts     runOpenCode()
  probe.ts        probeModels()
models.yaml       the pools from §4 (starting roster; swapped on the day)
test/support/fake-llm.ts
```

- **Errors.**
  - `NoModelAvailable(pool)`: every model in the pool is out of budget or failed in this call.
  - `ForbiddenProvider`: the Anthropic guard tripped.
  - `SchemaError`: invalid after the repair retry. It carries the last raw output.
- **Token estimate.** Before sending, estimate the prompt tokens (`gpt-tokenizer`, or chars/4 as a fallback). Skip any model whose provider `maxPromptTokens` or remaining TPM is too small. This is why Groq, with its 8K TPM cap, only gets diff-sized prompts (§4).
- **Budget use** (§4 "Budget reality"). Gemini Flash and OpenRouter free sit only in the `think-L`, `think-M` and `vision` pools, so their small daily limits go on thinking calls. High-volume coding and review go to NVIDIA, Groq and OpenCode Zen.
- **Keys** come from `.env` by `keyEnv`, and are masked in every log (M01).

## Done when

- **§9 Thu night:**
  - A tool-call probe passes on 3+ providers.
  - One 429 falls through to the next model.
  - An Anthropic endpoint is rejected.
- `router.call` with a schema returns typed output, or repairs it once on `fast`, or throws `SchemaError`.
- `pick(…, { notFamily })` never returns that family.
- Every call leaves a `cost.jsonl` line and a `model.call` event with tokens and ms.
- `runOpenCode` runs a headless OpenCode session in a temp worktree with a chosen free model and returns its transcript.

## Risks

- **The free model list changes on Saturday** [S19, S21]. Everything about models lives in `models.yaml`, and nothing is hard-coded.
- **Providers differ in tool-calling.** The capability map plus the probe catch this before the run. A model that fails the probe is dropped from its pools for the run.
- **OpenCode's CLI flags or transcript format may change.** Pin the OpenCode version and keep the transcript parser in one file.

## Fallback when a service is off

None. The router uses only the free LLM providers and does not depend on Potato or Sunset.
