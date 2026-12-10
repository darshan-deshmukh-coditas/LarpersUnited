# M06 Sunset UI checks: PLAN

## Goal

Turn "Screens use Sunset UI" [S12] from a wish into checks that run with no human. There are three parts:
- **code gates** read files: Sunset's own ESLint rules, TypeScript and the setup check;
- **screen checks** look at the running dev server at 375 and 1440 px: the console check and S-1 to S-8;
- **baselines** mean old screens never fail a card. Only new problems do.

## Spec references

- §7d Sunset UI: setup facts, the shipped ESLint rules, rule card UI-01 to UI-21, the setup check, screen check S-1 to S-8, "If the codebase doesn't use Sunset yet"
- §7b "Screens use Sunset UI" [S12]
- §0 rules table, the rows "Looks right on desktop and on a phone", "Accessible" and "Follows our rules"
- §2 station 0 (registry 401 stops the run), station 4 (code gates)
- §9, the Fri AM row "Sunset checks"

## Depends on

- **M03:** `Gate`, `gates.register`, `baseline.capture`.
- **M04:** `harness.register`, Playwright, screenshots, axe and the click-crawler (which finds overlay triggers and internal links).
- **M00:** `templates/sunset-version.txt` and registry access. Without access, the live tests wait.

## Scope

**In**
- **`src/gates/eslint-sunset.config.mjs`:** `sunset.configs.recommended` with the typescript-eslint parser, for `**/*.{jsx,tsx}`. It is kept in the factory, so it works even when the target's lint config (a protected path) doesn't include it.
- **`sunsetLintGate`:** runs that config with `--max-warnings 0` on the `.jsx`/`.tsx` files a card changed, compares against the baseline and fails on new violations only.
- **CSS semgrep check:** for UI-07 (no `--sunset-*`/`--sn-*` set), UI-08 (no own `gap`, no card size) and UI-05 (no `data-slot` selectors) in changed `.css` files. It is part of `sunsetLintGate`.
- **`src/gates/sunset-setup.ts` (`sunsetSetupGate`):** reads files, not screens. It also runs at preflight. It checks that:
  - `package.json` pins the exact Sunset version from `templates/sunset-version.txt` (no `^` or `~`) and has the peers `react`/`react-dom` 19.2+ and `recharts` 3.8+;
  - `.npmrc` has the scope line and no `_authToken`;
  - `styles.css` and `base.css` are each imported exactly once, at the app entry;
  - no theme file (lime, outfit or violet) is imported;
  - no changed file sets `data-sunset-base="off"`;
  - the provider sets `contrast="aa"` (UI-18);
  - the Jest `transformIgnorePatterns` line is present if the repo uses Jest.
- **`src/harness/sunset-console.ts`:** listens to `console` and `pageerror` for a whole journey. It fails on any message containing `[sunset-ui]` and on any page error (S-2).
- **`src/harness/sunset-screens.ts`:** S-1 to S-8 against the **dev server**, at 375 and 1440 px.
- **Baselines** for lint, setup and screens, recorded at preflight on the base branch.

**Out**
- Generating the `UI-SUNSET.md` rule card and `ui-sunset.checkers.yaml` (M09).
- The UI vision reviewer that judges UI-09, UI-17, UI-21 and the mock match (M11).
- The setup card itself. The planner makes it (M07) and a coder builds it.

## Design

```ts
// src/gates/sunset-lint.ts
sunsetLintGate: Gate  // name "sunset-lint"; evidence = [{ file, line, ruleId }]; uses baseline.sunsetLint
// src/gates/sunset-setup.ts
sunsetSetupGate: Gate // name "sunset-setup"; evidence = [{ check: "pinned-version" | "npmrc" | "css-imports" |
                      //   "theme-file" | "base-off" | "contrast-aa" | "peers" | "jest-transform", file, detail }]
checkSunsetSetup(repoDir, { changedFiles?, pinned }) → SetupResult   // shared by gate + preflight
// src/harness/sunset-console.ts
attachSunsetConsole(page) → { messages(): ConsoleHit[], assertClean(): CheckResult }   // S-2
// src/harness/sunset-screens.ts
sunsetScreens: HarnessCheck  // name "sunset-screens"; per page × width: { id: "S-1".."S-8", ok, detail, screenshot? }
```

