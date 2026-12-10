# M04 Test harness: PLAN

## Goal

Build the testing machinery that proves the feature works the way a user meets it:
- screenshots on a phone and on a desktop;
- real clicks on every button and link;
- a keyboard-only journey;
- accessibility checks;
- speed checks.

The output is one JSON report. M05 and M06 plug in their own checks, and the integration and deploy stations (M08 and M12) run it. Problems already on the base branch are recorded once, and only new ones fail.

## Spec references

- §1 idea 10: "The harness is most of the work [S9]. The testing machinery (phone and desktop screenshots, real clicks, accessibility, speed) is built before smarter prompts."
- §0 rules table: "Works end to end … real user journeys [S8]", "Looks right on desktop and on a phone [S8, S9]" (Playwright at 375 px and 1440 px), "Real clicks: every plan and button [S9]" (click-crawler), "Accessible [S9]" (axe + a keyboard-only journey), "Fast enough [S8]" (autocannon on new routes, Lighthouse on new pages), "Broke nothing [S8]" (baseline)
- §7b, the rows:
  - "Fast enough": new API p95 under 300 ms at 20 rps locally; new page LCP under 2.5 s on the mobile profile.
  - "Works with a keyboard": axe with zero violations + a keyboard-only Playwright journey.
  - "Every button does something": click every button and link; fail on console errors, 5xx responses or dead clicks.
- §8 Checks: Playwright + axe, autocannon, Lighthouse CI
- §9 Fri AM row (test harness)

## Depends on

- M01: run store, events, truncate and mask.
- M00: the sample app.

## Scope

**In**
- **`startApp(target, { mode: "dev" | "prod" })`:** starts the target's dev server or production build via its `package.json` scripts, waits until the base URL answers and returns `{ baseUrl, apiUrl, stop }`. M06's screen check needs dev mode, and M12 needs prod mode.
- **`runHarness({ baseUrl, apiUrl?, pages, routes?, journeys, widths: [375, 1440], baseline?, journeysOnly? })`:** with `journeysOnly: true` it runs only the journeys (M12 smoke on the preview). It writes `<run>/harness/report.json` and the screenshots under `<run>/harness/shots/`.
- **Report sections:**
  - **`screenshots`:** every page at each width (full page, PNG), with the path, the width and whether the page has a horizontal scroll.
  - **`crawler`:** on each page, click every visible button and link (skipping external links and anything marked `data-harness-skip`). A click fails on a console error, a page error, a 5xx response or a dead click: no navigation, no DOM change, no network request and no dialog within 1 s.
  - **`keyboard`:** Tab through the page. Every interactive element must be reachable and have a visible focus, and Enter or Space must activate the primary action. It also runs any journey marked `keyboard: true` with keys only.
  - **`axe`:** `@axe-core/playwright` with WCAG 2.2 AA tags at both widths, zero violations. M06's S-7 adds `heading-order` and the dark-scheme pass.
  - **`perf`:**
    - autocannon on each new API route: 20 rps for 10 s, p95 under 300 ms;
    - Lighthouse (mobile profile) on each new page, with LCP under 2.5 s. **(cut-5)**
    - Budgets are read from config, which mirrors `rules/coditas/PERF.md` (M09). The defaults come from §7b.
- **Journeys:** Playwright scripts (`journeys/*.spec.ts` in the run folder or the vault) run with the harness's browser and console listeners attached.
- **`harness.register(check)`:** a check is `{ name, run(page, ctx) → { ok, findings } }` and becomes its own report section. M05 adds the login tests and M06 adds S-1 to S-8.
- **Baseline mode.** `runHarness({ …, mode: "baseline" })` on the base commit records every finding with a stable key (`section | page | selector | rule`) in `<run>/harness/baseline.json`. Normal runs mark findings as `new` or `existing`, and only `new` ones set `ok: false` (§0 "Broke nothing").
- **Fixture site** `test/fixtures/harness-site/`: static pages with known problems (a dead button, a console error, a 5xx button, low contrast, an unreachable control, horizontal scroll at 375 px), plus one clean page. It proves each check fails and passes.

**Out**
- Which pages and routes count as "new" (M08 and M14 pass that in from the card diff).
- Login tests and the Potato stub (M05).
- Sunset checks S-1 to S-8 (M06).
- The UI reviewer's judgement on screenshots (M11).

## Design

```
src/harness/
  app-runner.ts     startApp / stop, readiness wait, port pick, logs to <run>/logs/app-*.log
  report.ts         HarnessReport Zod schema, finding key, baseline compare, write report.json
  registry.ts       register(check), built-in checks list
  browser.ts        Playwright launch, per-page context with console/pageerror/response listeners
  screenshots.ts    375 + 1440, full page, scrollWidth check
  crawler.ts        click-every-control, dead-click detection (MutationObserver + network + URL + dialog)
  keyboard.ts       tab order, focus-visible, activation
  axe.ts            @axe-core/playwright, WCAG 2.2 AA tags
  perf.ts           autocannon (routes), Lighthouse CI (pages, cut-5)
  run-harness.ts    runHarness(): start listeners → checks per page/width → journeys → report
```

**A finding:** `{ key, section, page, width?, selector?, rule, message, evidence: { screenshot?, log? }, status: "new" | "existing" }`

## Done when

- **§9 Fri AM:** the harness runs against an existing page and route of the sample app and writes one JSON report.
- Each check fails on its bad page in the fixture site and passes on the clean page.
- A problem present in baseline mode is reported as `existing` and doesn't fail the run; the same problem on a new page fails.
- A check added with `harness.register` shows up as its own section.

## Risks

- **Crawling a page with destructive buttons** (delete, logout) can change the app's state. Crawl in a fresh browser context per page, reseed the app between pages where the target has a seed script, and honour `data-harness-skip`.
- **Lighthouse is slow and flaky on a shared laptop.** It is cut-5, and autocannon stays.
- **Playwright browsers must be installed** (`npx playwright install chromium`). Preflight (M14) checks this.

## Fallback when a service is off

The harness has no dependency on Potato or Sunset. With `sunset: off` the generic checks are the whole UI check: screenshots at 375 and 1440 px, click-crawler, keyboard journey, axe, and a console-error and page-error check that fails on any uncaught error (it does not look for `[sunset-ui]`). Make that generic console check a built-in here, so M06's `sunset-console` only adds the `[sunset-ui]` match on top.
