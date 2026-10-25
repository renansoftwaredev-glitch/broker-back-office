# Task R5b-4 review: app bookings written to Google Calendar

Reviewed: `feat/automation-engine` c40cb863..ebfa4714 on f2b08748 (not pushed), against `task-r5b-4-brief.md`, the report and the package
diff, with R5b-1's report and review for the connection, poll and carry 8b rules. I read the triggers on `appointments` in the lane 1
database (553xx, which has this migration applied) and the newest bodies of `appointment_book`, `appointment_for_member` and
`appointment_status_set`.

The only thing I ran was one throwaway integration file built on `google-write-back.test.ts`'s setup, to prove I1 (11 s, 1 test). I
deleted it afterwards, so the working tree is as I found it. No full suite, no Playwright, no reset.

## Findings

### Important

**I1. A cancel after an insert whose outcome was unknown leaves the event in Google, and the appointment says "Removed from Google Calendar".**
`src/lib/connectors/google/calendar.ts:307-313` (the `cancelled` branch of `writeAppointment`).
- Scenario: someone books in the app. The tick's `events.insert` is stored at Google but the answer is lost (`CALENDAR_NETWORK`), or Google
  stores the event and answers 5xx. The job goes on the retry ladder with `google_event_id` null. The appointment is cancelled within the
  minute. The next claim is `cancelled` with `event_id` null, so no DELETE is sent, `held.eventId` stays null, and the done records `synced`.
  - Google keeps a confirmed "Visit — Ana" event for a cancelled appointment.
  - The poll ignores `trb…` ids, so nothing ever removes it.
  - With the invite on, the person booked got Google's invitation and never gets the cancellation.
  - The same happens after a 404 on a patch followed by an insert whose outcome was unknown.
- Proven with a throwaway test (`loseNextInsert`, book, tick, cancel, tick). The result was `{google_sync: "synced", google_event_id:
  null, deletes: 0, Google: "confirmed"}`.
- Fix: the id is ours and deterministic, so on cancel delete `held.eventId ?? writtenId(job.client_id, job.appointment_id)`. A 404 or 410
  stays "done".
  - It costs at most one extra DELETE. It only runs when a job existed, because the trigger already skips a cancel with no event and no
    job.
  - Add the scenario above to `tests/integration/google-write-back.test.ts`, expecting one DELETE of the `trb` id and the mock's event
    `cancelled`.

**I2. Someone else's booking is written as an opaque (busy) event on the connected owner's calendar. It blocks the owner's own booking
times whenever the owner is read through freeBusy.**
`src/lib/connectors/google/calendar.ts:278-291` (`eventBody` has no `transparency`), together with `src/lib/connectors/google/busy.ts:184-188`.
- The owner is read event by event (our ids left out) only while the connection holds `calendar.events`. Without it, the owner is read
  through freeBusy, which cannot tell our events apart.
- This task adds a new way to reach exactly that state. `CALENDAR_WRITE_403` takes `calendar.events` away and keeps busy times, and the int
  test pins "busy times stay". Reconnecting with "add events" unticked on Google's granular consent screen does the same.
- Scenario: owner Mia is connected, and staff member Sam has 30 future bookings, each written to Mia's primary calendar as "Visit — Sam
  Staff — Pat" (EN412).
  - One write is refused with a 403, and carry 8b takes `calendar.events` away.
  - The next busy poll reads Mia through freeBusy, so all 30 of Sam's slots count as busy for Mia.
  - Mia's booking page hides those times, and Book or Move onto them answers BK023.
  - Write-back is now off, so those events are never cleaned up.
- Outside the app, anyone checking Mia's availability in Google also sees her busy at every staff booking from day one. Mia is not at those
  appointments.
- Fix: in `eventBody`, set `transparency: job.own ? "opaque" : "transparent"`. A patch restates the whole body, so moves keep it.
  - freeBusy skips transparent events, and `eventBusy` already skips them (`busy.ts:134`).
  - Add a unit assertion for both cases.
  - Add a go-live §12 (c) check: Mia's freeBusy ignores the event, and with the invite on, whether the person booked's own copy still
    reads busy. It should, because they are at that appointment. If Google copies the organizer's transparency to the guest's copy, keep
    the event opaque when `person_email` is set.

### Minor

