# Software Factory: Design

> **Superseded** by [FREE_MODEL_FACTORY_PLAN.md](FREE_MODEL_FACTORY_PLAN.md) (free models, dark factory, Buildathon rules). Kept for history.

Turns a feature request into reviewed, tested backend + frontend code, with humans approving at gates.

Target repo: Codisoc monorepo (`apps/backend`: Node + Express + Sequelize; `apps/frontend`: React 19 + Vite + RTK Query).

## Principles

1. **Standards are the spec.** Agents don't invent conventions. Backend work follows the `backend-standards` skill; frontend work follows the `frontend-standards` skill (`.claude/skills/frontend-standards/`).
2. **Contract first.** The backend API contract (OpenAPI / Zod types) is the handoff between backend and frontend. Frontend never starts from guesses.
3. **Gates, not vibes.** A stage only completes when its checks pass (tests, lint, typecheck).
4. **Humans decide at three points:** spec approval, PLAN approval, merge.
5. **Small, resumable stages.** Each stage writes an artifact to disk, so a failed run resumes instead of restarting.

## Pipeline

```
Request (ticket / text)
  1. Intake agent        -> SPEC.md  (change type, module M1-M9, part name, acceptance criteria)   [HUMAN GATE: approve spec]
  2. Backend planner     -> plans/<module>/<MODULE>_<PART>_PLAN.md + _TASKS.md  (per backend-standards)  [HUMAN GATE: approve plan]
  3. Backend coder       -> migration, schema, repo, service, route, types, docs, tests
        gate: backend tests + lint pass
  4. Contract publisher  -> updated OpenAPI + as-built spec section
  5. Frontend planner    -> TASKS (+ PLAN for feature/enhancement) per frontend-standards; maps to public/design/*.html mock
  6. Frontend coder      -> feature folder, RTK endpoints, routes, forms, tables, tests
        gate: npm run typecheck + lint + vitest on touched files
  7. Reviewer agent      -> checks diff against both skills; produces findings (independent of coder, sees code not conclusions)
  8. Fixer loop          -> max 2 iterations on reviewer findings
  9. PR agent            -> branch, commit, PR description with checklist   [HUMAN GATE: review + merge]
```

Backend and frontend can run in parallel *after* step 4 only if the contract is fixed; otherwise frontend waits.

## Agents

| Agent | Skill loaded | Inputs | Output |
| --- | --- | --- | --- |
| Intake | none (asks the questions both skills require) | request | SPEC.md |
| Backend planner/coder | backend-standards | SPEC.md, module spec | plan, tasks, code, tests |
| Frontend planner/coder | frontend-standards | SPEC.md, OpenAPI, design mock | tasks, code, tests |
| Reviewer | both | git diff | findings JSON |
| PR agent | none | branch | PR |

## Run artifacts (on disk, per run)

```
runs/<run-id>/
  SPEC.md
  state.json          # current stage, gate results, attempt counts
  backend/            # plan + tasks copies, test/lint logs
  frontend/           # tasks copy, typecheck/lint/vitest logs
  review.json
```

`state.json` is what makes runs resumable and auditable.

## Tech choices (proposed)

- Orchestrator: Node + TypeScript with the Claude Agent SDK, one agent per stage, skills loaded per agent.
- Findings and spec use Zod-validated JSON so stages can't pass malformed output.
- CI re-runs every gate independently; the factory's local gate is never the only gate.

## Metrics to track from day one

Lead time per stage, gate first-pass rate, reviewer findings per PR, human edits after PR (rework), PR acceptance rate. These show which stage to improve next.

## Milestones

1. **M0:** frontend-standards skill + this doc (done).
2. **M1:** Single-stage run: SPEC.md -> backend PLAN + TASKS only, human-approved.
3. **M2:** Backend coder with gate, end to end for one small module.
4. **M3:** Frontend stage consuming the published contract.
5. **M4:** Reviewer + fixer loop, PR agent.
6. **M5:** Metrics and parallel stages.

## Open questions

- Does the factory run locally, in CI, or as a service? (Affects orchestrator hosting and secrets.)
- How are tickets ingested (Jira, GitHub issues, plain text)?
- Is the OpenAPI doc generated from `<module>.docs.ts` reliably enough to be the contract?
- `docs/FE_PROJECT_STRUCTURE.md` disagrees with the real frontend code; the skill follows the code, and the doc should be fixed or removed.
