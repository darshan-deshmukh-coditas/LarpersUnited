# Live run runbook (demo day)

How to get one real end-to-end `factory run` working on a Windows laptop, and what to do when something goes red. Commands are for **Git Bash**, run from the factory root with an UPPERCASE drive letter:

```sh
cd "C:/Users/<you>/Desktop/LarpersUnited"
```

> Env vars are named here, never shown. Never paste a key into a doc, a chat or a commit. `.env` is git-ignored.

---

## 0. The 30-second version

```sh
npm run build
cp .env.example .env            # fill in the keys (step 1)
npm run doctor                  # every FAIL must be fixed
npm run doctor -- --probe       # one tiny call per keyed model
# prepare the target: section 3 (sets $DEMO)
node --env-file=.env dist/cli.js run "$DEMO" --problem test/fixtures/problems/items-filter.md
```

---

## 1. Env vars to fill in `.env`

| Name | Needed for | Required? |
|---|---|---|
| `GEMINI_API_KEY` | google: think-L, think-M, vision, fast | Strongly recommended (only vision source besides OpenRouter) |
| `NVIDIA_API_KEY` | nvidia: think-L, think-M, code-S, review-M | Strongly recommended (covers 4 of 6 pools on its own) |
| `OPENROUTER_API_KEY` | openrouter: think-L, review-M, vision | Recommended |
| `GROQ_API_KEY` | groq: review-M, fast | Recommended |
| `OPENCODE_API_KEY` | opencode-zen: code-S (first coder choice) | Recommended |
| `OPENAI_API_KEY` | openai: **paid**, last place in the think-L, think-M, review-M, vision and fast pools only (never code-S), capped at 100 calls a day in `models.yaml` | Optional. Needs billing credit on the OpenAI account (`insufficient_quota` without it); the router then just moves on |
| `ZAI_API_KEY` | zai: code-S, fast | Optional |
| `ZHIPU_API_KEY` | same value as `ZAI_API_KEY`: the name OpenCode itself reads for z.ai | Only if `ZAI_API_KEY` is set |
| `POTATO_CLIENT_ID`, `POTATO_CLIENT_SECRET`, `POTATO_REDIRECT_URI`, `POTATO_BASE_URL`, `ENV` (=`dev`) | Potato login checks | Optional (`services.potato: auto` turns it off when unset) |
| `NPM_THERIXAI_USERNAME`, `NPM_THERIXAI_PASSWORD` | Sunset UI registry | Optional (`services.sunset: auto` turns it off when unset) |

> Free tiers are flaky: the probe can fail one night (503 "high demand", 429, 30 s timeouts) and pass the next. If a pool fails, run `npm run doctor -- --probe` again a few minutes later before changing `models.yaml`. Gemini allows about 20 requests a day, so do not loop it.

**Preflight stops the run unless EVERY pool has at least one healthy model** (think-L, think-M, code-S, review-M, vision, fast). Minimum key set that covers every pool: `NVIDIA_API_KEY` + `GEMINI_API_KEY` (vision and fast come from Gemini). Better: NVIDIA + Gemini + Groq + OpenRouter + OpenCode, so each pool has a fallback.

**Why `node --env-file=.env`:** the factory reads `.env` itself for its own HTTP calls, but the OpenCode coder is a child process that only inherits the shell environment. Without `--env-file` (or `set -a; source .env; set +a`), every coder session runs with no key and every card fails. Always start the factory with `node --env-file=.env dist/cli.js ...`.

---

## 2. Machine setup (once)

