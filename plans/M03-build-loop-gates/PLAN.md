# M03 Build loop and code gates: PLAN

## Goal

Take one task card and either land it on the run branch with every code gate green, or park it. Nothing in between. Each attempt is a fresh OpenCode session in its own worktree. The gates judge the real git diff and the real test run, never what the coder claims. When an attempt fails, the factory resets, writes a short note and climbs the escalation ladder. Failed work never moves forward.

## Spec references

- §2 station 4, Build: "write scope, protected paths, typecheck, lint, the card's own tests, no new skips/disables"
- §2 station 0: "the baseline test count, lint baseline … are recorded so 'broke nothing' can be measured"
- §1 idea 4 (throw a failed session away, reset, 5-line note, fresh session; format slips fixed in the same session)
- §1 idea 5 (trust the diff, not the narration)
- §1 idea 8 (branch stays green; cards merge one at a time, only after every gate passes)
- §3 "Fresh session per card … start a new session at about 60% of the window"
- §5 escalation ladder, stuck detectors, guards (protected paths; `eslint-disable`/`.skip`/`.only`/`@ts-ignore`; spend and time ceilings; "failed work goes back, never forward" [S11])
- §7b "Every change has tests" [S12] and "No passwords or keys in code" (gitleaks in the code gate)
- §9 Thu night row (card build loop)

## Depends on

- M01: schemas (`Card`, `Envelope`, `RunState`), run store, events, truncate and mask.
- M02: `router.pick`, `router.family` and `runOpenCode`.

## Scope

**In**
- **Git helpers:**
  - create the run branch `factory/<runId>` in the target;
  - create a worktree per card at `var/worktrees/<runId>/<cardId>` from the run branch head, and record `startCommit`;
  - `diff(startCommit)`, `reset(startCommit)` (hard reset + clean), `commit` and `mergeToRunBranch`.
- **The gate interface and registry:**
  - `Gate = { name, run({ worktree, card, baseline }) → GateResult { ok, log, evidence } }`;
  - `gates.register(gate)` lets M06 add the Sunset gates, and `runGates` runs them in order and stops at the first failure.
- **Built-in gates in `src/gates/`:**
  - `scope.ts`: every changed path is in `card.allowedFiles`, either as an exact path or a glob.
  - `protected-paths.ts`: no change to tests the card didn't create, lint or tsconfig config, `.factory/`, rules files or `AGENTS.md`. New files may be created only inside `allowedFiles`.
  - `no-silencing.ts`: no added `eslint-disable`, `.skip(`, `.only(`, `@ts-ignore` or `@ts-nocheck` lines in the diff.
  - `tests-required.ts`: a diff that changes source files must add or change at least one test file, and for every test file the card's run covered the test count from run-checks must not drop below that file's baseline count (`baseline.testsByFile`).
  - `gitleaks.ts`: `gitleaks` on the added lines of the diff, failing on any finding. It fails closed if the binary is missing.
  - `run-checks.ts`: the target's typecheck and lint, plus `card.testCommand`. Lint is compared with the baseline, so only new problems fail.
- **`baseline.capture(target)`:** installs, then runs typecheck, lint and the full test suite on the base commit, and writes `<run>/baseline.json` with `{ commit, testCount, passing, lintCount, lintByFile, timings, commands, app: { devCommand, startCommand, port } }`. The commands come from the target's `package.json` (M14 calls this from preflight). M08 reads `commands`, `testCount` and `app` from it.
- **`baseline.register(name, capture)`:** other modules add their own baseline sections (M06 adds `sunset`, M04 writes its own screen baseline). Each section is stored under its name in `baseline.json`.
- **The coder step:**
  1. `hooks.pack(card, model)` builds the prompt. The stub is the card JSON plus a plain role prompt; M10 replaces it. If M10 returns `{ fits: false }`, the card skips to rung 4 (replan: split or widen the tier) without spending a coder call.
  2. `runOpenCode` runs the session.
  3. The coder's envelope is parsed with `parseEnvelope`. A format slip is repaired once through the M02 repair path, with no reset (idea 4).