**Screen checks (§7d), all run with no human and no model:**

| ID | How |
|---|---|
| S-1 | The body has visible text, and the screenshot isn't one flat colour, before and after each overlay trigger the crawler opens (catches a missing provider) |
| S-2 | `sunset-console` over the whole journey: no `[sunset-ui]` message, no uncaught error |
| S-3 | Every dependency the run added to `package.json` is listed in some card's allowed changes, and none is another UI kit or icon set. The DOM has no `Mui`, `ant-` or `chakra-` class names. Sunset's own `@shadcn/react` is ignored. |
| S-4 | At 375 px: `scrollWidth ≤ innerWidth`; every open overlay fits the viewport with its title and buttons visible. The Drawer-on-phone assertion is added only if the pinned `agents/components/` says so (open item). |
| S-5 | The computed `font-family` of body text matches the font token in the package's `tokens.json` |
| S-6 | Set `window.__factoryMarker`, click each internal link (except the sign-in button) and check the marker survives |
| S-7 | `@axe-core/playwright` with WCAG 2.2 AA tags plus `heading-order`, zero violations at both widths; again with `colorScheme: "dark"` if the app uses `theme="system"` or `"dark"` |
| S-8 | The sign-in page screenshots exist at both widths, taken by login test 1 (M05) |

**Baselines.** `baseline.capture` (M03) calls a `sunset` hook that records:
- `sunsetLint`: violations by file, rule and a line hash, so moved lines still match;
- `sunsetSetup`: the failing setup checks on the base branch;
- `sunsetScreens`: the failing S-ids per page and width.

A card, or the integration run, fails only on entries that aren't in the baseline.

**No Sunset in the repo yet** (open question 8):
- `checkSunsetSetup` returns `notInstalled: true`, and preflight records it.
- Until the setup card commits, `sunsetSetupGate` passes for cards with no frontend layer and fails for frontend cards that come before the setup card. The plan checker (M07) prevents that order anyway.

## Done when

- **From §9 (Fri AM):**
  - a component with `className` fails lint and typecheck;
  - a page without the provider fails the console check and S-1 when an overlay opens;
  - a `[sunset-ui]` warning fails S-2;
  - an MUI import fails lint;
  - a `^` version range fails the setup check;
  - a clean sample page passes at 375 and 1440 px.
- A violation that is already in the baseline doesn't fail a card, and a new one does.
- `sunsetSetupGate` runs at preflight and gives the same result as in the code gate.

## Risks and open items

- **Registry access.** All fixtures that install Sunset need it (M00.07). Until then, the gate and setup tests use a fake package in `test/fixtures/fake-sunset/` that copies the entry points, the `eslint` export and `tokens.json`. Live tests confirm against the real one.
- **Rule names.** The ESLint rule names come from the docs read on 10 Dec. If the pinned version renames one, the gate still runs `recommended`, and only the tests that name rules change.
- **S-4 on phones.** Whether a Dialog or Sheet becomes a bottom Drawer on a phone isn't in the docs read. It is added only once the pinned `agents/components/` confirms it.

## Fallback when a service is off

With `sunset: off` this whole module is inert: `sunsetLintGate`, `sunsetSetupGate`, `sunset-console` and S-1 to S-8 are not registered, and no Sunset baselines are captured. The generic harness checks (M04) still run, including a plain console-error and page-error check that does not look for `[sunset-ui]`. Built and tested against `fake-sunset` first, so only T22 (live) needs the real package.