| Item | Check | Install |
|---|---|---|
| Node >= 22.12 | `node -v` | `nvm use 22` |
| git + Git Bash | `git --version` | Git for Windows |
| factory deps | `node_modules/` exists | `npm ci` (factory root) |
| build | `dist/cli.js` | `npm run build` |
| opencode | `node_modules/.bin/opencode --version` (1.19.6) | comes with `npm ci` |
| **gitleaks** | `gitleaks version` | `winget install Gitleaks.Gitleaks`, or download `gitleaks_*_windows_x64.zip` from GitHub releases and put `gitleaks.exe` on PATH. Open a NEW terminal afterwards. |
| **semgrep** | `semgrep --version` | `pip install semgrep`; ensure `%APPDATA%\Python\Python313\Scripts` (or the venv `Scripts`) is on PATH. Open a NEW terminal. |
| Chromium | doctor says OK | `npx playwright install chromium` |
| dashboard page | `dashboard/dist/index.html` | `cd dashboard && npm ci && npm run build` |
| ports free | 4317 (dashboard), 4400 (preview) | `netstat -ano \| findstr :4317` then stop that PID |

Then run `npm run doctor` until it has no FAIL. Then `npm run doctor -- --probe` (makes ~14 tiny calls; Gemini only allows ~20 requests/day, so do not loop it).

---

## 3. Prepare the demo target

Never point the factory at `test/fixtures/sample-app` in place: it lives inside the factory's own git repo. Copy it out and give it its own git history:

```sh
DEMO="C:/demo/sample-app"
rm -rf "$DEMO" && mkdir -p "$DEMO"
(cd test/fixtures/sample-app && tar --exclude=node_modules --exclude=dist --exclude=dist-server -cf - .) | (cd "$DEMO" && tar -xf -)
(cd "$DEMO" && git init -q -b main && git add -A && git -c user.name=demo -c user.email=demo@localhost commit -qm baseline)
npm run doctor -- --target "$DEMO"
```

Use a short path without spaces (e.g. `C:/demo/...`). Prepare a second copy (`C:/demo/sample-app-2`) in advance so a retry needs no setup.

**Problem to use:** `test/fixtures/problems/items-filter.md` (filter the items list by name; one API change + one UI change). It is small, has a known-good reference patch (`items-filter.patch`) and is what the e2e test rehearses. For a fresh-looking demo, write a similarly small feature against the same app (one route + one UI state).

Warm the npm cache before the demo (preflight runs `npm ci` in the target): `cd "$DEMO" && npm ci && rm -rf node_modules`.

---

## 4. Run it

```sh
node --env-file=.env dist/cli.js run "$DEMO" --problem test/fixtures/problems/items-filter.md
```

It prints `run <runId> in <DEMO>/.factory/runs/<runId>`. In a second terminal:

```sh
node dist/cli.js status            # the status block (latest run)
```

Open `http://localhost:4317` for the dashboard (if built and `dashboard.enabled`).

### What appears where

| Where | What |
|---|---|
| `<DEMO>/.factory/runs/<runId>/status.md` | Status block, rewritten every 3 min |
| `.../RUN_REPORT.md` | Final report (services, stations, tests, cost) |
| `.../SPEC.md`, `cards/`, `envelopes/`, `review/` | Spec, task cards, agent handoffs, reviewer verdicts |
| `.../logs/preflight.json`, `logs/probe.json`, `logs/install.log` | Preflight results: look here first when it stops early |
| `.../cost.jsonl`, `events.db` | Every model call (tokens, ms), event log |
| `<factory>/var/vault/<runId>/` | Sealed tests (outside the target) |
| `<factory>/var/worktrees/<runId>/<cardId>/` | One worktree per card |
| `<factory>/var/release/<runId>/preview` | Preview build served on port 4400 |
| target git log | One commit per card on the run branch |

### Expected duration (small feature, sample app)

| Phase | Rough time |
|---|---|
| Preflight (probe, tools, `npm ci`, baseline, repo map) | 2-5 min |
| Spec (2 drafts + judge), sealed tests, plan | 5-15 min, depends on think-L latency |
| Build: 2-5 cards, 3-10 min each incl. gates + reviewers | 10-40 min |
| Integration + acceptance | 3-10 min |
| Merge gate, preview build, smoke | 2-5 min |
| Watch window | 3 min (`release.watch.windowSeconds: 180`) |

