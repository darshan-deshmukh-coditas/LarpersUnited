# M04 Test harness: TESTS

These tests come from §0, §1 idea 10, §7b and the §9 Fri AM "Done when". They are written before the code. They run against `test/fixtures/harness-site/` (pages with known problems) and the M00 sample app.

| ID | Asserts | Level | File |
|---|---|---|---|
| M04.T01 | `startApp(sampleApp, { mode: "dev" })` returns a base URL that answers 200, and `stop()` frees the port. The same works for `mode: "prod"` (build, then start) | integration | `src/harness/app-runner.test.ts` |
| M04.T02 | `startApp` fails with a clear error and the app log tail if the app doesn't answer within the timeout | integration | `src/harness/app-runner.test.ts` |
| M04.T03 | `HarnessReport` schema: a report with every section validates; finding keys are stable across two runs of the same page | unit | `src/harness/report.test.ts` |
| M04.T04 | Screenshots: each page gets a PNG at 375 px and at 1440 px wide, and the `wide.html` page is flagged `horizontalScroll: true` at 375 px [S8, S9] | integration | `src/harness/screenshots.test.ts` |
| M04.T05 | Crawler: on `dead-button.html` the dead button is a finding `dead-click`; on `console-error.html` the click gives `console-error`; on `server-error.html` the click gives `http-5xx`; on `clean.html` there are no findings (§7b "Every button does something") | integration | `src/harness/crawler.test.ts` |
| M04.T06 | Crawler skips external links and `data-harness-skip` elements, and uses a fresh browser context per page | integration | `src/harness/crawler.test.ts` |
| M04.T07 | Keyboard: on `unreachable.html` a control that can't be reached by Tab is a finding; a control with no visible focus is a finding; on `clean.html` Tab reaches every control and Enter activates the primary button [S9] | integration | `src/harness/keyboard.test.ts` |
| M04.T08 | axe: `low-contrast.html` gives a `color-contrast` violation at both widths; `clean.html` gives zero (WCAG 2.2 AA tags) [S9] | integration | `src/harness/axe.test.ts` |
| M04.T09 | autocannon: a fixture route with a 400 ms delay fails the p95 300 ms budget at 20 rps; a fast route passes (§7b PERF) | integration | `src/harness/perf.test.ts` |
| M04.T10 | **(cut-5)** Lighthouse mobile on `clean.html` reports LCP, and a page with a 3 s blocking script fails the 2.5 s budget (§7b PERF) | integration | `src/harness/perf.test.ts` |
| M04.T11 | Budgets come from config, and changing the p95 budget changes the verdict | unit | `src/harness/perf.test.ts` |
| M04.T12 | Baseline mode: findings recorded on the base commit are reported `existing` on the next run and don't set `ok: false`. A new finding on a new page sets `ok: false` (§0 "Broke nothing") | integration | `src/harness/report.test.ts` |
| M04.T13 | `harness.register({ name: "demo", run })` adds a `demo` section to the report, and its failing finding fails the run | integration | `src/harness/registry.test.ts` |
| M04.T14 | Journeys: a Playwright journey file runs with the console listeners attached, and a console error inside a journey is a finding | integration | `src/harness/run-harness.test.ts` |
| M04.T15 | **§9:** `runHarness` against the sample app's existing page and `GET /api/items` writes one `report.json` with `screenshots`, `crawler`, `keyboard`, `axe` and `perf` sections, and the screenshots are on disk | integration | `src/harness/run-harness.test.ts` |
| M04.T16 | Report text is masked (a secret in a console message never reaches `report.json`) | integration | `src/harness/run-harness.test.ts` |
