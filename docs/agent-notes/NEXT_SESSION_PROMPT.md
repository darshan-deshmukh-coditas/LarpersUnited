Paste the prompt below into a new Claude Code session opened in C:/Users/Coditas-Admin/Desktop/LarpersUnited.

---

Read CLAUDE.md, then docs/HANDOVER.md (the "LATEST" section), then docs/agent-notes/INDEX.md and every docs/agent-notes/*.md file. About 16 subagents were working in parallel and were paused mid-task. Their work is committed as WIP on branch `wip-parallel-agents`; check whether it has been merged to main yet. Your job is to finish, integrate and verify that work. Run subagents in parallel, each owning a disjoint set of files as INDEX.md lists, and have each one keep its docs/agent-notes/<area>.md current after every step, because we may hit usage limits again.

Requirements (all from the user, 2026-12-12):
1. **GitHub on its own.** The factory takes a GitHub repo link plus requirements: it clones the repo, creates branches, pulls and pushes, and opens a PR. It never merges to main by itself.
2. **Works like Claude Code on a repo.** The user opens a repo once and keeps adding many tasks, **including in the middle of a running run**. The live run picks them up (inbox, then ChangeIntake, then new CRn- cards). When no run is live, tasks queue and the next one starts automatically.
3. **Verbose logs**, stored per run and mirrored in the repo's `logs/` folder, with **no sensitive data** (redact before every write), and also sent to an HTTP endpoint (LOG_POST_URL / LOG_POST_TOKEN / LOG_POST_FORMAT).
4. **One model.** We will probably be given exactly one model. `.env` switches flip between single and multi mode: FACTORY_MODEL_MODE, FACTORY_SINGLE_MODEL, FACTORY_SINGLE_BASE_URL, FACTORY_SINGLE_API_KEY, FACTORY_SINGLE_FORMAT, FACTORY_SINGLE_ALLOW_SAME_FAMILY_REVIEW, FACTORY_SINGLE_NO_MARKDOWN. Model errors wait and retry rather than ending the run.
5. **Every behaviour switchable from `.env`:** FACTORY_GITHUB, FACTORY_GITHUB_PUSH, FACTORY_GITHUB_PR, FACTORY_WORKSPACES, FACTORY_UNATTENDED, FACTORY_LOG_DIR, FACTORY_LOG_VERBOSE. Put placeholders only in .env.example; never touch or commit .env.
6. **README for a layperson** with detailed step-by-step instructions (the README agent got to section 5 of 9; see docs/agent-notes/readme.md).
7. **Remove every mention of "Coditas" and "Codisoc"** (any casing) from the repo: README and docs, logs in the repo, prompts, rule-pack names such as the `rules/coditas/` folder and the `coditas` pack id (rename, e.g. to `default`, and update the code and tests that reference it), comments, test fixtures, and anything the factory GENERATES (prompts, specs, reports, PR bodies, commit messages, logs). Add a test or CI check that fails if the name appears in tracked files or generated output. Exceptions you cannot change, such as the GitHub org/remote URL and the git author email, may stay in git config only; list them for the user.
8. **Run blockers** (docs/agent-notes/INDEX.md): spec contracts (verify spec.ts compiles; it was mid-edit), coder context (done, 29/29), unattended auto-answer, model retry.
9. **Dashboard:**
   - shadcn only; Multica look; never Sunset UI;
   - Projects/Tasks view;
   - an "Add task to this run" box;
   - card panel (done);
   - Overview, Details and Report tabs;
   - activity timeline.

Integration order:
1. Run `npx tsc --noEmit` from the UPPERCASE path and fix compile errors: several agents edited spec.ts, stations.ts, server.ts, cli.ts, line.ts and Workspace.tsx at once.
2. Make sure the pieces fit: the task inbox path `<runDir>/inbox/<taskId>.json` (src/tasks) must match what src/orchestrator/changes.ts reads; the src/github API names that src/tasks and src/github/publish.ts use must match; and the dashboard's API contract must match the server routes.
3. Run each area's own tests one at a time (one heavy vitest run at a time), then the fast suite.
4. Run `npm run build` and `cd dashboard && npm run build`, then `node --check` every dist file (a tsc build with errors still emits broken JS).
5. Restart the dashboard. Stop the old one on port 4317 first; start it with gitleaks and semgrep on PATH using `node --env-file=.env dist/status/home.js`.
6. Smoke test without spending money: open a local test repo as a project, add a task, add a second task while the first is running, and check that the log files are written and redacted.
7. Commit, open a PR to main and merge it (self-merge is allowed), so Mohit and Darshan can continue from main. Update docs/HANDOVER.md and docs/REHEARSAL_LOG.md.

Rules: never commit .env or secrets (check the staged files and content before every commit); no Claude at run time; run vitest only from C:/Users/Coditas-Admin/Desktop/LarpersUnited (uppercase).

State when this was merged to main (5e7d826, 2026-12-12 ~11:15 IST): `npx tsc --noEmit` reports only 3 errors. Fix these first:
- src/orchestrator/line.ts(75,43): a string is assigned to a station-name union.
- src/status/auto-answer.ts(87,39): `defaultAnswer?: string` fails under exactOptionalPropertyTypes (the type should be `string | undefined`).
- src/status/auto-answer.ts(113,41): a string is assigned to a station-name union.
`dist/` was NOT rebuilt from this code. The dashboard still running on port 4317 serves the build from before the merge.
