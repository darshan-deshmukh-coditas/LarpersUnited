# Task queue (projects + tasks) — agent progress notes

## Done
- src/tasks/store.ts: ProjectStore (var/projects.json), TaskStore (<target>/.factory/tasks.json), atomic writes, inboxFile, markMergedIntoRun, defaultTitle, targetKey.
- src/tasks/github.ts: GitHubOps interface; loadGitHub() dynamic-imports ../github/index.js, falls back to localGitHub (local folders only, no push/PR); repoUrlOf.
- src/tasks/dispatcher.ts: Dispatcher.tick -> settleRunning (done/failed, push + openPullRequest when commits + repoUrl) then startNext (startRun from src/status/actions.ts). notReady precheck (factory not built keeps task queued).
- src/tasks/routes.ts: routeTasks(method, path, body, api) pure handler; isTasksRoute; mid-run inbox drop.
- src/tasks/index.ts: createTasksApi.
- src/status/server.ts: ServerOptions.tasks; handleTasks (checkWriteRequest + readBody); timer only when options.tasks set; stopped on close.
- src/status/home.ts: passes tasks: { log } so the home server runs the dispatcher.

## Decisions
- GET /api/projects returns counts both nested (counts.{queued,running,done}) and flat, plus liveRunId (string|null).
- repoUrl only when the source given was a remote URL (no origin auto-detect).
- A task's own run waiting on an unanswered question still holds the project.
- PR opened for failed runs with commits too, title prefixed "WIP: ".

## Inbox contract
<target>/.factory/runs/<runId>/inbox/<taskId>.json = { id, projectId, title, text, createdAt, runId }. Consumer calls markMergedIntoRun(target, taskId, runId).

## Left
- tests: store/dispatcher written; routes test to write; run `npx vitest run src/tasks` + tsc.
- CLI `factory task add/list` (optional).
