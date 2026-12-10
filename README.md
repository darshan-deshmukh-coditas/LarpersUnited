# LarpersUnited

Software factor made by larpers to larp.

## Setup

Needs Node 22.12+ (Node 24 works), git, and on Windows Git Bash.

```sh
npm ci
cp .env.example .env    # fill in the secrets; .env is git-ignored
npm run check           # typecheck + lint + format:check + unit/integration tests
npm run test:live       # live tests; each skips until its secrets are in .env
```

The spec is [specification/docs/FREE_MODEL_FACTORY_PLAN.md](specification/docs/FREE_MODEL_FACTORY_PLAN.md);
module plans are in [plans/](plans/README.md).