- **The trust-the-diff check.** A `done` envelope with an empty diff fails the attempt and fires the "no diff after done" stuck detector.
- **The failure note.** A 5-line note: the gate, the first failing message, the files touched, what was tried and the attempt number. It is written to `<run>/cards/<cardId>/notes/<n>.md`.
- **The ladder (`src/orchestrator/ladder.ts`), §5:**
  1. Primary model, fresh session.
  2. Same model, fresh session + failure note.
  3. Different family (`pick("code-S", { notFamily })`) + notes.
  4. `hooks.replan(card, notes)`. The stub parks; M07's fixer replaces it, splitting the card or widening the tier.
  5. Park the card. It never merges partly.
- **Stuck detectors.** A signal on rung 1 skips the same-model retry and goes to rung 3 (a different family); on rung 2 or 3 it moves up one rung. A plain failure moves one rung, and a "does not fit" from pack goes to rung 4. A session with no output for 4 minutes is killed and counts as a stall.
  - the same test fails 3 times;
  - the same file is edited back and forth (A→B→A content hash);
  - no diff after `done`;
  - no events for 4 minutes on this card.
- **Ceilings.** Per-card limits on tokens, wall-clock time and attempts come from config. Hitting one acts like rung 5.
- **Review hook.** After the gates pass, `hooks.review(card, diff)` runs. The stub auto-approves; M11 replaces it. "Changes requested" counts as a failed attempt with the findings as the note.
- **Landing.** Commit in the worktree, then merge into the run branch one card at a time behind a mutex. If the branch moved since `startCommit`, rebase, re-run `runGates` on the rebased diff and only then fast-forward.
- **Card state and events.** `RunState.cards[id]` is updated and `card.*` events are emitted at every step. `run-checks` puts `{ passing, total }` in the `data` of its `gate.pass` / `gate.fail` events, so the status reporter (M13) can read the last real test run.
- **Checker names.** `src/gates/index.ts` exports `CHECKERS` (the gate names). M09's registry test uses it to prove every rule's checker exists.

**Out**
- Choosing and ordering cards, and running cards in parallel (M14).
- The real packer (M10), the real reviewers (M11) and the real fixer (M07).
- The Sunset gates (M06).
- Integration and sealed tests (M08).

## Design

```
src/gates/
  gate.ts            Gate, GateResult, register(), runGates()
  scope.ts  protected-paths.ts  no-silencing.ts  tests-required.ts  gitleaks.ts  run-checks.ts
  baseline.ts        capture(target) → baseline.json
src/orchestrator/
  git.ts             run branch, worktrees, diff, reset, commit, merge (simple-git or execa git)
  hooks.ts           pack / review / replan, with stubs; set by later modules
  failure-note.ts    5-line note
  stuck.ts           the 4 detectors
  ladder.ts          nextRung(state, signal, deps) → attempt | replan | park; afterReplan; ceilings
  card-loop.ts       runCard(ctx, card) → "committed" | "parked"
```

**`runCard` flow:**
1. Create the worktree.
2. Loop: pick the model for this rung → pack → `runOpenCode` → parse the envelope → `runGates` → review hook.
3. On a pass: land the card and return `committed`.
4. On a fail: write the note, reset, check the stuck detectors and move to the next rung.

There is no path from a failed gate to `commit` (§5, [S11]). This is enforced in code with a single `land()` call site, guarded by `allGatesPassed && reviewApproved`.

## Done when

- **§9 Thu night:** a hand-written card goes green against the sample app, and a deliberately broken card climbs the ladder and never commits.
- Each built-in gate fails on its bad case and passes on the clean case.
- `baseline.json` is written with test and lint counts for the sample app.
- A parked card leaves the run branch byte-identical to before it started.
- Two cards landing one after the other both stay green on the run branch (merge + re-gate).

## Risks

- **Slow test commands** make every attempt slow. `card.testCommand` runs only the card's tests, and the full suite runs in M08's integration station.
- **Git worktrees on Windows** hit long paths and file locks. Keep worktree paths short (`var/wt/<short>`) if needed, and always use `git worktree remove --force` on cleanup.
- **The gitleaks binary** must be installed. Preflight (M14) checks that it is on PATH.

## Fallback when a service is off

With `sunset: off` the gate registry does not register `sunsetLintGate` or `sunsetSetupGate` (M06), and baselines for them are not captured. Core gates (write scope, protected paths, typecheck, lint, the card's tests, no new skips) are unchanged.
