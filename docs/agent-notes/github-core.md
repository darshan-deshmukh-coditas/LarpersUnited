# github-core agent notes (src/github/)

## Done
- src/github/redact.ts: redact(text) - ghp_/gho_/ghu_/ghs_/ghr_, github_pat_, x-access-token:..@, scheme://user:pass@, https://TOKEN@, Authorization/Bearer, literal GH_TOKEN/GITHUB_TOKEN values.
- src/github/source.ts: parseRepoSource, workspaceDir (FACTORY_WORKSPACES or <factory>/var/workspaces), cloneDirName (<owner>__<repo>). file:// URLs -> kind github, owner "local".
- src/github/run.ts: Runner type, defaultRunner (execFile, no shell, never throws, GIT_TERMINAL_PROMPT=0 etc.), runGit, errorOf (redacted).
- src/github/repo.ts: openRepo, hasRemote, createBranch, pull, syncFromBase, push. All fail soft ({ok:false,error}). Optional last arg {runner}.
- src/github/pr.ts: openPullRequest (gh pr create --body-file temp; on "already exists" -> gh pr view <branch> --json url), ghAvailable (gh --version + gh auth status).
- src/github/index.ts: re-exports everything.
- Tests: source.test.ts, redact.test.ts, pr.test.ts (mock runner), repo.test.ts (local bare repo in temp dir).
- tsc: no errors in src/github.

## Status
- First run: 57/61 pass. 4 repo.test.ts tests timed out (30s) - all involve `git push` to the local bare repo. Investigating (hooks? slow push on Windows?).

## Left
- Fix push timeouts, rerun `npx vitest run src/github` from uppercase path.
