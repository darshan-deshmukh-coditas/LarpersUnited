# M04 Test harness: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M04.01 Fixture site
- [x] Status
- **Files:** `test/fixtures/harness-site/*.html`, `test/fixtures/harness-site/server.ts`
- **Tests:** used by M04.T04–T10
- **Steps:**
  1. Write static pages: `clean.html`, `dead-button.html`, `console-error.html`, `server-error.html` (its button calls a route that returns 500), `low-contrast.html`, `unreachable.html` and `wide.html`.
  2. Write a tiny server that serves them, plus `/api/fast` and `/api/slow` (400 ms).
- **Done when:** the server starts in a test and serves every page.

### M04.02 App runner
- [x] Status
- **Files:** `src/harness/app-runner.ts`, `src/harness/app-runner.test.ts`
- **Tests:** M04.T01, M04.T02
- **Steps:**
  1. Pick a free port and run the target's `dev`, or `build` + `start`, script with the port in the env.
  2. Poll the base URL until it answers 200 or the timeout passes.
  3. Write the masked app logs to `<run>/logs/app-<mode>.log`.
  4. Make `stop()` kill the whole process tree (which matters on Windows).
- **Done when:** M04.T01 and M04.T02 pass.
  - Note: `startApp` also takes `runDir` (log file), `port`, `readyPath` and `scripts`. The sample app's `vite.config.ts` now reads `PORT` (strict) and `API_URL`, since Vite ignores `PORT` by default. In dev mode `apiUrl` equals `baseUrl` (Vite proxies `/api`).

### M04.03 Report schema, registry and browser setup
- [x] Status
- **Files:** `src/harness/report.ts`, `src/harness/registry.ts`, `src/harness/browser.ts`, tests
- **Tests:** M04.T03, M04.T13
- **Steps:**
  1. Write the Zod `HarnessReport` and `Finding` schemas.
  2. Write `findingKey()`.
  3. Write `register(check)`.
  4. Write the Playwright launch with per-page listeners for `console`, `pageerror` and `response` (status ≥ 500), which collect findings.
- **Done when:** M04.T03 and M04.T13 pass.
  - Note: `tsconfig.json` now includes the `DOM` lib because the in-page code passed to `page.evaluate` is type-checked. Console errors that Chrome logs as "Failed to load resource" are skipped (5xx is reported by the response listener, and a missing favicon is not a finding).

### M04.04 Screenshots
- [x] Status
- **Files:** `src/harness/screenshots.ts`, test
- **Tests:** M04.T04
- **Steps:** for each page and width (375, 1440), take a full-page PNG to `<run>/harness/shots/<page>-<width>.png` and record whether `scrollWidth > innerWidth`.
- **Done when:** M04.T04 passes.

### M04.05 Click-crawler
- [x] Status
- **Files:** `src/harness/crawler.ts`, test
- **Tests:** M04.T05, M04.T06
- **Steps:**
  1. Collect the visible `button`, `a[href]`, `[role=button]` and `[role=link]` elements, skipping external links and `data-harness-skip`.
  2. For each one, in a fresh context, click it and watch for 1 s: a URL change, a DOM mutation, a network request or a dialog.
  3. Record a dead click if none of those happen.
  4. Collect console errors, page errors and 5xx responses as findings.
- **Done when:** M04.T05 and M04.T06 pass.

### M04.06 Keyboard journey
- [x] Status
- **Files:** `src/harness/keyboard.ts`, test
- **Tests:** M04.T07
- **Steps:**
  1. Press Tab until focus cycles, recording the focused elements.
  2. Compare them with the interactive elements; any that were never focused is a finding.
  3. Check focus visibility (computed outline or box-shadow differs from the unfocused state).
  4. Press Enter on the primary button and expect the same effect as a click.
- **Done when:** M04.T07 passes.

### M04.07 axe check
- [x] Status
- **Files:** `src/harness/axe.ts`, test
- **Tests:** M04.T08
- **Steps:** run `@axe-core/playwright` with `wcag2a`, `wcag2aa`, `wcag21aa` and `wcag22aa` at both widths. Each violation node becomes a finding.
- **Done when:** M04.T08 passes.

### M04.08 Perf: autocannon
- [x] Status
- **Files:** `src/harness/perf.ts`, test, `src/harness/budgets.ts` (defaults from §7b, overridable by config)
- **Tests:** M04.T09, M04.T11
- **Steps:** run autocannon at 20 rps for 10 s on each route in `routes`, and record p95. A p95 over budget is a finding.
- **Done when:** M04.T09 and M04.T11 pass.
  - Note: budgets live in `factory.config.yaml` under `harness.budgets` (`apiP95Ms`, `apiRps`, `apiDurationSeconds`, `lcpMs`), defaulting to the �7b numbers. autocannon has no p95, so each response time is collected and the p95 computed here.

### M04.09 (cut-5) Perf: Lighthouse
- [x] Status
- **Files:** `src/harness/perf.ts`, test
- **Tests:** M04.T10
- **Steps:** run Lighthouse with the mobile profile on each page in `pages` marked new, and record LCP. An LCP over budget is a finding.
- **Done when:** M04.T10 passes.

### M04.10 `runHarness`, journeys and baseline mode
- [x] Status
- **Files:** `src/harness/run-harness.ts`, test
- **Tests:** M04.T12, M04.T14, M04.T15, M04.T16
- **Steps:**
  1. For each page and width, run the built-in checks, then the registered checks, then the journeys.
  2. Merge the findings and compare them with `baseline.json` when given, marking each `new` or `existing`.
  3. In baseline mode, write `baseline.json` instead.
  4. Write the masked `report.json` and emit `harness.start`, `harness.end` and `harness.finding` events.
- **Done when:** M04.T12 and M04.T14–T16 pass. M04.T15 is the §9 Fri AM "Done when".
  - Note: `runHarness` takes a required `runDir`, plus optional `runId`, `events`, `budgets`, `lighthouse` and `browser`. A journey is a file that default-exports `(page, ctx)` (optional `name` and `keyboard` exports) or a `Journey` object, not a `@playwright/test` spec. A `keyboard: true` journey fails with `journey-used-mouse` if a real mouse click happens. Findings are de-duplicated by key within a section, so the same problem at 375 and 1440 px is one finding.