Plan for **30-75 minutes**. That is too long for a live slot: start the run before the presentation and show it mid-flight, plus a finished run from the rehearsal.

If it stops: `node --env-file=.env dist/cli.js resume <runId>`. If it asks a question: `node dist/cli.js answer <questionId> "<text>"`.

---

## 5. Demo-safe config (cut switches)

`factory.config.yaml` keys (validated; an unknown key stops the run). For the demo, reduce risk and time:

```yaml
run:
  windowMinutes: 60        # run clock: focus at 70%, freeze and ship at 90%
  maxFixLoops: 1
card:
  maxMinutes: 10
  maxAttempts: 3
services:
  potato: off
  sunset: off
spec:
  council: false           # cut-1: one spec writer, fewer think-L calls (saves Gemini/OpenRouter quota)
reviewers:
  ui:
    enabled: false         # cut-2: no vision reviewer
dashboard:
  enabled: true            # cut-3: set false if 4317 is busy or dashboard/dist is not built
harness:
  lighthouse: false        # cut-5: Lighthouse is slow and flaky on laptops
release:
  watch:
    enabled: false         # cut-6: skip the 3-minute watch window
```

Keep `queue.parallel: false`. Keep `release.target.kind: local-preview` (Docker is not needed). Note: the `vision` pool is still probed at preflight even with the UI reviewer off, so a vision key (Gemini or OpenRouter) is still needed.

---

## 6. Troubleshooting (one row per doctor item)

| Doctor item / symptom | Fix |
|---|---|
| node FAIL | `nvm use 22` (>= 22.12) |
| build FAIL | `npm run build`; if tsc fails, someone's in-progress edit broke it: pull the last green commit |
| opencode FAIL | `npm ci` in the factory root |
| gitleaks / semgrep FAIL | install (section 2), open a new terminal, `where gitleaks` / `where semgrep` |
| chromium FAIL | `npx playwright install chromium` |
| .env FAIL | `cp .env.example .env`, fill the keys |
| pool FAIL "no model has a key" | set one of the listed key names |
| pool WARN "one model only" | add a key from the hint, else one 429 stalls that pool |
| OpenCode WARN "key is in .env but ..." | start with `node --env-file=.env dist/cli.js ...`; for z.ai also add `ZHIPU_API_KEY` |
| factory.config.yaml FAIL | the message names the key; remove typos / unknown keys |
| services FAIL (missing) | fill the named vars or set that service to `off` |
| port FAIL | stop the process on that port, or change `dashboard.port` / `release.previewPort` |
| dashboard build WARN | `cd dashboard && npm ci && npm run build`, or `dashboard.enabled: false` |
| target FAILs | redo section 3 (outside the repo, own git root, committed lockfile) |
| probe "down" / "no tool-calling" | key wrong, model id renamed or provider down: move a healthy model first in its pool in `models.yaml` or remove the bad one; rerun `--probe` |
| run stops at `understand` | read `<run>/logs/preflight.json` (`stop:` says which step) and `logs/install.log` |
| every card fails with opencode errors | OpenCode has no key (forgot `--env-file`) or the model id is unknown to OpenCode: try `node_modules/.bin/opencode run --model opencode/<id> "say hi"` with the env loaded |
| 429s everywhere | daily quotas spent (Gemini ~20/day, OpenRouter ~50/day): wait, or reorder pools to put NVIDIA/Groq first |
| preview fails to start | port 4400 busy, or `npm run build` fails in the target; see `<run>/release/` |

---

## 7. Fallbacks if the live run misbehaves on stage

1. Show the finished rehearsal run: `RUN_REPORT.md`, `status.md`, the target's git log, and the dashboard with `--target` pointing at it (`node dist/cli.js status --target "$DEMO"`).
2. Show the deterministic end-to-end test (fake models, real git and gates): `npx vitest run --project default test/e2e/pipeline.test.ts`.
3. `resume` a stopped run rather than starting a new one.
