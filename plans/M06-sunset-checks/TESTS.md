# M06 Sunset UI checks: TESTS

These tests come from §7d and the §9 Fri AM "Sunset checks" row. They are written before the code.

**Fixtures**
- `test/fixtures/sunset-app/`: the M00 sample app with Sunset set up correctly: pinned version, `.npmrc`, both CSS files, the provider with `contrast="aa"` and `navigate`, one page built from `Page`/`PageHeader`/`Section`, one Dialog.
- Broken variants are made in each test by applying one small patch to a temp copy.
- `test/fixtures/fake-sunset/` stands in until registry access exists (see PLAN risks).

**Code gates**

| ID | Asserts | Level | File |
|---|---|---|---|
| M06.T01 | A Sunset component with `className` fails `sunsetLintGate` (`sunset/no-seal-bypass`) **and** the typecheck gate (§9 done when; UI-04) | integration | `test/m06/sunset-lint.test.ts` |
| M06.T02 | An `@mui/material` import fails `sunsetLintGate` (`sunset/no-foreign-ui-imports`; §9 done when; UI-01) | integration | `test/m06/sunset-lint.test.ts` |
| M06.T03 | A raw hex colour, an arbitrary Tailwind value and a `--sunset-*` override in a `.tsx` each fail (UI-06, UI-07) | integration | `test/m06/sunset-lint.test.ts` |
| M06.T04 | A `sunset/icon-weight` warning fails the gate because of `--max-warnings 0` (UI-11) | integration | `test/m06/sunset-lint.test.ts` |
| M06.T05 | The CSS semgrep check fails on `--sunset-x: red`, `gap: 8px` on a card wrapper and a `[data-slot=…]` selector in a changed `.css` file (UI-05, UI-07, UI-08) | integration | `test/m06/sunset-css.test.ts` |
| M06.T06 | A violation already in the baseline passes; the same rule on a new line fails (baseline) | integration | `test/m06/sunset-lint.test.ts` |
| M06.T07 | The gate uses the factory's own `eslint-sunset.config.mjs` even when the target's `eslint.config` doesn't include Sunset | integration | `test/m06/sunset-lint.test.ts` |
| M06.T08 | `sunsetSetupGate` fails on `"@coditas-ai/sunset-ui": "^0.x.y"` (§9 done when; UI-19) | unit | `src/gates/sunset-setup.test.ts` |
| M06.T09 | The setup check fails, one case each, on: an `_authToken` in the project `.npmrc`; a missing scope line; `styles.css` imported twice; `base.css` missing; a violet theme import; `data-sunset-base="off"` in a changed file; a provider without `contrast="aa"`; a missing `recharts` peer (UI-02, UI-18, UI-19) | unit | `src/gates/sunset-setup.test.ts` |
| M06.T10 | The setup check passes on `sunset-app`, and gives the same result whether called as a gate or from preflight | unit | `src/gates/sunset-setup.test.ts` |
| M06.T11 | With no Sunset installed, it returns `notInstalled: true` and fails a frontend card that isn't the setup card | unit | `src/gates/sunset-setup.test.ts` |

**Screen checks** (against the dev server)

| ID | Asserts | Level | File |
|---|---|---|---|
| M06.T12 | A `console.warn("[sunset-ui] className dropped")` during a journey fails S-2; an uncaught page error fails S-2 (§9 done when) | integration | `test/m06/sunset-console.test.ts` |
| M06.T13 | A page without `SunsetProvider` fails S-1 after the crawler opens its Dialog, and also fails S-2 (§9 done when; UI-03) | integration | `test/m06/sunset-screens.test.ts` |
| M06.T14 | S-3 fails when a run adds `antd` to `package.json`, and when the DOM has a `MuiButton-root` class; it ignores Sunset's own `@shadcn/react` | integration | `test/m06/sunset-screens.test.ts` |
| M06.T15 | S-4 fails at 375 px on a page with a 600 px-wide fixed element (horizontal scroll), and on an open overlay whose buttons are off-screen | integration | `test/m06/sunset-screens.test.ts` |
| M06.T16 | S-5 fails when `base.css` isn't imported (the body font doesn't match the `tokens.json` font) | integration | `test/m06/sunset-screens.test.ts` |
| M06.T17 | S-6 fails when the provider has no `navigate` (an internal link reloads the page and the marker is lost); the sign-in button is skipped | integration | `test/m06/sunset-screens.test.ts` |
| M06.T18 | S-7 fails on an icon-only button with no `aria-label` and on a skipped heading level, at both widths; it runs again in dark mode when `theme="system"` | integration | `test/m06/sunset-screens.test.ts` |
| M06.T19 | S-8 fails when the sign-in screenshots from login test 1 are missing, and passes when both exist | unit | `src/harness/sunset-screens.test.ts` |
| M06.T20 | The clean `sunset-app` page passes S-1 to S-8 at 375 and 1440 px (§9 done when) | integration | `test/m06/sunset-screens.test.ts` |
| M06.T21 | A screen failure in the preflight baseline doesn't fail integration; a new one on another page does | integration | `test/m06/sunset-screens.test.ts` |

**Live**

| ID | Asserts | Level | File |
|---|---|---|---|
| M06.T22 | **live:** with the real pinned package installed, T01, T02, T08 and T20 give the same results as with `fake-sunset` | live | `test/live/sunset-checks.live.test.ts` |
| M06.T23 | With `sunset: off` none of the Sunset gates or screen checks are registered, no Sunset baseline is written, and the generic console-error check still fails on a page error | unit | `src/gates/sunset-setup.test.ts` |
