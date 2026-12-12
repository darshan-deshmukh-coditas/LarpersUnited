# Single-model mode: agent notes (work in progress)

## Done
- src/router/models.ts: `singleModelSettings(env, raw)`, `applySingleModel`, `factoryEnv()`; `loadModels(file, env = .env + process env)`;
  `parseModels(input, env?)`; `ModelRegistry.single`; optional `single:` block in models.yaml (defaults, env wins).
- src/core/config.ts: FACTORY_MODEL_MODE / FACTORY_SINGLE_* added to ENV_VARS; placeholders in .env.example.
- src/router/pick.ts: notFamily ignored when `registry.single.allowSameFamilyReview`.
- src/router/router.ts: single mode retries the same model with backoff (2/5/10/20 s, x2 on 429), no mark-down,
  no provider cooldown, invalid output keeps the model for further rounds; warns once on stderr when family rule relaxed.

## Env switches
FACTORY_MODEL_MODE=multi|single (default multi), FACTORY_SINGLE_MODEL=<id>@<provider>, FACTORY_SINGLE_BASE_URL,
FACTORY_SINGLE_API_KEY (else ORGANISER_API_KEY), FACTORY_SINGLE_FORMAT=openai|custom,
FACTORY_SINGLE_ALLOW_SAME_FAMILY_REVIEW=1, FACTORY_SINGLE_NO_MARKDOWN=1 (both default on).

## Left
- tests (models/pick/router single mode), doctor checks, docs/MODELS.md section, models.yaml commented example.

## Test status
- tsc: errors only in files owned by others (src/agents/spec.ts, src/orchestrator/stations.ts, mid-edit).