**M1. Locks are taken in opposite orders, so a move or cancel can fail with a deadlock (40P01).**
`supabase/migrations/20261025172501_google_write_back.sql:167-176` (`google_event_done` locks the job row, then updates the appointment) and
`:125-130` (the claim's off path does the same).
- `appointment_move`, `_cancel` and `_status_set` lock the appointment first (`private.appointment_for_member` uses `for update`). Their
  AFTER trigger then upserts the job row (`:84-85`), which is the opposite order.
- Scenario: a user moves an appointment again in the few milliseconds while the tick records the previous write for it. Postgres aborts
  one of the two after `deadlock_timeout`. If it aborts the move, the booking failed because of Google, which breaks the brief's rule. It
  is rare, but the fix is one line.
- Fix: in `google_event_done`, run `perform 1 from public.appointments a where a.id = p_appointment_id and a.client_id = p_client_id for
  update;` before the job select. In the claim, lock the appointment (`for update of j, a skip locked`) or take it first in the off path.

**M2. The update trigger can write an appointment that was never in Google and is no longer a booking.**
Migration `:67-70`: the early return covers only `cancelled`. `:92-95`: the WHEN clause has no status rule.
- Scenario: `auth.users` deletion sets `assigned_user_id` to null (`on delete set null`) on every appointment of that person. Every manual
  appointment of theirs that was never written then gets inserted into Google, including completed and no-show visits from months ago.
  The same goes for an appointment from before this migration that changes later.
- Fix: widen the early return. On UPDATE, with no stored event and no job, return null unless `new.status in ('booked','confirmed')`.
  Add a pgTAP row for it.

**M3. Gaps where the tests would not fail if the logic broke.**
- Drop `new.source = 'manual'` from `google_write_back_changed`'s WHEN and no test fails. In real use, a Google-sourced appointment moved by
  the poll would then be copied back into Google as a second event. Add a pgTAP row that updates the `'From Google'` appointment's time
  and expects no job.
- Change the cancel rule to "only when it becomes cancelled" and no test fails. Add pgTAP rows for set on again (cancelled → booked) and
  for a change of person.
- Integration never covers a delete answered with 404 or 410 (the mock supports both) or I1's cancel after an unknown insert.

**M4. The retry ignores Google's `Retry-After`, and the token is fetched again for every job.**
`src/lib/automation/run.ts:422`, `:412`.
- `retryDelayMs(job.tries - 1, null, …)` drops `ProviderError.retryAfterMs`. The step path honours it with `Math.max(delay, failure.retryAfterMs
  ?? 0)` (`step.ts:1051`); do the same here.
- `scopedDb(admin, job.client_id)` is made per job, so the per-`ScopedDb` access-token cache (`oauth.ts:126`) never hits. Twenty jobs of
  one client in one tick mean twenty token refreshes. Keep one `ScopedDb` per client inside `googleWrites`.

**M5. Staff are told to do something only an owner or admin can do.**
`src/lib/calendars/busy.ts:96-98`.
- Staff see the opened appointment's "Not in Google Calendar: Google refused it. Connect Google again with calendar access.", but they
  cannot connect Google.
- Fix: follow `clientBusyWords`' `admin` pattern and end with "Ask an owner or admin to connect Google again." for staff.

## The six concerns

1. **Own prefix `trb…`, and a second event when a workflow also uses "Create a calendar event": agree with both the prefix and the
   proposal.**
   - Sharing `trc…` would let Google edits retitle or cancel the app's appointments. It would also send the contact Google's emails with
     `sendUpdates=all`. The prefix is right.
   - Make the step a no-op success with a run-log reason while `private.google_write_off(client)` is null, or retire the step.
   - It does not block this task because no pack template uses the step. It must land before go-live, because any client workflow that
     uses the step doubles every booking on the day this ships.
2. **No backfill: acceptable for this task; queue a follow-up.**
   - On a (re)connect that grants `calendar.events`, queue the client's future `booked`/`confirmed` manual appointments that have no
     event, plus the `failed` ones.
   - Until then, Settings' "Bookings made in the app are added…" is true only for bookings made from now on.
3. **Invite on in a Workspace: the person booked's own calendar reads busy. Acceptable as an opt-in risk that is off by default and
   already in go-live (d).**
   - The real cost is that their appointment cannot be moved onto a time overlapping its old one (BK023) until the event moves.
   - I2's transparency fix is about the owner, not the guest. Do not make the guest's copy transparent, because they really are busy then.
   - If (d) shows it bites, give that person's own app appointments precedence over their busy ranges (a follow-up).
4. **An appointment deleted with its contact keeps its Google event: Minor, follow-up before go-live.**
   - The app has no direct appointment delete (`calendar_page.sql` revoked it), so this is only a contact delete's cascade (and a client
     purge, where the calendar is the client's own).
   - It leaves the contact's first name at Google after an erasure. With the invite on, it also leaves a permanent busy block on the
     person's calendar.
   - Fix: an AFTER DELETE trigger on appointments that queues `(client_id, appointment_id)` in a private tombstone queue when
     `old.google_event_id` is set or a job existed. The tick then sends DELETE on the deterministic id, with 404 or 410 counting as done.
5. **Whole-event patch, and a 404 on a patch writing the event again: agree with both.**
   - Restating attendees is required because arrays overwrite. It also keeps the description's day link correct after a move, and Google
     follows the app.
   - Writing the event again after a 404 ends: insert, then 409, then patch, then 404 is `failed`, so it never loops.
   - One known leftover: after the owner connects a different Google account, the old account's events cannot be reached.
6. **Re-inserting a deleted event under the same id is unverified: acceptable, with go-live §12 (c) as written.**
   - Google's events reference says organizer copies of cancelled events can be undeleted, and the mock models that.
   - If Google refuses the patch with 404 or 410, the appointment reads "Not in Google Calendar: Google did not take it". That is honest,
     and nothing loops.

## Checked and fine

- **Spec:** every brief item is present.
  - Create through an engine job, never inside the booking transaction.
  - insert, patch and delete on `primary` with our id and `extendedProperties.private.trifecta_appointment_id`.
  - The id, time and status columns; the queue in the engine's lease pattern; the invite preference (off by default).
  - The poll skips our events as imports and as busy time, tested both ways (unit and integration, with the mutations the report
    describes).
  - Delete with `sendUpdates`, and the cancel choice is stated.
  - The off words and banner; demo `off DEMO`.
  - The doc URLs are recorded; the mock got PATCH and DELETE with real paths, and 404 for anything else.
  - The unit, pgTAP, integration and e2e lists from the brief; the gate counts match the int log (923/923).
  - The deviations are justified. `google_sync_code` and `?open=` are needed extras, not scope creep.
- **Idempotency:** apart from I1, there is one event per appointment. The deterministic id, the 409-then-patch, the lease, and `gen` keep a
  change made during a write from being lost (pgTAP pins this, and mutation M2 failed tests 29-33).
  - Concurrent ticks use `skip locked` and a 120 s lease. The worst case is a token fetch plus three 10 s calls, about 40 s.
- **Failure rules:**
  - 401 and 403 remove only `calendar.events`. They never mark the connection invalid; that is tested, including that Gmail and busy times
    stay.
  - Google's slow-down 403 reasons are retried. 404 and 410 count as gone. A 409 on insert counts as ours.
  - 429, 5xx, timeouts and lost answers go on the ladder, then `failed`.
  - The booking transaction only writes a queue row and a status.
  - The nested `update appointments` inside the trigger fires only `set_updated_at`. I checked `pg_trigger`: every other trigger lists
    columns. Nothing reads `appointments.updated_at`.
- **No contact PII:** the claim returns only the first name. `eventBody`'s keys are pinned exactly, and the int and e2e tests check that no
  phone, email or last name is sent.
  - `location_text` is the calendar's own text, not the contact's address (`appointment_book`, newest body).
  - The title is the service or calendar name.
- **Demo:** `google_write_off` checks `DEMO` both in the trigger and at the claim, and mutation M1 fails 4 tests.
- **Tokens:** the token is read once per job and only placed in a header. Logs are codes and ids. The int `afterEach` checks the logs for
  tokens, secrets and addresses.
- **RLS and grants:**
  - `private.google_event_jobs`: RLS on, revoked from every role, pinned.
  - Claim and done: service role only. The helpers: nobody.
  - Members only read the new appointment columns; R5a-3 removed their write grants.
  - The invite column goes through clients' owner and admin update policy; pgTAP shows staff get 0 rows.
- **Migration rules:** every definer has `search_path=''`, there is one signature each (pinned), and grants are restated. No existing
  function is re-created. It is one migration made with `migration new`, and it sorts after C200.
- **Accessibility:**
  - The invite toggle is a native checkbox with a `label` and `aria-describedby`. Its description is pinned in e2e.
  - "Saved." is in `role=status`. The banner is a labelled region distinct from the busy-times region, and icons are `aria-hidden`.
  - `?open=` opens the panel with focus on its heading. An unknown id opens nothing.
  - The words name no AI and no tool. axe passes, and there is no sideways scroll at 390 px.

Spec: ✅
Quality: changes needed (I1, I2)
