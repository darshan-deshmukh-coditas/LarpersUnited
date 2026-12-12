# Model retry (agent notes)

Done:
- src/router/retry.ts: withModelRetry, isTransientModelError, retryDelayMs, configureModelRetry/resetModelRetry. Unconfigured = 1 try (unit tests unchanged).
- src/core/config.ts: models.retry {tries 6, baseSeconds 15, maxSeconds 120}.
- src/orchestrator/line.ts makeRouter: configureModelRetry(config.factory.models.retry) + model.retry events.
- Wrapped call sites: spec.ts draftSpec (both calls) + judgeSpec; plan.ts planCards; fixer.ts fromFailures + replan; reviewers/runner.ts; reviewers/acceptance.ts.

Left: retry.test.ts, run tests, tsc. Test author retry left as-is (linear, NoModelAvailable-only, tested).
