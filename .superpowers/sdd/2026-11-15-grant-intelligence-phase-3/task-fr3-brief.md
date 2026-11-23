# FR-3: screen fixes from the screenshot review (ruling FR-aa)

The screenshot review is screens-review.md in this folder: 8 Important and 35 Minor findings, one per line, numbered here by its line in that file (L7 to L50). The screenshots are in screens/. Renan runs the desk alone and knows nothing about grants (memory: "Grants: no expertise"). Every screen must tell him what is true and what to do next. He sees these screens before Phase 3 goes live.

The spec is the authority for words and flows. Grep only the sections you need in docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md: §12 (assessments), §13 (guided mode), §16 (words).

## First, verify each finding

The reviewer read pictures, so some findings may come from test data, not code. For each one:
- open the code it names;
- find the data behind the screen in the spec that took the shot (tests/e2e/grants-*.spec.ts);
- decide whether it is real.

A finding that the data explains still gets fixed when the screen would mislead Renan with real data too. If it would not, write the evidence in the report and leave it. Never change a test's data just to hide a finding.

## Important: fix all eight, or show with evidence that it is not a defect

- **L7.** Phone tab row: the active customer tab is off screen. Scroll the active tab into view on load, or wrap the tabs. Shared component: check every page that uses it.
- **L8.** Coverage "Not covered. No official source is registered" beside counts that exist. Say both truths, for example "No official source registered; 1 program found by staff". Label a test-data row as test data, the way other screens do.
- **L9.** The Next.js dev indicator covers the Approve button in two shots. This is a screenshot problem, not an app problem.
  - In the shared screenshot helper of the grant specs (or each spec's `shot` function), hide Next.js's dev overlay before each capture, with a style rule on its portal element. Find the element name in node_modules/next/dist; do not guess it.
  - Do not change next.config.
- **L10.** Research section warnings run the heading into the body and end in ".:". Store or show only the section title, and strip trailing punctuation before the colon. If the stored heading is wrong at extraction, fix it there, with a unit case.
- **L11.** Eligibility "Needs verification. The findings below show what to settle", where the only finding is Met. Name what is unsettled, for example a fact awaiting verification, and its next step. The words come from the check's own data, never a guess. Unit case.
- **L12.** "2 missing items still open" (guide step 7) against "1 still missing" (Application Readiness). Count both from one definition. If they really count different things, name each thing in its words. Unit case.
- **L13.** "947 days left" on the application page against "December 13, 2026. 20 days left" on the strategy page. Use one deadline source, the earliest real deadline, on both pages. If both are kept, say which deadline each counts to. Unit case.
- **L14.** The brief's points say "The grant requires cost share or a match", while the application page scores "The grant requires no cost share". Find which one is wrong (src/lib/grants/research/needs.ts:32 against the scoring), drive both from the same fact, and test it.

## Minor: fix these

L16, L17, L18 (one-line meanings for the column words, in the house tooltip or hint pattern), L22, L23, L24, L25, L26, L27, L28, L29, L30, L31, L32, L33, L34, L35, L36, L37, L38, L39, L40, L41, L42, L43, L44, L45, L47, L48, L49 and L50.

Rules for some of them:
- **L26 (Approve active with no recorded check).** If the server already refuses, the button shows that it is disabled and why. If the server does not refuse, that is a real gap: add the refusal with its GR code (the next free code after GR059, with a CODE_MESSAGES entry and a row in the plan's error table), a pgTAP case, and the disabled button.
- **L44 (Grant Match "25 of 25").** Show the points against everything that could be scored, as spec §12 defines the display. Read §12 first.
- **L48 (the brief still recommends a letter that the client marked not needed).**
  - Find out whether accepting a missing item stales a ready or approved brief. If it should under §10's staleness list and does not, that is a real gap: stale it, in a new migration, with a pgTAP case.
  - If §10 leaves it out, add one line under the brief: "Built before <change>; build it again to include it."
- **L49 (comparable awards labelled "Verified fact").** The claim labels are binding. An award record gets the award label the spec gives it (§16), never "Verified fact". Format the amounts with thousands separators. Unit case.
- **L37 (raw failure codes).** Use plain words per code, and name the job kind. Reuse the per-kind words from FR-1's M-1, where they exist.
- **L40 (developer setup steps).** Collapse them under a heading such as "For whoever runs the deployment". Keep them.

## One more, from LIVE CHECK 14 (live-check-14-report.md)

- **L51.** The verification screen refuses a quote over 30 words. The limit itself is spec §-table "Quote limit for state and local pages: 30 words", so it stays. But the operator learns of it only from the refusal. TechCred's real who-may-apply sentence is 58 words.
  - Each quote field states the limit before anything is typed, in the house hint pattern: "Up to 30 words. Paste the part that says this."
  - The refusal words say the same.
  - No RED is needed.

## Not fixed (ruled)

- **L19.** The sidebar clip is a screenshot artifact; the retake covers it.
- **L20 and L21 ("licence").** The spelling stays: the spec's words and the database use it. Renan is asked at the look. L20's missing link is still fixed, and so is L21's missing next-step line: say who records the check and where.
- **L46.** The step title "Not ready for writing" stays (ruling FR-a, I-4). Drop only the repeated "Do this now" and "Ask the client" tags.

## Rules

- Words name no AI vendor, promise nothing and give no odds. Never "winning", "winners", "successful proposal" or "successful application".
- Any SQL goes in a new migration, `20261115005400_grants_screen_fixes.sql`. Re-create each changed function whole, from its newest body; grep every migration, including 005300 and 005310. Keep its security setting, `search_path ''`, revokes and grants. Regenerate types if the schema changes.
- TDD: RED first for every logic change (L10 to L14, L26, L44, L48, L49). Word-only changes need no RED, but update every test that asserts the old words. Grep tests/ for each old string.
- Follow the house UI. Read neighbouring components before adding any pattern.
- Runs:
  - the changed pgTAP files and the full `npm run test:db`, if SQL changed;
  - grants integration at --maxWorkers=1;
  - `npm test` once (only P5's 2 may fail);
  - typecheck with NODE_OPTIONS=--max-old-space-size=8192, and lint;
  - then, in ONE playwright run at 1 worker on ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 RESEND_MOCK_PORT=4796, every tests/e2e/grants-*.spec.ts, plus design.spec.ts and navigation.spec.ts. This refreshes every screenshot. In design.spec.ts and navigation.spec.ts, only design:375 and navigation:47 (the Next.js overlay baseline) and the tests behind them may fail.
  - Rerun any other failure alone.
- Never the full e2e suite (`npx playwright test` with no files). Never touch the e2e lock. Never `next upgrade`. When the webServer stops on its upgrade notice, rerun the same command.
- Commit by path: `fix(grants): screen fixes from the screenshot review (one deadline, one missing count, true labels, plain words)`, then a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. More than one commit is fine.
- Report to task-fr3-report.md:
  - each finding by line number: fixed (file:line), not a defect (with evidence), or ruled;
  - the RED and GREEN lines;
  - the run counts;
  - the list of screenshot files refreshed;
  - concerns.
