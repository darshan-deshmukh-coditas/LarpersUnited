# GitHub in the run lifecycle (agent notes)

## Done
- src/core/schemas.ts: optional `RunState.github = {url, owner, repo, base, push?, pr?}`.
- src/core/config.ts: ENV_VARS += GITHUB_TOKEN, GH_TOKEN, FACTORY_GITHUB, FACTORY_GITHUB_PUSH, FACTORY_GITHUB_PR, FACTORY_WORKSPACES (masked as secrets/known vars). `.env.example` placeholders added.
- src/orchestrator/line.ts openCodeEnv: strips GITHUB_TOKEN / GH_TOKEN from the coder env.
- src/status/merge.ts: refuses local merge when state.github set ("merge via the PR").
- src/github/settings.ts: githubSettings(env) reads the switches.
- src/github/publish.ts: publishRun(ctx, {final}) push + create/update PR (draft until final), records state.github, events github.push / github.pr (station "deploy"). Fail soft.
- src/cli.ts drive(): calls publishRun after the pipeline (final when done, partial draft otherwise).
- src/orchestrator/preflight.ts: `npm install` when no package-lock.json; non-fatal gh note (event preflight.github, logs/github.json, RUN_REPORT line). Injectable deps.githubCheck.

## Env switches
- FACTORY_GITHUB=on|off (default on when origin is GitHub)
- FACTORY_GITHUB_PUSH=each-card|end|off (default end; each-card NOT wired yet, behaves as end)
- FACTORY_GITHUB_PR=draft|ready|off (default draft until final, then ready)
- FACTORY_WORKSPACES=<dir> (clone root, read by src/github/source.ts workspaceDir)

## Left / in progress
- actions.ts / server.ts: resolve a GitHub URL target via openRepo before RunStore.create / busy check.
- tests src/github/publish.test.ts; tsc.
