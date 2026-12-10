# M12 Release: PLAN

## Goal

Cover the end of the SDLC: ship, deploy and watch [S4]. The work happens in three stations:
- **Station 8, merge gate:** proves that every check exists, actually ran and is green, and that the trail is complete.
- **Station 9, deploy:** builds the production bundle, deploys it to a preview, runs the smoke tests and key journeys there, then promotes it.
- **Station 10, watch:** watches health and the error log for a short window.

Any failure rolls back to the last good build and opens a fix card. "Ships safely: deploys in steps, can roll back" [S8].

## Spec references

- §2 stations 8 (ship), 9 (deploy) and 10 (watch); the release subgraph in the flowchart
- §0 rules table: "Leave a trail" [S19] (the ship gate fails if the event log, cost log or `RUN_REPORT.md` is missing), "Ships safely" [S8], "Every change has tests" [S12], "Broke nothing" [S8]
- §0 open question 4 (where "deploy" goes)
- §5 "Failed work goes back, never forward" [S11]; "parked cards never merge"
- §8 Deploy (the codebase's own production build, the preview as a second local instance, rollback by git tag, Docker build secret)
- §9 Fri night: "Deploy + smoke + rollback + watch"; the cut list (watch window → keep smoke + rollback)

## Depends on

- M03 (gate registry, `baseline.json`, the tests-required and gitleaks gates)
- M04 (`runHarness` for the key journeys)
- M08 (integration results)

It also reads M13's `RUN_REPORT.md` writer. The merge gate only checks that the file exists, so M12 can be built against a stub file.

## Scope

**In**
- **`src/release/merge-gate.ts`** (`mergeGate`, station 8):
  - every required check is registered **and** has a result from this run with a non-zero test count. That rules out "green because deleted" (§2 station 8);
  - the test count is ≥ the baseline count;
  - no card changed source files without changing tests;
  - gitleaks is clean across the whole branch diff;
  - no parked card's commits are on the branch;
  - the trail files exist: `events.db`, `cost.jsonl` and `RUN_REPORT.md`.
- **`src/release/deploy.ts`** (`deployStation`, station 9):
  - runs the target's own production build;
  - starts it as a **second local instance** on a preview port (the default for open question 4; the target is configurable);
  - points `POTATO_BASE_URL` at the stub, or at the non-production Potato app (AUTH-09);
  - promotes when the smoke tests pass;
  - tags the promoted commit `factory/good/<runId>/<n>`.
- **`src/release/smoke.ts`** (`smoke`): health endpoint, key pages return 200, and the key user journeys from `JOURNEYS.md`, run through `runHarness` against the preview URL.
- **`src/release/rollback.ts`** (`rollback`): checks out the last good tag, rebuilds and restarts, then opens a fix card from the failure through `fixer.fromFailures`.
- **`src/release/watch.ts`** (`watchStation`, station 10, **cut-6**):
  - polls health and tails the app's error log for a configured window (default 3 minutes);
  - any 5xx or failed health check triggers a rollback and a fix card;
  - the fast pool triages the error text into a short failure note.
- **Docker builds** pass `NPM_THERIXAI_PASSWORD` as `--secret id=npm`, never as a build arg or env var, so it never lands in an image layer (§8).

**Out**
- Writing `RUN_REPORT.md` (M13); M12 only asserts it exists.
- Pushing to a shared remote or the organizer's pipeline, until open question 4 is answered.

## Design

```ts
// src/release/types.ts
type ReleaseTarget = { kind: "local-preview"; port: number } | { kind: "docker"; tag: string } | { kind: "custom"; command: string }
type SmokeResult = { ok: boolean; checks: { name: string; ok: boolean; detail?: string }[] }

mergeGate: Station        // name "deploy" (ship counts as the start of deploy in the [S4] words)
deployStation: Station    // name "deploy"
watchStation: Station     // name "watch"
smoke(url: string): Promise<SmokeResult>
rollback(ctx: RunContext, reason: string): Promise<{ restoredTag: string }>
```

- **Required checks** come from the gate registry (M03) plus integration (M08). The merge gate compares the list of required check names with the list of results in `state.json.gates`. A missing result fails the gate, and so does a result with zero tests.
- **The last good build.** Before the first deploy, the baseline commit is tagged `factory/good/<runId>/0`, so there is always something to roll back to.
- **Process management** uses `execa` with a pid file under `<run>/release/`. Stopping the preview kills only the pid the factory started.

## Done when

- A deliberately broken deploy rolls itself back (§9 Fri night). A build that passes the merge gate but returns 500 on the health route is rolled back to the last good tag, the preview serves the old build again, and a fix card is queued.
- The merge gate fails when any trail file is missing, when a required check has no result or ran zero tests, when the test count drops below the baseline, or when a card changed source without tests.
- A clean branch deploys to the preview, passes the smoke tests and key journeys, is promoted and gets tagged.
- In the watch window, an injected 5xx triggers a rollback and a fix card. With cut-6 applied, the run goes from promote straight to the report.
- A Docker build never has `NPM_THERIXAI_PASSWORD` in `docker history` or the image env.

## Risks

- **Open question 4** may change the deploy target on the day. `ReleaseTarget` is config, so only the adapter changes.
- **Port clashes** with the dev server that the harness uses. The preview port is chosen from config and checked as free before starting.
- **Rollback of database migrations** isn't covered by a git-tag rollback. For a local preview, the database is recreated from migrations at the good tag. Note this in `RUN_REPORT.md` when it happens.

## Fallback when a service is off

With `potato: off` the deploy needs no Potato settings and T16 does not apply. With `sunset: off` the production build needs no registry secret, so the Docker build secret (`NPM_THERIXAI_PASSWORD`) is not passed.
