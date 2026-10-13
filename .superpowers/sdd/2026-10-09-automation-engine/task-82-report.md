# Task 82 report: team alerts in the app and to the assigned person (texts to the team not built, EN136)

Status: DONE_WITH_CONCERNS (all built and green; concerns below). Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch
feat/automation-engine, BASE ef83073. Not pushed.

Commits (staged by path, one trailer each):
- b5d8cc2 feat(db): team alerts table, notification_add with de-duplication and an hourly cap, the assigned person, daily trim
- a87ea7b feat(engine): Notify the team tells the assigned person and adds alerts in the app, once per step
- 99eea3b feat(alerts): the alerts bell in the top bar and the Alerts page with Mark all read
- 59212d5 fix(engine): Notify the team's task and alert keep no link token from the message
- d6e4848 fix(alerts): the bell's live region has no status role, so each page keeps its one status message

## Verify first / EN136

task-82-verify.md (28 rows) found no A2P use case for a business's own staff; ruling EN136 applied: the text channel is NOT built. No
alert-phone form (`src/components/alert-phone-form.tsx` not created), no `agency_members.alert_phone` / `alert_sms_on_at`, no
`member_alert_sms_set`, no `staff_sms_check` / `staff_sms_sent` / `private.staff_sms_log`, no SMS path in internal_notice, no change to
`src/lib/connectors/sms.ts` or `src/lib/connectors/twilio/sms.ts`. The step card's "How" field says "Texts to the team are not available yet."
(help words only; "sms" is not an accepted channel). A pgTAP check pins that no `agency_members.alert*` column exists.

## Built, file by file

### SQL: `supabase/migrations/20261013085325_team_alerts.sql` (made with `npx supabase migration new team_alerts`)
- `public.notifications`: id, client_id (FK clients, cascade), user_id (FK auth.users, cascade), workflow_id (plain bigint, de-duplication
  only), text (1–300), link (`^/clients/[0-9]+/`), repeats (≥ 1), read_at, last_at (list order), engine_key, created_at, updated_at
  (set_updated_at trigger); `unique (client_id, engine_key)`; index `(user_id)` (EF28). RLS: select and update policies
  `user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids()))` (aal2 and Deleted clients come from
  the helper); grants: authenticated select + column `update (read_at)`; service_role full; anon nothing.
- `private.notification_keys (client_id, engine_key)` PK: every step key an alert was added for, so a retried step adds nothing even after
  its alert was counted into an earlier one.
- `public.notification_add(p_client_id, p_user_id, p_text, p_link, p_engine_key, p_workflow_id default null)` (definer, service role only):
  22023 for blank text, no key, a `more:` key or a link outside `/clients/<that client>/`; nothing for a Deleted client or a member not in
  `private.client_ids_of`; per member+client advisory lock; key once; same text + same workflow within 10 min [A] → `repeats + 1`, unread
  again, `last_at` now; ≥ 50 [A] alerts in the last hour for the member and client → one summary row per hour
  ("More alerts came in this hour than are listed one by one.", link `/clients/<id>/workflows`, key `more:<user>:<hour>`, counted in
  repeats); text stored through `private.redact_text` (link tokens, SSNs, card numbers) and cut to 300.
- `public.engine_assigned_member(p_client_id, p_contact_id, p_opportunity_id)` (definer, service role only): the deal's owner when a deal
  is given, else the contact's owner, null when none or when that person no longer reaches the client.
- `private.alerts_trim()` + cron `alerts-trim` `'47 3 * * *'`: alerts whose last_at is older than 13 months; step keys older than 7 days [A].
- Tests: `supabase/tests/team_alerts.test.sql` (41). Guards: rls.test.sql (fixture row of M in A; verbs `SELECT,UPDATE`), schema.test.sql
  (read-only grant branch + sentence), access.test.sql (A and B one row each for SA, M, D; C one for M2).

### TypeScript
- `catalog.ts` internal_notice params: `{ to: "owners_and_admins" | "assigned" | { user_id }; channels: ("task" | "email" | "in_app")[]
  (1–3, unique, default ["task", "email"]); message?: 1–300 }`; textFields ["message"]; fields Who / How (checkboxes) / Message; sentence
  "Tell <who> with a task, an email and an alert in the app".
- `registry.ts`: `ParamField.ticked` (a multi-checkbox's ticks before the step has a value); OPTION_WORDS task "Task", in_app "In the app".
- `step-card.tsx`: "The assigned person" in the Who select; the multi-checkbox shows `ticked` when the step has no value yet.
- `step.ts`: `renderFields` (shared by internal and outside steps): an outside step's text fields get their placeholders filled before
  runOutside (only internal_notice has one).
- `executors.ts`: `noticeUsers` (owners and admins / one member / the assigned person via engine_assigned_member, else owners and admins with
  note ASSIGNED_NONE); the task only when "task" is ticked, titled by the message (redacted) else Task 21's words, assigned to the one person;
  one `notification_add` per person (at most 50 per step) with key `alert:<step key>:<user>`, text = message else
  `The workflow "<name>" asks you to follow up.`; the email only when "email" is ticked, in Task 21's words (the "A task was added" sentence
  only when a task was); the done step carries ASSIGNED_NONE.
