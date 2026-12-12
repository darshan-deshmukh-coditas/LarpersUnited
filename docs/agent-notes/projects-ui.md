# Projects UI (dashboard) — progress notes

## Done
- `dashboard/src/Projects.tsx`: types `Project`/`Task`, `projectUrls`, `useProjects` hook (404 -> empty, `available=false`),
  `ProjectsSection` (sidebar: name, repo/folder icon, queued count, live dot, "+ Open repo"), `OpenRepoDialog`
  (one input, inline errors), `ProjectView` (header with repo link, branch, counts, live-run link; sticky composer with
  optional title + bounded textarea, Ctrl/Cmd+Enter, live hint; task list polled every 3 s), `TaskList`
  (status badge, title, time ago, run link, branch, PR link, error, Cancel for queued).
- `dashboard/src/AddTaskInline.tsx`: compact "Add task to this run" bar under the run header. Finds the project by
  run.target == project.target (slash/case-insensitive), else POST /api/projects {source: target}; POSTs the task;
  toast "Queued: the running run will pick it up"; lists the run's pending tasks (queued / running / merged-into-run).
- Wiring: `Workspace.tsx` Sidebar gets `projects` slot + `viewsOff`; `App.tsx` holds `projectId`, mounts
  ProjectsSection, ProjectView, OpenRepoDialog, AddTaskInline (one line after StatusLine).
- `dashboard/src/Projects.test.tsx`: 4 tests, passing (`npx vitest run src/Projects.test.tsx --pool=threads`;
  forks pool timed out on a busy machine).

## API assumptions
- Responses may be bare or wrapped (`{projects}`, `{project}`, `{tasks}`); both handled.
- POST /api/projects returns the Project; POST task body `{title?, text}`; cancel body `{}`.
- Errors come back as `{error}` JSON (existing `defaultPoster` reads it); 404 = route missing -> empty state.

## Build status
- `npx tsc -b --noEmit`: clean (before AddTaskInline; re-check below).
- `npm run build`: pending.

## Left
- Final typecheck + build; nothing committed (coordinator commits).
