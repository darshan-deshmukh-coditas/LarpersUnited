# Adding models and providers

The factory picks its models from `models.yaml`. To route work somewhere else, edit that file; no code change is needed.

## When the organisers give only an API key and a request/response example

1. Put the key in `.env` as `ORGANISER_API_KEY`. `_2` and `_3` are also free for a second and third key. Never commit `.env`.
2. In `models.yaml`, uncomment the `organiser` provider and set `baseUrl`.
   - If their API is OpenAI-compatible (`POST /chat/completions`, `choices[0].message.content`), stop here: leave `api` out.
   - Otherwise, copy their example into the `api` block:

| Field | What it is | Default |
|---|---|---|
| `path` | Added to `baseUrl`. `""` means the base URL itself. | `/chat/completions` |
| `auth` | `{ header: x-api-key, prefix: "" }`, or `none` when the key goes in `query`. | `Authorization: Bearer <key>` |
| `headers`, `query` | Extra static values. Placeholders work here too (`key: "{{apiKey}}"`). | none |
| `request` | Their JSON body, with placeholders where the factory's values go. | the OpenAI body |
| `response.content` | Path to the reply text, for example `output.text` or `candidates[0].content.parts[0].text`. | `choices[0].message.content` |
| `response.tokensIn`, `tokensOut` | Paths to the token counts, if the reply has them. | estimated |
| `response.toolCalls` | Path to an OpenAI-style `tool_calls` array, if their API supports tools. | none |

**Placeholders:**

| Placeholder | Value |
|---|---|
| `{{model}}` | The model id |
| `{{messages}}` | The OpenAI-style message array |
| `{{messagesNoSystem}}` | The message array without the system message |
| `{{system}}` | The system message text |
| `{{user}}` | The last user message |
| `{{prompt}}` | Every message as `role: text` lines |
| `{{maxTokens}}`, `{{temperature}}` | The request's settings |
| `{{apiKey}}` | The key |

A value that is exactly one placeholder keeps its type, so an array stays an array. A key whose value is unset is left out.

3. List their models. The short form is enough:

```yaml
models:
  - "tier-large@organiser"
  - "tier-small@organiser"
```

The family is guessed from the id (`llama-5-70b` → `llama`), the context is 128K and no capabilities are assumed. Use the full form `{ id, provider, family, context, caps }` when a model supports tools or JSON mode, or when its family matters (the reviewer and the test author must not share the coder's family).

4. Put them in the pools. `"*@organiser"` means every organiser model, in the order listed. Put it first to prefer them, or last to use them as fallbacks:

```yaml
pools:
  think-L: ["*@organiser", gemini-4-hydrogen@google, ...]
  code-S: ["tier-small@organiser", ...]
```

5. Check it: `npm run build`, then `npm run doctor -- --probe`. The probe sends one tiny call to every model and reports any that do not answer.

## How failures are handled

- A model whose provider has no key is skipped.
- On a 429, a 5xx, a timeout, or a reply missing at `response.content`, the router moves to the next model in the pool.
- `rpm`, `rpd` and `tpm` on the provider are the budget the router keeps to. Set them from the organiser's limits.

## Optional free providers

Cerebras, Mistral, SambaNova and GitHub Models have commented blocks in `models.yaml` and key slots in `.env.example`. Before you uncomment a block, check the model ids on the provider's model list.

## Never

No Anthropic endpoint, and no Claude, Opus, Sonnet or Haiku model, at run time. The loader refuses them, short form included. The only exception is the test-only `FACTORY_TEST_CLAUDE` path, which is off for the demo.
