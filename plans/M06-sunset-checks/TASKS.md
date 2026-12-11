# M06 Sunset UI checks: TASKS

Do these one at a time, in order. Each task: write its tests first (red), implement, run `npm run check`, tick it.

### M06.01 Fixtures: fake Sunset and the Sunset sample app
- [x] Status
- **Files:**
  - `test/fixtures/fake-sunset/`: per-component entry points; an `eslint` export that re-exports the rule names from §7d with simple implementations; `tokens.json`; `styles.css`/`base.css`; a `SunsetProvider` that throws when an overlay opens without it and logs `[sunset-ui] … dropped` for `className`.
  - `test/fixtures/sunset-app/`
  - `test/support/patch-fixture.ts`
- **Tests:** used by every later task
- **Steps:**
  1. Build `sunset-app` from the M00 sample app, with the setup from §7d.
  2. Add `applyPatch(dir, name)` for the broken variants.
- **Done when:** `sunset-app` starts its dev server and renders its page and Dialog.

### M06.02 Setup check
- [x] Status
- **Files:** `src/gates/sunset-setup.ts`, `src/gates/sunset-setup.test.ts`
- **Tests:** M06.T08, M06.T09, M06.T10, M06.T11
- **Steps:**
  1. Write `checkSunsetSetup(repoDir, { changedFiles, pinned })`. It reads `package.json`, `.npmrc`, the app entry (found from `index.html` or `main.tsx`), changed files and the test config.
  2. Read `pinned` from `templates/sunset-version.txt`.
  3. Wrap it as `sunsetSetupGate` and register it with `gates.register`.
  4. Export it for the preflight station (M14).
- **Done when:** M06.T08–T11 pass.

### M06.03 Sunset lint gate
- [x] Status
- **Files:** `src/gates/eslint-sunset.config.mjs`, `src/gates/sunset-lint.ts`, `test/m06/sunset-lint.test.ts`
- **Tests:** M06.T01, M06.T02, M06.T03, M06.T04, M06.T07
- **Steps:**
  1. Write the config from §7d: ESLint 9, the typescript-eslint parser and `sunset.configs.recommended`.
  2. Run ESLint through its Node API on the card's changed `.jsx`/`.tsx` files with `--max-warnings 0`.
  3. Return `{ file, line, ruleId }` as evidence.
  4. Register the gate.
- **Done when:** M06.T01–T04 and M06.T07 pass. T01 also needs the existing typecheck gate from M03 to fail.

### M06.04 CSS semgrep check
- [x] Status
- **Files:** `src/gates/semgrep/sunset-css.yaml`, `src/gates/sunset-lint.ts` (add the CSS pass), `test/m06/sunset-css.test.ts`
- **Tests:** M06.T05
- **Steps:**
  1. Write semgrep rules for setting `--sunset-*`/`--sn-*`, for `gap` and `width`/`height` on Sunset card wrappers, and for `[data-slot` selectors.
  2. Run them only on changed `.css` files.
- **Done when:** M06.T05 passes.

### M06.05 Lint and setup baselines
- [x] Status
- **Files:** `src/gates/sunset-baseline.ts`, `test/m06/sunset-lint.test.ts`
- **Tests:** M06.T06
- **Steps:**
  1. Add a `sunset` hook to `baseline.capture` (M03) that records `sunsetLint` (file, rule, line-content hash) and the failing `sunsetSetup` checks.
  2. Make both gates subtract the baseline.
- **Done when:** M06.T06 passes.

### M06.06 Console check (S-2)
- [x] Status
- **Files:** `src/harness/sunset-console.ts`, `test/m06/sunset-console.test.ts`
- **Tests:** M06.T12
- **Steps:**
  1. Write `attachSunsetConsole(page)`, which records `console` messages containing `[sunset-ui]` and every `pageerror` for the whole journey.
  2. Write `assertClean()`.
  3. Attach it in every harness journey through `harness.register`.
- **Done when:** M06.T12 passes.

### M06.07 Screen checks S-1, S-3, S-5, S-6
- [x] Status
- **Files:** `src/harness/sunset-screens.ts`, `test/m06/sunset-screens.test.ts`
- **Tests:** M06.T13, M06.T14, M06.T16, M06.T17
- **Steps:**
  1. **S-1:** text-and-not-flat-colour check before and after each overlay trigger the M04 crawler reports.
  2. **S-3:** diff `package.json` against the run's start commit, plus a DOM class-name scan.
  3. **S-5:** compare the computed font to `tokens.json`.
  4. **S-6:** window-marker check on internal links, skipping the sign-in button.
- **Done when:** M06.T13, T14, T16 and T17 pass.

### M06.08 Screen checks S-4, S-7, S-8
- [x] Status
- **Files:** `src/harness/sunset-screens.ts`, `src/harness/sunset-screens.test.ts`, `test/m06/sunset-screens.test.ts`
- **Tests:** M06.T15, M06.T18, M06.T19
- **Steps:**
  1. **S-4:** no horizontal scroll at 375 px; every open overlay's bounding box, title and buttons are inside the viewport. Leave the Drawer assertion behind a flag until the pinned docs confirm it.
  2. **S-7:** axe with the WCAG 2.2 AA tags plus `heading-order` at both widths, and in dark mode when needed. Reuse M04's axe runner.
  3. **S-8:** check that M05's sign-in screenshots exist.
- **Done when:** M06.T15, T18 and T19 pass.

### M06.09 Screen baseline and the clean-page pass
- [x] Status
- **Files:** `src/harness/sunset-screens.ts`, `test/m06/sunset-screens.test.ts`
- **Tests:** M06.T20, M06.T21
- **Steps:**
  1. Record the failing S-ids per page and width in the preflight baseline.
  2. Report only new failures.
  3. Register `sunsetScreens` with `harness.register`, so integration (M08) runs it against the dev server.
- **Done when:** M06.T20 and M06.T21 pass. With that, every §9 "Sunset checks" done-when holds.

### M06.10 Live confirmation against the real package
- [ ] Status
- **Files:** `test/live/sunset-checks.live.test.ts`
- **Tests:** M06.T22
- **Steps:**
  1. Install the pinned package with `scripts/npm-login.sh && npm ci` in a copy of `sunset-app`.
  2. Re-run the key cases.
  3. Update `fake-sunset` if any rule name or token differs, and note it here.
- **Done when:** M06.T22 passes live.
- **Status note:** the test is written (`test/live/sunset-checks.live.test.ts`) and skips until `NPM_THERIXAI_USERNAME`/`PASSWORD` are in `.env`. Not yet run against the real package.
- **Already checked against the docs (read 11 Dec, signed in, v0.18.0):** the nine error and three warning rule names, the `sunset/*` config snippet, the `tokens.json` shape (`font.inter.$value[0]` = "Sunset Inter") and the dark attribute (`data-sunset-theme`) match `fake-sunset`. The docs also say Dialog and Sheet open as a bottom Drawer on phones, so `drawerOnPhone: true` can be switched on for S-4 once the pinned package confirms it.

### Fallback notes (services off)

- **M06.T22** (live) needs the real package and is skipped when `sunset` is not `on`. All other tasks run against `fake-sunset`.
