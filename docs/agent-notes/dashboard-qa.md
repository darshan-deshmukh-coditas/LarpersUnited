# Dashboard QA (in progress)

Server under test: built dist of 10:36 on 2026-12-12, http://127.0.0.1:4317. Line numbers refer to `HEAD` (eede8dd); the working tree is being edited concurrently.
Scratch: `C:/Users/CODITA~1/AppData/Local/Temp/claude/cfd2d609ac4e684e/22840a09-8981-4c04-a91a-ff02bbe51ec4/scratchpad/qa/` (`qa.cjs` Playwright script, `prof.mjs` in-process route timer, `shots/`).

## Findings

### 1. Every API call takes 1.5-10 s; the whole server freezes (even /api/health takes 3-6 s)
- Seen: curl /api/health 2.3-6.7 s, /api/board 2.6-5.3 s, /api/models 11 s; page.goto of `/` timed out at 30 s in Playwright while a Chrome tab was polling.
- Cause: `readSnapshot` (src/status/snapshot.ts:140) calls `countCommits` (src/status/trail.ts:163), which runs `git` twice through `execFileSync` (sync, ~0.3-0.7 s each on Windows). `listRuns` (src/status/run-view.ts:1296) calls readSnapshot for every run only to get `events`; `boardView` (src/status/server.ts:327) and `resolveRun` (server.ts:362, used by every route without `?run=`) call listRuns. specView (run-view.ts:1200), cardDetail (run-view.ts:1166), modelRows (server.ts:197) also call it. CPU profile: 28 of 31 s inside execFileSync from countCommits. `/api/output` for the done run: 9.7 s (more sync git in src/status/output.ts:48).
- The dashboard polls board+run+events every 4 s (dashboard/src/App.tsx:148), card every 5 s (Workspace.tsx:805), output every 8 s (Output.tsx:306) so requests pile up behind a blocked event loop.
- Fix: in listRuns / specView / cardDetail read events with `readEvents(store.dir)` (and cards with `readCards`) instead of readSnapshot; cache countCommits per (target, runId) keyed by `.git/refs/heads/factory/<id>` mtime; use async `execFile` in output.ts; or cache listRuns by the same runSignature used for cards.
