# Multica UI research, and what our dashboard is missing

Started 2026-12-12 (event day) after Gaurav's feedback on the dashboard. Pick up from here. Screenshots in this folder come from the live demo on multica.ai (1440 × 900).

| File | What it shows |
|---|---|
| `board.jpg` | "Ship a feature" board: icon rail, Work sidebar (views, projects), columns Spec / Build / Code review / Approve, each with its owner agent |
| `board-with-detail.jpg` | The same board with a card open in the right-hand detail panel |
| `detail-panel.png` | Detail panel close-up: header, chips, description, **Activity timeline** |
| `triage-board.jpg` | "Triage & fix bugs" board (Inbox / Reproduce / Fix …) |
| `triage-detail-activity.png` | Triage card activity: grouped reports, QA chart, PR card |
| `nightly-board.jpg` | "Nightly checks" board (Scheduled / Investigate …) |

Source: github.com/multica-ai/multica (open source, ~60k stars). The issue UI lives in `packages/views/issues/`. The files that matter are listed under "Code to read" below.

## What Multica does that we don't

1. **The activity timeline is the product.** Every agent step is a **comment card with real content**, not a one-line event:
   - Lead Agent: "Here is the plan." with a **Build plan** checklist ("3 steps": Token bucket per API key / Shared counters in Redis / 429 with a Retry-After header).
   - Backend Agent: "Limiter and tests are in." with a **PR card**: `#318 Rate limit the public API  +184 −12`, and below it `✓ Build · ✓ 212 tests · ✓ Lint`.
   - QA Agent: "Reproduced: the export runs inside the request." with a chart.
   - Between agent cards are small **status / handoff rows**: "Lead Agent changed status from Spec to Build", then "↳ Handed to Backend Agent and started a run".
2. **"<Agent> is working"** pill in the panel header, with a spinner. The card on the board shows a "Working" badge only while that agent's run is live.
3. **Header chips** are properties: status (Build), priority (High), assignee agent, project, date, label. The chips are the same objects the board filters on.
4. **The output is always visible.** The PR (title, +/− lines, checks) sits inside the timeline. You never have to open git to see what an agent produced.
5. **Comment box** at the bottom: a person can talk to the agents on the card.
6. Board cards: priority icon, key, title, the agent's avatar and name, a "Working" badge, a relative time ("just now", "2m ago").

## Our dashboard's gaps (Gaurav, 2026-12-12)

- **You can't see what the factory produced.**
  - The code sits on `factory/<runId>` in the target repo (one commit per card) and never reaches `main`.
  - The dashboard shows no commit, diff or test result.
  - `SPEC.md` and `RUN_REPORT.md` are only on disk.
- **"Fixer Agent is working"** shows on cards of runs that stopped hours ago (the panel reads the last event, not whether the run is alive).
- **Placeholder paths are shown as real**: "items page source file", and "run the items page test suite" as the test command.
- **Raw JSON in Activity** (`fix created {"cardId":…}`).
- **Chips look clickable but aren't** (AC-1, Fix, tier S, the agent).
- **Too little detail**: "0 attempts · 0 tokens"; no reviewer reasons; no test output.
- **Indefinite pauses**:
  - The run process **exits** on a question or a blocked step, and nothing resumes it.
  - The UI says "Paused (the run process is not running)" with no reason.
  - You can't tell what is running right now.

## Plan (in progress)

1. **Backend** (`src/status/output.ts`, started):
   - `cardOutput`: a card's commit, files, +/− and patch;
   - `runOutput`: the run branch, its commits, the files changed, and the run folder's files;
   - a live `activity` field on the run: working / waiting / stopped, the current step, agent and model, how long, the last event, and the stop reason;
   - a `model.start` event from the router, so an in-flight call shows.
2. **Answering a question resumes the run** automatically when its process is not running.
3. **Card panel, rebuilt as a Multica-style timeline:**
   - agent cards with content: the plan, the coder's commit as a PR-style card with +/− and the gate results, the reviewers' verdicts with reasons;
   - small status/handoff rows between them;
   - "working" only while the run is live;
   - placeholder paths flagged;
   - no raw JSON;
   - clickable chips: a criterion shows its text, the agent shows its calls.
4. **Run "Output" tab:** the branch, the commits with diffs, `SPEC.md`, `RUN_REPORT.md`, and whether it is merged.
5. A status line always visible in the header: "Working · Planner · gpt-oss-120b · 12 s", "Waiting for your answer", or "Stopped: <reason> [Resume]".

## Code to read in Multica

- `packages/views/issues/components/`: `issue-detail.tsx`, `board-card.tsx`, `comment-card.tsx`, `process-activity-block.tsx`, `activity-text.ts`, `issue-agent-activity-indicator.tsx`, `issue-run-timeline.ts`
- `packages/views/issues/utils/process-timeline.ts`, `timeline-row-content.ts`; `hooks/use-issue-timeline.ts`
- `packages/views/common/task-transcript/run-timeline.tsx`, `build-timeline.ts`
- `packages/views/workflows/timeline-handoff.tsx`; `packages/core/types/activity.ts`

Read without cloning: `gh api repos/multica-ai/multica/contents/<path> -q .content | base64 -d`.

## Findings from the code

(to be added once the code-reading pass reports)
