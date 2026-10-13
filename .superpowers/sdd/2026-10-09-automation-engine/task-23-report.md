# Task 23 report: E2 templates, "Mark replied", and the E2 gate

Status: DONE_WITH_CONCERNS (all built and green; the concerns are calls for later tasks and Renan, below).
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 5b60c12 (the controller's c827427 and
580e702 ledger commits landed in between). Staged by path only; nothing under .superpowers/, .claude/ or .env.local staged. Not pushed.

Commits:
- 623f143 feat(db): Mark replied emits a reply for the contact; the daily summary's numbers in the client's own day
- 2c8812e feat(templates): reminders, no-show rebook, review request, daily summary; Mark replied (the brief's subject)
- 6425723 feat(workflows): Mark replied beside the contact's automations and in the run log's timeline
- 53f0ab1 test(e2e): pack version 3 in the client switcher and pack pages; the gallery's seven templates; the bulk-add workflow no longer shares the installed Review request's name

## Built, file by file

### SQL: `supabase/migrations/20261013004845_digest_and_replied.sql` (made with `npx supabase migration new digest_and_replied`)
- `public.contact_mark_replied(p_contact_id bigint) returns void`: definer, `search_path=''`. `private.require_client_access` of the
  contact's client (client_ids_of: a client in Deleted and an unassigned staff member's clients are out of reach; a contact that does not
  exist has no client, so the same 42501), then aal2 (42501 "MFA required"). Inserts one `private.automation_events` row per press: kind
  `message.replied`, source `user`, external id a fresh uuid, subject contact, payload `{match: {}, actor: auth.uid()}` (as
  enrollment_start_manual's manual event). Audited `contact.marked_replied` (object contacts, id only, the member as actor) through
  `private.audit`. Execute: revoked from public, anon, authenticated, service_role; granted to authenticated.
- `public.client_daily_digest(p_client_id bigint, p_day date) returns table (new_leads int, deals_won int, won_cents bigint, tasks_due int,
  tasks_overdue int, collected_cents bigint)`: sql stable, security invoker (public tables only), `search_path=''`; revoked from public,
  anon, authenticated, service_role; granted to service_role only. p_day = the client's local date the summary is sent on ("Today"); the
  day before is "Yesterday" (Deviation 1). Local midnights from `clients.timezone`. new_leads: contacts with `imported_at is null` created
  yesterday (the dashboard's lead rule); deals_won / won_cents: `status = 'won'` with `closed_at` yesterday; tasks_due: open tasks due today;
  tasks_overdue: open tasks due before today; collected_cents 0 (Task 24). A client in Deleted (or none) returns no row (EN100).
- No existing function re-created.
- `supabase/tests/digest_and_replied.test.sql` (new, 30): definer/search_path/grants of both; two presses = two events (source user,
  subject and contact, actor) and two audit rows; assigned staff may press; unassigned staff, aal1, another agency's owner, a client in
  Deleted and a missing contact are refused 42501 and emit nothing; digest counts at the edges of New York midnights (00:01/23:59, the day
  before, today, imported contact, lost/open/future-won deals, done tasks, a task with no due time), the next day, a client with nothing
  (zeros), Deleted and missing clients (no row), and the same instants read with Los Angeles midnights. Dates are in February (no DST).
- `src/lib/database.types.ts`: regenerated (both functions).

### TypeScript
- `src/lib/automation/catalog.ts`: action `digest.send` "Send the daily summary": core, group Messages, params
  `{ to: "owners_and_admins", skip_if_empty: boolean (default false) }`, delivery at_most_once (as internal_notice), on_fail stop; fields
  "Who gets it" (select, one option) and "Skip a day with nothing to report" (a single tick); describe in words.
- `src/lib/automation/registry.ts`: OPTION_WORDS `owners_and_admins` = "The owners and admins"; a `checkbox` field with no options is one
  yes-or-no tick (comment).
- `src/components/step-card.tsx`: that one tick (a `checkbox` field without options renders one `Check` bound to `value === true`).
- `src/lib/automation/executors.ts`:
  - `ownersAndAdmins(ctx)` (engine_owners_and_admins, now shared by the notice and the summary) and `sendToTeam(ctx, step)` (internal
    notice's send loop, moved: one email per address engine_begin checked, `sent` after the first; with no email, done with `step.note`).
  - `digestSentence(d)` (exported): "Yesterday: 3 new leads, 1 deal won ($1,200.00). Today: 4 tasks due, 2 overdue." — counts through
    `formatCount`, money through `formatMoney`, one/many in words; nothing else in the email body.
  - `digestEmail` (EXECUTOR_SENDS["digest.send"]): no sender → `{send: null, note: NO_EMAIL_SENDER}`; reads
    `client_daily_digest` through scopedDb with p_day = `localDate(ctx.now, client.timezone)`; no row (Deleted) → nothing; skip_if_empty and
    all zero → `{send: null, note: DIGEST_EMPTY}`; no owners/admins → nothing; else an internal email (purpose internal: no consent gate, no
    quiet hours, never held by Task 81's send window — runOutside never meets the window) to the owners and admins, subject
    `Daily summary for <client>`, body the sentence, through the client's own sender.
  - `digestSend` executor = `sendToTeam`. `Prepared` and `ExecutorStep` gain an optional `note`.
- `src/lib/automation/step.ts`: runOutside copies a prepared `note` onto the step (one line + comment).
- `src/lib/automation/describe.ts`: REASON_TEXT `DIGEST_EMPTY` "there was nothing to report for the day", `NO_EMAIL_SENDER` "no email is
  connected for this client"; a done step with ALREADY_IN_CALENDAR, DIGEST_EMPTY or NO_EMAIL_SENDER reads "Skipped: <reason>".
- `src/lib/actions/workflows.ts`: `markReplied({ contact_id })` (zod recordId, the member's session, `contact_mark_replied`, dbFailure).
- `src/lib/automation/load.ts`: `loadContactRuns` returns `open` (a run of theirs is active); the run log's timeline returns
  `replyContact` (the contact of an active, non-test run, else null).
- `src/components/contact-automations.tsx`: `MarkReplied` (one button "Mark replied" with a hint "They answered your email? Their
  follow-ups stop.", `role="status"` live region "Marked as replied. Their follow-ups stop within a minute.", FormError on refusal), shown
  in the contact page's Automations right under the runs while one is going.
- Contact page passes `open`; run log page shows `MarkReplied` in an open timeline of an active run.

### Templates: `packs/shared/workflows.json` (+ every pack bumped to version 3, EN64)
All installed switched off (apply_pack, unchanged). Exact values from the brief; [A] values as written there.
- `appointment_reminders` "Appointment reminders": subject appointment; trigger `appointment.booked`; goal `appointment.cancelled` → exit;
  stop_on_reply false (the event wait handles a reply); every send step transactional with `content_class: "appointment"`. Nodes:
  confirmation email (`{{appointment.when}}`) → record wait −1440 (`if_passed: skip`, max_days 365) → reminder email → event wait
  `message.replied` 1200 min (max_days 1), on_timeout task "Call {{contact.first_name}} to confirm" → record wait −120 (`if_passed: skip`,
  max_days 365) → reminder email.
- `no_show_rebook` "No-show rebook": subject appointment; trigger `appointment.no_show`; stop_on_reply true; wait 60 min → email with
  `{{business.booking_link}}` → wait 2880 min → email with the booking link → task "Call to rebook". Send steps transactional, class
  appointment.
- `review_request` "Review request": subject opportunity; trigger `opportunity.stage_entered {stage_kind: "won"}`; goals `link.clicked` →
  exit, `review.received` → exit; stop_on_reply true; wait 1440 → marketing email with `{{review.link}}` → wait 4320 → marketing reminder
  with `{{review.link}}`. No content class; the same ask to every customer (no gating, no incentive).
- `daily_digest` "Daily summary": subject client; trigger `schedule {daily_at: "07:00"}`; one `digest.send {to: owners_and_admins,
  skip_if_empty: true}`.
- Customer copy: plain words, no AI or tool names, no promises, no numbers; it passes clientCopyProblem (the existing content test).

### Tests
- Unit: `tests/unit/packs/content.test.ts` (shared keys; EF43 class test; one test per template's shape and values; version 3),
  `tests/unit/automation/registry.test.ts` (digest.send label, delivery invariant, sample, good/bad params), new
  `tests/unit/automation/digest.test.ts` (the sentence), `tests/unit/actions/workflows.test.ts` (markReplied; the EN82 fixture no longer
  pins version 2), `tests/unit/automation/load.test.ts` (`open` false/true), `tests/unit/automation/gallery.test.ts` and
  `tests/unit/proposals/build.test.ts` (the gallery's 7 templates; HVAC version 3).
- Integration: new `tests/integration/templates-e2.test.ts` (7): the brief's five by name, plus "reminders: a cancelled appointment ends
  them" and "reminders: a move made in the calendar moves them too" (carry 2: Google Calendar mock, poll). `pack-templates.test.ts` (five
  templates installed, all off), `demo.test.ts` (EXECUTOR_SAMPLES += digest.send).
- E2E: `tests/e2e/workflows.spec.ts` "Mark replied from the contact page ends the follow-up" (staff, one click, live region, a real engine
  tick through POST /api/engine, "Ended: they replied", the button gone, axe); `tests/e2e/users.ts` `seedReplyWait`. Pack v3 follow-ups in
  `design.spec.ts`, `settings.spec.ts` and `workflows.spec.ts` (see the gate).

## TDD evidence
- RED (before any implementation): unit 13 failed (markReplied/digestSentence not functions, registry, content shapes, version);
  pgTAP digest_and_replied "planned 30 but ran 0"; integration templates-e2 7 failed / 7 (templates missing; PGRST202 for
  contact_mark_replied). E2E (UI patch set aside, everything else in place): 1 failed, waiting for the "Mark replied" button.
- GREEN: pgTAP 30/30 after `npx supabase migration up --local`; unit touched files all pass; templates-e2 7/7 on the first run after
  implementing; e2e 1 passed with the UI patch restored.
- Order honesty: the two `load.test.ts` cases were written after the loader change and passed on their first run. The e2e follow-ups for
  pack v3 were found by the whole-suite run.

## Deviations (and why)
1. **client_daily_digest's p_day is the day the summary is sent ("Today")**; leads and won deals are counted for p_day − 1. The brief's
   sentence has both "Yesterday" and "Today"; this is the simplest reading in which one date names both.
2. **Every pack is version 3** (EN64: a published version never changes; the shared templates change every pack). Version 2 stays as at
   5b60c12 in any database that holds it; seed:packs adds v3 beside it.
3. **[A] details the brief leaves open**: the −2 h record wait also has `if_passed: skip` (otherwise a booking made under 2 hours ahead, or
   a reminder chain that reaches the visit late, would send "see you soon" after the visit); record waits `max_days: 365` (the default 90
   would end the run for a visit booked more than 90 days out); `stop_on_reply` false for reminders (its event wait reads the reply),
   true for no-show and review; the no-show and review emails' subjects and bodies are mine (plain words, no promises).
4. **skip_if_empty defaults to false** in the schema so the builder's single tick (unticked = false) matches the stored value; the template
   sets true.
5. **A step left with nothing to send says why** (`note` on Prepared/ExecutorStep → the done step's reason code, "Skipped: …" in the run
   log). The internal notice's behaviour is unchanged.
6. **Mark replied's audit action is `contact.marked_replied`**, object `contacts`, no before/after.
7. **The e2e test runs one real engine tick** (POST /api/engine with the run's WORKER_SECRET), so it is the last test of workflows.spec
   (the last spec file); it steps whatever else is due in the e2e database at that moment.
8. Files beyond the brief's list: registry.ts, step.ts, describe.ts, load.ts, step-card.tsx, contact-automations.tsx, the run log page,
   13 pack files, gallery/build/load/registry/digest unit tests, pack-templates/demo integration tests, users.ts, design/settings specs.

## Concerns for later tasks / Renan
- **Staging**: a db push is not needed for the templates, but `seed:packs` on staging must run to add pack version 3 (and clients move to it
  only through apply_pack). Existing clients do not get the four new templates until v3 is applied to them.
- **Funding clients' daily summary** includes won deal values ("$… won") in an email to the agency's owners and admins only (internal).
  If funding money must never be in any email body (EF5/EF6), Task 24 or the funding rules should say so; today the amount goes only to
  owners/admins, who can see the deals.
- The summary's day is computed from the engine's clock at the step; a schedule fired late (after midnight) reports the next day.
- Mark replied stops every run of the contact that stops on a reply, in every workflow (the reply is the contact's, not one workflow's).
  That matches an SMS reply (Task 30).
- Review request: the click goal ends the run whichever review link of that contact was clicked (match on kind and contact, carry 6).
- The e2e Mark replied test needs the e2e database quiet enough for a 35 s engine budget; it passed in 9.6 s alone.

## Gate
One run each, after 6425723 (the e2e follow-ups after it change spec files only).

| Step | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | 0 / "Seeded 13 new pack(s)" / 0 |
| `npm run test:db` | 66 files, 3779 tests, PASS (+30 digest_and_replied) |
| `npm test` (4 GB cap) | 161 files, 4256 passed |
| `npm run test:int` (4 GB cap) | 28 files, 231 passed (+7 templates-e2) |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff (line endings only) |
| `npm run build` | success |
| whole e2e, run 1 (`npx playwright test`) | 239 passed, 3 failed, 20 did not run (13.6 m). All three from pack v3: design.spec "client switcher" expected "HVAC pack v2"; settings.spec "lists the packs" expected /packs/hvac/2; workflows.spec Task 78 folder test found two "Review request" workflows (the installed template and the spec's own), so the serial rest did not run |
| fixes | e2e expectations moved to version 3 (also /packs/funding/3, /packs/ai-agency/3, "Version 3 · Published"); the spec's own bulk-add workflow renamed "Review ask"; the gallery's preview counts 3 → 7 |
| re-run alone: design + settings + workflows | 84 passed, 2 failed, 5 did not run (settings.spec /packs/funding/2; workflows.spec gallery count 3 vs 7 — both pack v3, not reached in run 1) |
| re-run alone: settings + workflows | 48 passed, 1 failed (settings.spec "Version 2 · Published"), 1 did not run |
| re-run alone: settings | 11 passed |
| whole e2e, run 2 | 262 passed (14.9 m) |
| `npm run demo:reset` | exit 0 |

The dev-server line "The destination stream errored while writing data" appeared twice in each whole run (seen since Task 13); no test failed
on it. Nothing of mine is left running.

## Fix round 1 (EN116, EN117, M3, M4, M5)

Status: DONE. Commit 687cf61 fix(templates): the reminders' reply wait ends 2 hours before the visit and calls only while it is ahead; a
rebooked no-show ends; Mark replied counts every live run; live regions stay rendered (EN116, EN117, review M3-M5). Staged by path, not
pushed. Packs stay at version 3 (no bump). No SQL change: no migration, gen:types no diff.

### Per finding
- **EN116 (M1)**: the engine can now bound an event wait by a record time, which is a small change; branches cannot compare hours.
  - `definition.ts`: the event wait has an optional `ends_by: { field: "appointment.starts_at", offset_minutes ≤ 0 }`.
  - `step.ts` `runWait`: on arrival the timeout is the sooner of `timeout_minutes` and the appointment's start plus the offset. If that
    time has already passed, the wait follows `passed()` as before, so no call task is made.
  - At the timeout, a wait with `ends_by` runs its on_timeout steps only while the visit is still ahead: the appointment exists, is booked
    or confirmed, and starts after `now`. Otherwise it goes to the next step.
  - `runRecordWait`: a record time reached within 5 minutes after it (`ON_TIME_MS` [A]) counts as on time, so the run goes on instead of
    taking if_passed. Reason: the reply wait ends exactly at the −2 h point, and the tick runs a moment later; without this the 2-hour
    reminder would be skipped.
  - Template: `n_reply001` gets `ends_by {appointment.starts_at, −120}`.
  - Words: gallery.ts says "(and no later than 2 hours before the appointment)"; the builder's wait card adds a line. The test run does
    not read record waits (unchanged: NOT_BUILT).
- **EN117 (M2)**: `no_show_rebook` goals = `appointment.booked` → exit. The match is on the contact: a new booking is a new appointment,
  matched through the run's contact_id.
- **M3**: both live regions in contact-automations.tsx use `min-h-5 text-sm`, as contact-forms.tsx does, instead of `empty:hidden`.
- **M4**: `loadContactRuns` counts the contact's live runs with its own query (`count: exact, head`, client, contact, not test,
  status active). `open = count > 0`; a failed count is an error page, as every other read there.
- **M5**: `DONE_SKIPPED` now sits above REASON_TEXT's header comment, so that comment describes REASON_TEXT again.

### RED (tests first)
- Unit step.test.ts: 3 failed / 93 passed.
  - The bounded wait armed at the 20 h timeout instead of start − 2 h.
  - The call task ran after the visit had started.
  - A −2 h wait reached 30 s late took if_passed skip.
- Unit content.test.ts: 2 failed (no `ends_by`; no-show goals empty).
- Unit load.test.ts: 1 failed (`open` false with 20 completed runs listed and one live run counted).
- Integration templates-e2: 2 failed / 7 passed.
  - 6 h booking: next_run_at was start + 14 h, not start − 2 h.
  - Rebooked no-show: `['active', null]`, expected `['exited', 'GOAL']`.

### GREEN and checks
| Step | Result |
|---|---|
| unit content + automation | 1183 passed |
| templates-e2.test.ts | 9 passed (the 3-day case unchanged; + the 6 h booking; + the rebooked no-show) |
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | 0 / "Seeded 13 new pack(s)" / 0 |
| `npm run test:db` | 66 files, 3779 tests, PASS |
| `npm test` | 161 files, 4259 passed |
| `npm run test:int` | 28 files, 233 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff |
| `npx playwright test tests/e2e/workflows.spec.ts tests/e2e/clients-contacts.spec.ts` | 45 passed (3.2 m) |
| `npm run demo:reset` | exit 0 |

### Notes
- The 5-minute "on time" margin applies to every time around an appointment reached on arrival. A step before it that ends up to 5
  minutes late no longer skips it.
- A booking made less than 2 hours before the visit gets the confirmation only: the reply wait's end has passed, and the 2-hour reminder's
  time is more than 5 minutes past. No call task is made.

## Final (margin cap, E2 gate)

Status: DONE. Commit 5d0c276 fix(engine): a time just before the visit gets no on-time margin past the visit's start. Staged by path, not
pushed. No SQL change.

- Change (re-review 1): in `step.ts` `runRecordWait`, a negative offset caps the on-time margin at the offset:
  `margin = offset < 0 ? min(ON_TIME_MS, −offset minutes) : ON_TIME_MS`. A wait "1 minute before" the visit, reached 3 minutes late, now
  follows if_passed and never runs after the visit starts.
- RED: step.test.ts "a wait a minute before the visit reached 3 minutes late follows if_passed" failed (1 failed / 96 passed); it went
  on to the reminder.
- GREEN: step.test.ts 97 passed.

### E2 gate (one run each, after 5d0c276)
| Step | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | 0 / "Seeded 13 new pack(s)" / 0 |
| `npm run test:db` | 66 files, 3779 tests, PASS |
| `npm test` (4 GB cap) | 161 files, 4260 passed |
| `npm run test:int` (4 GB cap) | 28 files, 233 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff |
| `npm run build` | success |
| whole e2e (`npx playwright test`, 4 GB cap) | 262 passed (14.1 m), first run; no re-run needed |
| `npm run demo:reset` | exit 0 |
