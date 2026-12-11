# Demo kit

Every demo runs against a fresh git copy of `test/fixtures/sample-app`. That app is an Express `GET /api/items` route plus one React `ItemsPage`, with 3 items: Alpha, Beta and Gamma. Paste each `PROBLEM.md` as-is into the dashboard's start-run form, or run `factory run <target> --problem demo/<dir>/PROBLEM.md`.

Format rule (src/agents/spec.ts, src/agents/spec-doc.ts): an H1 title, then short sentences. The spec station copies each sentence **verbatim** into an acceptance criterion (`checkVerbatim`, `uncoveredSentences`), so every sentence in PROBLEM.md must be a testable requirement. Do not put notes in PROBLEM.md.

## The four demos (small to medium, plus one question)

| # | Folder | Plain English for a judge | Expected criteria | Size class (estimate, not measured) | What to watch on the dashboard |
|---|---|---|---|---|---|
| 1 | `01-item-count` | "Show how many things are in the list, and say '1 item', not '1 items'." | AC-1 to AC-4, one per sentence; UI only | Small: 1 card; $0 on free models | The spec appears with 4 verbatim ACs; sealed tests go red, then green; one card commits |
| 2 | `02-sort-items` | "Let me flip the list between A-Z and Z-A." | AC-1 to AC-5; API and page | Small to medium: 1 or 2 cards | The plan touches both the API and the page; the test trend rises; reviewer verdicts |
| 3 | `03-add-item` | "Let me type a name and add it, and refuse blanks." | AC-1 to AC-6; POST route, 201 and 400, form, error message | Medium: 2 or 3 cards; the most likely to fail a gate and retry | Card attempts above 1, the failure note, the ladder rung changing, then the commit |
| 4 | `04-remove-items-question` | "Let me remove an item." Deliberately vague: delete it on the server, or only hide it? | AC-1 to AC-3 | Small, but meant to raise a **question to the human** | `question.asked` (reason `spec-conflict`) in the Questions panel; answer it from the dashboard |

Demo 4 is a copy of `test/fixtures/problems/ambiguous.md`, which src/agents/spec.test.ts uses to test the question path. A question appears only if the two spec drafts disagree on behaviour and the judge marks the difference `kind: "behaviour"` with no repo default (`settle()` in src/agents/spec.ts). That depends on the models, so it is not guaranteed. The question does not stop the run: the spec records "Until answered, X follows <chosen>" and the line carries on (header of src/orchestrator/questions.ts).

There is no way to force a fix loop with real models. Demo 3 is the most likely to show one, because it combines validation, a form and an error message. Fix loops are capped by `run.maxFixLoops: 3` in factory.config.yaml.

## Minute-by-minute script (about 8 minutes)

1. **Before you start.** Run `npm run build`, then `npm run dashboard`, and open http://127.0.0.1:4317. Have a fresh sample-app copy ready (`git init` plus one commit).
2. **0:00** Say: "One problem statement goes in; tested, deployed code comes out. No person touches the code." Paste demo 1, choose the target folder, click Start.
3. **1:00** Point at the stations lighting up: understand, specify, plan, build, test, review, deploy, watch (`STATION_NAMES` in src/core/schemas.ts).
4. **2:00** Open the spec. Say: "Every criterion is a word-for-word copy of what you asked, so the factory can't quietly change the request."
5. **3:00** Sealed tests. Say: "A different model family wrote the acceptance tests, and the coder never sees them."
6. **4:00** Card build: show the attempts, the model used per card and the gates. If a retry happens, narrate it; that is the self-correction.
7. **5:30** Start demo 4 in parallel, or show it from the rehearsal run. Answer its question in the dashboard.
8. **6:30** Show RUN_REPORT.md, the cost table ($0 on free models), the commit count and the preview tag and promote.
9. **7:30** Close with: "Nothing ships unless the merge gate proves every check ran."

## Fallbacks

- **A model is slow or rate-limited (429).** The router moves to the next model in the pool (`on_429: next-in-pool` in models.yaml). Show the per-model 429 counter on the dashboard while you talk.
- **A step fails.** Runs can be resumed: click Resume in the dashboard (POST `/api/runs/<id>/resume`, src/status/actions.ts) or run `factory resume <runId>`.
- **Everything is down: show a recorded run.** Record one tonight. Run demo 1 (and demo 4) on a sample-app copy, then keep that target folder (`<target>/.factory/runs/<runId>/`) and `var/runs.json`. The dashboard lists every run in the run index, so it loads them without any model.
- **`test/fixtures/runs/sample` cannot be loaded as-is.** It has `events.json` instead of `events.db`, a `__TARGET__` placeholder in state.json and placeholder model names (`m1@p1`). It is also stopped mid-run (station `build`, one parked card). `test/support/run-fixture.ts` shows how the tests seed it into a temp repo. Use it only as a clearly labelled mock, never as a real run.
- **Last resort.** `npx vitest run test/e2e/pipeline.test.ts` runs the whole line end to end on the sample app with a fake LLM. It cleans up after itself, so it proves the line works but leaves no folder to show.
