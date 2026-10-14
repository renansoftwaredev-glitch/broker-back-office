# Task 90 report: deadlines and installable app (EN178, R2)

**Status: DONE_WITH_CONCERNS**

## Commits (feat/automation-engine, on top of ed342ea)
- 263efe7 test(payments): the token-tamper check always changes the last character (flake fix, payments-authorizenet.test.ts:238)
- 2c3096a feat(db): state deadlines for funding clients, alerts at 60, 30 and 7 days
- ba4b71e feat(engine): state deadlines on Funding HQ and Agency HQ, Mark as done
- 45e09c6 feat(engine): installable web app (manifest, Trifecta icons)
- 3dd141d feat(db): state deadlines are private reference data, read through state_deadlines_due

## What was built
- `src/lib/funding/state-rules.json`: a `deadlines` list on 5 rules. Every date and source is in the research file (docs/research/funding/compliance-and-data.md); nothing invented:
  - TX `sales_based_broker`, one time, 2026-12-31, "register your business with the state", OCCC page.
  - CA `annual_report`, every year 03-15, "file the commercial financing annual report", with "Only for businesses this law covers: the source says who files." CCFPL annual-report page (10 CCR 1062).
  - VA (09-15, annual fee), CT (09-15, renewal), MO (01-31, broker renewal): renewals, shown only while the client holds that registration (`if_registered`).
- `src/lib/funding/deadlines.ts`: `parseDeadlines` (zod: https source required, exactly one of `due_on` and `every_year`, known kind), `STATE_DEADLINES`, `deadlineText` ("Texas: register your business with the state by Dec 31, 2026"), `renewsAfter`, `deadlineLine`.
- `src/lib/funding/rules.ts`: kind `annual_report` ("Annual report filed"). `STATE_RULES` leaves `deadlines` out, so `seedStateRules` still upserts only state_rules columns.
- Migrations:
  - 20261014112206_state_deadlines.sql: the registrations kind check gains `annual_report`. New `registrations.updated_by`, set by a trigger from `auth.uid()` (who; `updated_at` is when). The deadlines table is seeded. `public.state_deadlines_due(p_client_id, p_today)`. `private.state_deadline_alerts(p_today, p_client_id)`. Cron `state-deadlines` runs `7 * * * *`.
  - 20261014113056_state_deadlines_private.sql: the first version put the table in `public`, which failed rls.test (tests 1, 4, 6, 12, 68) and schema.test (27, 29), because every public table must be a tenant table. This migration moves it to `private.state_deadlines` and adds `private.state_deadlines_open` (unfiltered, used by the job). `public.state_deadlines_due` becomes a security definer filtered by `private.accessible_client_ids()` (aal2). It re-creates `state_deadline_alerts` from its newest body, with grants restated. No overloads; send_gate and call_record are untouched.
- Done rule: a registration of that state and kind that is not lapsed. For a yearly duty, its `renews_on` must also be later than this due date. "Mark as done" (`markDeadlineDone` in src/lib/actions/rules.ts, owners and admins) upserts the registration as active and sets the next year's date for a yearly duty.
- Alerts: for a duty due within 60 days and not past, the job takes the latest mark reached (60, 30 or 7 days). Each owner gets one `notification_add` alert per mark, keyed `deadline:<state>:<kind>:<due>:<mark>:<user>` and linking to Funding HQ. The first alert also creates one task "<State>: <what> by <date>" for the agency's first owner, due at 17:00 local time on the due date. Keys are checked against `public.notifications`, because notification_add's own step keys are trimmed after 7 days.
- UI: `src/components/funding/deadlines.tsx`, the "State deadlines" region:
  - Each line in plain words, with "Past due." for a missed one-time date.
  - "Official source for <State> (opens in a new tab)".
  - "Mark as done" for owners and admins, with an aria-label that names the line and client. A status line stays after the item goes.
  - Funding HQ always shows the region. Agency HQ shows it only when there are lines, names the client, and adds the install help line (iPhone: Safari, Share, Add to Home Screen; Android: Chrome menu, Install app).
