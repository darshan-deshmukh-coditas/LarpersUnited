# Parallel agent work, 2026-12-12 (~10:40 IST, branch `seed-empty-target`)

Many subagents edit this tree at once. Nothing is committed yet. Each one keeps its progress in `docs/agent-notes/<area>.md`. If the session dies, read those notes, then finish and merge.

**Before restarting the dashboard:**
1. `npx tsc --noEmit` must be clean.
2. Run `npm run build`, then `cd dashboard && npm run build`.
3. Run `node --check` on every changed `dist/*.js` file. A tsc build with errors still emits broken JS: at 10:45, `dist/agents/spec.js` and `dist/agents/repo-contracts.js` were broken.
4. Run each area's own tests, one at a time, from the uppercase path.

## New requirements (from Gaurav, 2026-12-12)
- **GitHub:** the factory must work with GitHub on its own: clone from a link, create branches, pull and push, open a PR. It never merges to main.
- **Tasks like Claude Code:** the user opens a repo once and keeps adding tasks, **including while a run is going**.
- **Logs:** keep logs as verbose as possible, also in the repo's `logs/` folder, with no sensitive data. Also send them to an HTTP endpoint (`LOG_POST_URL`).
- **One model:** we will probably get only one model. Switches in `.env` flip between single-model and multi-model mode.
- **README:** a README for a layperson with detailed steps. No mention of the company name anywhere.

## Who owns what
| Notes file | Area | Files |
|---|---|---|
| github-core.md | git and gh helpers | `src/github/` (`parseRepoSource`, `openRepo`, `createBranch`, `pull`, `push`, `syncFromBase`, `openPullRequest`, `redact`) |
| github-lifecycle.md | GitHub during a run | `src/status/actions.ts` `startRun`, the `/api/runs` block in `server.ts`, preflight, `src/github/publish.ts`, `cli.ts` `drive()`, `merge.ts`, `line.ts` `openCodeEnv`, `config.ts`; env `FACTORY_GITHUB*` |
| task-queue.md | projects and task queue | `src/tasks/`, the `/api/projects` and `/api/tasks` routes in `server.ts`, the dispatcher, the inbox file `<runDir>/inbox/<taskId>.json` |
| change-intake.md | mid-run tasks in the orchestrator | `src/orchestrator/changes.ts`, `queue.ts` intake, `stations.ts` `withChanges`, `amendSpec` in `spec.ts`, `state.changes` |
| projects-ui.md | Projects/Tasks UI and the add-task box on the run screen | `dashboard/src/Projects.tsx`, `AddTaskInline.tsx` |
| telemetry.md | verbose logs, redaction, HTTP shipper | `src/telemetry/`, hooks in the router, OpenCode and the gates; env `LOG_POST_*`, `FACTORY_LOG_DIR` |
| single-model.md | single-model mode | router pools and the family rule, doctor; env `FACTORY_MODEL_MODE`, `FACTORY_SINGLE_*` |
| model-retry.md | wait and retry on model errors | `src/router/retry.ts`, call sites in spec, plan and fix |
| spec-contracts.md | spec reads the existing route shapes | `src/agents/repo-contracts.ts`, prompt parts of `spec.ts`, `repo-view.ts` |
| coder-context.md | the coder gets the criteria text and the API contract; sealed tests stop depending on app internals | `src/context/index.ts`, `test-author/station.ts` and its prompt |
| auto-answer.md | unattended runs answer their own questions | question path, `src/status/auto-answer.ts`; env `FACTORY_UNATTENDED` |
| card-panel.md | dashboard A5, A6, A8 | `dashboard/src/card/*` |
| overview-report.md | dashboard A11, A12 | `dashboard/src/run/*` |
| timeline.md | dashboard A7 | `dashboard/src/activity/*` |
| dashboard-qa.md | Playwright bug hunt (read only) | — |
| readme.md | README for a layperson | `README.md` |

## Finished investigations (summaries)

### Run blockers (read-only report)
1. **The coder never saw the criterion text.** `line.ts:168` installPacker had no `criteria`, and no API contract was passed. The coder-context agent is fixing it.
2. **The spec writer never saw the route code.** `repoSummary` (`repo-view.ts:140`) shows only index/main files. Run 5's spec invented a bare array while the code returns `{items}`. The spec-contracts agent is fixing it.
3. **Sealed tests depended on app internals.** The test author imported and mutated `ITEMS`, because `publicContracts` lists `export const`. The coder-context agent is fixing it.
4. **Stations ending a run with no recovery:** any `ok:false` (`state-machine.ts:72`); spec, test author or plan with no model; integration with the vault changed; the merge gate. Retry on model errors is being handled by the model-retry agent.
5. **The Todo run `20261212-044444-0c5d3a`:** the seed worked, and at about 10:30 it was in build with C-01..C-06. Its sealed API tests will probably fail because of items 1 and 3.

### GitHub and change-request design (read-only report)
- **Input:** a URL is cloned into `var/workspaces/<owner>__<repo>`, or fetched and fast-forwarded if already there. `.factory/` goes into `.git/info/exclude`. Install falls back to `npm install` when there is no lockfile.
- **Output:** push `factory/<runId>` and open a draft PR, marked ready at the end of watch. A stop or failure leaves a partial draft. On a 403, fork. Publishing never fails a run. `state.github` holds the clone, sync, push and PR; events `github.clone|sync|push|pr`.
- **Tokens:** never put a token in a URL; redact everything that git and gh print; strip `GH_TOKEN`/`GITHUB_TOKEN` from the coder's environment. Open risk: the coder has a shell and gh is logged in for the whole machine.
- **Change requests:** they arrive as inbox files and are processed in order: absorbed before the spec, or `amendSpec` and new `CRn-` cards after it. `CardQueue` polls the inbox. After build, `withChanges` returns `next: build`. A finished run starts a follow-up run that branches from `factory/<oldRunId>`.

## Open question for Gaurav
- Rename the `rules/coditas/` rule pack folder, given "no company name anywhere"?
