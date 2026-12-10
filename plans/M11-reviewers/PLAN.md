# M11 Reviewers: PLAN

## Goal

Give the factory "a second pair of eyes, ideally with different instructions" [S11]:
- four card reviewers run in parallel after the code gates pass (station 5);
- one acceptance reviewer checks the spec against the final diff (station 7).

Every reviewer runs on a model family different from the coder's. Every finding must cite evidence, or it is dropped. Findings become fix cards through the fixer (M07). A failed review sends the work back, never forward [S11].

## Spec references

- §2 stations 5 (card review) and 7 (acceptance); the agent roster rows for the standards, security, test, UI and acceptance reviewers
- §2 "each reviewer has its own prompt and checklist, and a model family different from the coder's" [S11]
- §0 rules table: "Built the right thing" [S8], "Safe: no leaked keys, no open doors" [S8], "Looks right on desktop and on a phone" [S8, S9]
- §4 router rule `reviewer_family_must_differ_from: coder`
- §7c AUTH-03, AUTH-05, AUTH-08 (reviewer checks)
- §7d "UI reviewer (vision model)": the five questions; UI-05, UI-09, UI-14, UI-17, UI-21
- §7e object-level authorization on every `:id` route (OWASP API #1)
- §9 Fri PM, the "Reviewers" row

## Depends on

- M02 (router: `router.call`, `router.pick(pool, { notFamily })`, `router.family`)
- M07 (`fixer.fromFailures`)
- M09 (`rulesFor(layers, packs)`)

It also reads M04/M06 output (`<run>/harness/report.json`, the S-1 to S-8 JSON) and M03 gate logs (the gitleaks and semgrep output). Until those exist, it uses fixture JSON.

## Scope

**In**
- **`src/agents/reviewers/`:** one module per reviewer, each with its own prompt file in `src/agents/prompts/` and its own checklist.
  - **Standards reviewer:** the diff plus only the rule cards matching the card's layers, from `rulesFor`.
  - **Security reviewer:** the diff, the security rule cards (including AUTH-POTATO), and the gitleaks and semgrep output from the code gate. It checks the OWASP API Top 10, secrets, injection and object-level authorization (BOLA).
  - **Test reviewer:** the test diff plus the card's criteria. Do the tests assert behaviour? Are 401, 403 and 400 covered?
  - **UI reviewer** (vision pool, **cut-2**): screenshots at 375 and 1440 px, the design mock, the axe JSON, the S-1 to S-8 JSON and the `UI-SUNSET` card. It answers only the five questions in §7d.
- **`reviewCard(card, diff)`:** runs the reviewers that apply to the card's layers in parallel and merges their verdicts. Wired into M03 as `hooks.review`.
- **The evidence filter:** a finding without `file` + `line`, or for the UI reviewer without `screenshot` + `page`, is dropped and logged as `review.finding_dropped`. Evidence that doesn't exist (a file not in the diff, a line beyond the end of the file, an unknown screenshot) is dropped too.
- **The family rule:** each reviewer is picked with `router.pick(pool, { notFamily: router.family(card.model) })`. If no model is left, the reviewer waits for budget and never falls back to the coder's family.
- **`acceptanceStation`** (station 7, Think-L): the spec, a summary of the final diff and the test report go in; pass or a list of gaps comes out. Gaps go through `fixer.fromFailures` and become fix cards.
- **Review envelopes:** written to `<run>/review/<cardId>.<reviewer>.json` and `<run>/review/acceptance.json`.

**Out**
- Running gitleaks, semgrep, axe or the screenshots. M03, M04 and M06 do that; reviewers only read the output.
- Turning findings into cards. That is M07's fixer; M11 only calls it.

## Design

```ts
// src/agents/reviewers/types.ts
type ReviewerName = "standards" | "security" | "tests" | "ui" | "acceptance"
type Finding = { reviewer: ReviewerName; ruleId?: string; severity: "blocker" | "major" | "minor";
                 file?: string; line?: number; screenshot?: string; page?: string; message: string }
type Verdict = { approved: boolean; findings: Finding[] }   // approved = no blocker/major after the evidence filter

// src/agents/reviewers/index.ts
reviewCard(card: Card, diff: CardDiff): Promise<Verdict>   // registered as M03 hooks.review
acceptanceStation: Station                                  // name: "review"
```

- **Which reviewers run** depends on the card's layers:
  - standards and tests always run;
  - security runs if the card touches a route, service, repo, auth or env file, or if gitleaks or semgrep reported anything;
  - UI runs if the card touches a page, form, table or overlay, and the harness produced screenshots.
- **Output** is Zod-validated JSON (`VerdictSchema`) through `router.call({ schema })`. The single repair retry is M02's.
- **Minor findings** don't block. They go into `RUN_REPORT.md` as notes.
- **Prompts are trimmed per model tier.** The stable prefix is the role prompt plus the output schema, so prefix caching works (§3).

## Done when

- Reviewers return file:line findings that become fix cards. This is the §9 "Reviewers" row.
- A seeded diff with a hard-coded secret, a `:id` route without an ownership check, and a test with no `expect` gets a blocker from the security reviewer (two findings) and from the test reviewer (one finding), each with file and line.
- A finding without evidence is dropped and never blocks a card.
- No reviewer ever runs on the coder's model family. A test with a one-family pool shows the reviewer waiting.
- The acceptance reviewer turns a spec criterion with no matching code into a gap, and the gap into a fix card.
- With cut-2 applied, a UI card still gets reviewed by the standards and test reviewers, and the axe, screenshot and crawler results still gate it.

## Risks

- **Free models hallucinate line numbers.** The evidence filter checks the line against the diff hunk, plus or minus 3 lines.
- **Vision models are on the scarcest budget** (Gemini Flash is about 20 requests a day). The UI reviewer runs once per UI card, not once per retry, unless the UI files changed.
- **Too many minor findings would flood the fix queue.** Only blockers and majors become fix cards.

## Fallback when a service is off

With `sunset: off`, the UI reviewer gets the screenshots, the mock and the axe report, and no `UI-SUNSET` card or S-1 to S-8 JSON. With `potato: off`, the security and standards reviewers do not look for `AUTH-POTATO` findings. Other reviewer duties, and the evidence rule, are unchanged.