- Install:
  - `src/app/manifest.ts`: name and short name "Trifecta", start_url "/", standalone, theme `#172338` (--primary) and background `#f7f9fc` (--background). A unit test converts the oklch tokens and checks they match.
  - Icons: `public/brand/app-icon-192.png` (from app-icon-512) and `app-icon-maskable-512.png` (the white mark inside the safe circle on the icon's navy).
  - `src/app/apple-icon.png` is now a 180 px version with the corners filled, because iOS shows transparent corners as black. Mark only; no "Credit Solutions" anywhere (a unit test checks).
  - `src/proxy.ts` no longer gates `/manifest.webmanifest`, because browsers fetch it without cookies.
  - No service worker.

## Tests (each run once, in this worktree)
- `npm run test:db`: **4910 passed / 99 files**. New: state_deadlines.test.sql, 30 tests.
- Unit (`npm test`): **4791 passed / 195 files**. New: tests/unit/funding/deadlines.test.ts (6) and tests/unit/design/manifest.test.ts (2); proxy-matcher.test.ts has 3 new cases.
- `npm run test:int`: **500 passed / 51 files**. New: tests/integration/deadlines.test.ts (2). It checks that the DB rows equal the JSON, and the 60/30/7 alerts with a fixed clock, one task, and nothing after Mark as done.
- typecheck: clean. lint: clean. build: clean (`/manifest.webmanifest` is static). gen:types: no diff.
- e2e: hq, funding-hq, funding-money, rules and the new deadlines specs: **29 passed**. The deadlines spec covers:
  - The Texas line on Funding HQ and Agency HQ.
  - The source link opens a new tab.
  - axe passes on both pages.
  - Mark as done clears the line and records the registration with `updated_by`.
  - The manifest is served with no session, and its icons resolve at the right sizes.
  - The page has the manifest link and apple-touch-icon.
  - CDP `Page.getAppManifest` reports no errors and `Page.getInstallabilityErrors` returns an empty list.
- `npm run demo:reset`: run after the e2e runs.
- Seen failing first:
  - deadlines.test.ts: the module was missing.
  - state_deadlines.test.sql: planned 29 tests, 0 ran before the migration.
  - rls.test and schema.test: the public-table design failed, which led to 3dd141d.
  - The integration sync test: date shape.
  - The integration test and the e2e spec were written after the code, so they were not seen failing against missing code.

## Untested / not built
- No real phone install was tried. Installability is checked through Chromium's CDP only; iOS was not tested.
- The registrations page does not show `updated_by` (who marked it). The data is recorded.
- The TX annual renewal and NMLS renewals ("Nov 1 to Dec 31", research D3) and UT's Dec 31 renewal are not included. The file gives no broker renewal date for TX, and UT's registration is the provider's, not the broker's.

## Concerns
1. **CA report applicability:** the research leaves open (question 5) whether a broker is a CCFPL "covered provider". The line shows for every funding client, with "Only for businesses this law covers: the source says who files." Renan or the lawyer packet should decide whether it stays.
2. **MO in force:** the MO renewal (Jan 31) shows only for clients with a recorded MO registration, and the research marks MO's in-force status as unverified.
3. **A missed yearly date rolls to next year** (for example, a VA fee missed on Sept 15 then shows next year's date). Only one-time dates stay listed as "Past due." until marked done.
4. **The health check will flag the new job as late:** it calls a job late if it has no run in pg_cron's history while health-check has been running longer than twice its schedule. After deploy, the new `state-deadlines` job could raise a "late" problem until its first run. It is hourly, so that lasts under an hour. The same applies to any new job.
5. **The CA line on Agency HQ is permanent:** every funding client (including the demo's) now shows the CA report line until it is marked done.
6. **A migration was moved after its commit:** the table was created in public in 2c3096a and moved to private in 3dd141d (never edit a committed migration). Squash at re-stamp time if wanted.