- `describe.ts`: REASON_TEXT ASSIGNED_NONE "nobody is assigned, so owners and admins were told"; the done line reads
  "Done: Notify the team (nobody is assigned, so owners and admins were told)".
- `src/lib/actions/alerts.ts`: `markAllAlertsRead()` (session client, RLS, `read_at is null` filter, dbFailure).
- `src/components/notification-bell.tsx`: `NotificationBell` (PopoverTrigger button, `aria-label` "Alerts, N unread" / "Alerts", 40 px,
  badge aria-hidden, an sr-only aria-live=polite region (no status role, see d6e4848) that announces a change of the count after the first read; reads count + latest 5
  with the browser client on mount, every 60 s while visible, when opened, and on "alerts-changed"; a link click closes it; "See all alerts");
  `AlertLine` (text as link, "(N times)" or "N not listed." for the summary line, "New", client name and time in the client's zone);
  `MarkAllRead` (form method post, one click, status "All alerts are marked read.", tells the bell, refreshes).
- `src/app/(app)/alerts/page.tsx`: h1 "Alerts", Mark all read, newest 200 by last_at, empty state.
- `top-bar.tsx`: the bell before the account menu.

### Tests
- Unit: definition.test.ts "Notify the team" (3: older { to } reads as task and email; assigned/in_app/message and sentences; limits);
  registry.test.ts samples now the stored shapes (+1 assigned sample); describe.test.ts NOT_REASONS + `YYYYMMDDHH24` (the migration's
  date pattern).
- Integration `tests/integration/engine-alerts.test.ts` (5): assigned person once even when the step is retried (email fails once:
  TRANSIENT hold, then done; one alert, one task, one email; read through the member's session, not the owner's); nobody assigned
  (no owner, and an owner who does not reach the client) → owners and admins, ASSIGNED_NONE and its words; older step → task + email,
  no alert; same alert three times in a burst → one row ×3; a `{{unsubscribe.link}}` in the message → "[unsubscribe link]" in task and alert.
- e2e `tests/e2e/alerts.spec.ts` (2): bell "Alerts, 2 unread" → new alert shows when opened ("Alerts, 3 unread"), axe, See all alerts,
  list newest first with link and client, Mark all read → status, bell "Alerts", button gone; 375 px: bell ≥ 24 px, no sideways scroll, axe.

## TDD evidence
- RED: pgTAP team_alerts aborted (`function public.notification_add(...) does not exist`, 0/41) and rls.test.sql aborted on the missing
  table; unit definition.test.ts 3 failed / 75 passed; integration 4/4 failed (INVALID_DEFINITION, PGRST205); e2e failed in beforeAll
  (notification_add missing). After the redaction fix's test was added, reverting the fix made it fail (task title kept the /u/ token).
- GREEN: pgTAP team_alerts + rls + schema + access 186/186 at once; unit definition 78/78; automation unit 970/970 (after the registry
  samples and the describe exemption); integration 5/5; e2e alerts 2/2.

## Deviations (and why)
1. EN136: no texts (brief's alert_phone, member_alert_sms_set, staff_sms_check/sent, staff_sms_log, alert-phone-form, sms.ts and twilio
   sms.ts changes, "sms" channel, STAFF_SMS_* reasons, the brief's SMS pgTAP/integration/e2e cases) — all dropped. The e2e "turns on alert
   texts" test became "sees a new alert under the bell and marks them all read"; the integration "has not switched texts on" case became
   the burst de-duplication case.
2. `notification_add` has a sixth parameter `p_workflow_id` (default null): carry 3 de-duplicates per workflow.
3. Extra columns `workflow_id`, `repeats`, `last_at` and the private `notification_keys` table: carry 3 (count, unread again, order) and
   exact once-per-key after a merge.
4. `engine_assigned_member` added (service role): "reaches the client" needs `private.client_ids_of`.
5. channels uses zod `.default(["task", "email"])` instead of a preprocess (same reading of Task 21's { to }); `message` is optional
   (absent = Task 21's words).
6. The bell's label is the brief's "Alerts, 3 unread" (carry 6 says "Alerts, 3 new"; the carries say exact values stay in the brief).
7. The email stays Task 21's (no message, no contact data); the message goes to the task title and the alert.
8. Rendering of text fields now also runs for outside steps (step.ts); only internal_notice has one.
9. Bell freshness: a 60-second poll in the browser (the engine ticks each minute), plus a read when the bell opens — not realtime.
10. Extra files beyond the brief's list: registry.ts, step.ts, registry.test.ts, describe.test.ts. Not touched: sms.ts, twilio/sms.ts,
    alert-phone-form.tsx (EN136).

## Concerns for later tasks / for Renan
- Staff texts wait for a registered internal-alert campaign path (EN136; lawyer list).
- The 10-minute window counts from the first alert, so a steady stream gives one row every 10 minutes; the 50-an-hour cap counts rows, not
  repeats [A].
- The summary row's hour is the clock hour while the cap is a rolling hour, so a burst across an hour boundary can make two summary rows.
- "Assigned" for a deal with no owner is nobody (owners and admins told), not the contact's owner — the brief's literal reading.
- Roles beyond owner/admin and teams wait for teams (#1e, O8), as the brief says.

## Gate (after 59212d5; the whole e2e re-run after d6e4848)

| Step | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | 0 (demo seeded) |
| `npm run test:db` | 72 files, 4009 tests, PASS |
| `npm test` (capped) | 167 files, 4450 passed |
| `npm run test:int` (capped) | 34 files, 329 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff |
| `npm run build` | success; `/alerts` listed (dynamic) |
| whole e2e, first run (after 59212d5) | 215 passed / 5 failed / 53 not run: all five were `getByRole('status')` strict-mode clashes with the bell's role=status region (connections:159, crm-flow:90, pipelines-tasks:98, settings:213, workflows:97) |
| fix d6e4848, then the five specs + alerts | 42 passed / 1 failed (workflows:256, a sign-in redirect to /login instead of /mfa) / 30 not run; workflows.spec alone 39/39 |
| whole e2e (`npx playwright test`) after d6e4848 | 273 passed (13.0 m) |
| `npm run demo:reset` | 0 (after the e2e) |

typecheck re-run after d6e4848: clean (a one-attribute change; lint ran on the file). Database reset once (the gate's), demo seeded after it.

## Fix round 1 (review M1, M2, M3)

Status: DONE. Commit 2e835ec fix(alerts): a repeated alert merges only for the same page, Mark all read keeps the focus, link tokens
pinned (review M1, M2, M3). Not pushed.

- **M1**: new migration `20261013094433_team_alerts_fixes.sql` (`npx supabase migration new team_alerts_fixes`). It re-creates
  `public.notification_add` from its newest body (20261013085325) with one added match line, `and x.link is not distinct from p_link`.
  Grants are restated (service_role only). Same words for another lead are now their own alert, with that lead's link.
  - pgTAP (team_alerts.test.sql, now 45): "the same text with another link is another alert"; "the same text and link is one alert with a
    count"; "... and no third row". The cap section was re-counted: M has 4 alerts before the loop, which now runs 48.
  - Integration: the burst case now reads "three leads in a burst with the same words are three alerts, each opening its own lead". The
    same-link merge is covered in pgTAP.
- **M2**: `MarkAllRead` keeps its button rendered. It uses `aria-disabled` (dimmed, still focusable) while sending and when nothing is unread,
  and is never `disabled`. onSubmit returns at once in those states, so the focus stays on the button.
  - e2e: Mark all read is pressed by keyboard. The button then has aria-disabled="true" and is still focused. A second Enter sends nothing
    and shows no error.
- **M3**: no SQL change was needed. The newest `private.redact_text` (20261012201958_email_and_alerts.sql, lines 164–178) already masks
  `/u/` and `/r/` tokens (`<ids>.<43-char tag>`, with or without scheme, and %2F). A local query confirmed it:
  `a [unsubscribe link] b [review link] c [document link]`.
  - pgTAP row added: "the stored text never holds an unsubscribe or a review link token" (through notification_add). The
    email_and_alerts redact tests stay green.

### RED
- `npx supabase test db supabase/tests/team_alerts.test.sql`:
  - test 17 have `/contacts/1×2`, want two rows; test 18 have NULL, want 2; test 19 have 1, want 2.
  - Test 21 (the cap's summary count) failed as a knock-on effect.
  - The new M3 row passed at once: it pins behaviour that already existed.
- Integration engine-alerts: 1 failed / 4 passed (the burst case got one row ×3).
- e2e alerts: 1 failed (`toHaveAttribute aria-disabled`: the button was gone).

### GREEN and gate (after 2e835ec)
| Step | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | 0 |
| `npm run test:db` | 72 files, 4013 tests, PASS (team_alerts 45/45, email_and_alerts green) |
| `npm test` (capped) | 167 files, 4450 passed |
| `npm run test:int` (capped) | 34 files, 329 passed (engine-alerts 5/5) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff |
| `npx playwright test tests/e2e/alerts.spec.ts` | 2 passed |
| `npm run demo:reset` | 0 |
