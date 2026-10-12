# Task 22 review: appointments and Google Calendar

Reviewer pass over `task-22-review-package.diff` (read in passes: SQL migration, connector, engine files, UI/actions, tests). Range 9bf5f92..09d1646 (5 commits). Focused checks outside the diff are named with each finding.

1. **Spec Compliance:** ✅. The brief's interfaces, carries 1–16 + 8b and rulings EN104–EN107 are built: table, checks and unique key as specified; one event per change (pgTAP); GOAL_EVENTS +confirmed/cancelled; record wait on `appointment.starts_at` re-timed by `appointment.changed`; `mapCalendarEvent` drops personal events; 5-min poll [A] + 0–60 s jitter with the cursor in `poll_cursor`; 410 `fullSyncRequired` → quiet full sync; id `trc<c>a<a>` with 409 = created; `sendUpdates=none`; `singleEvents=true`, Google statuses never set `confirmed` or move a status backwards; nothing forbidden is sent with a sync token; polls bounded (deadline + 40 pages); restore clears the cursor; 8b scope-level failures; at-most-once create with `unknown` on a lost answer; contact and deal pages with one-click Mark no-show.
   ⚠️ Not verified:
   - I did not re-run suites. The report gives pgTAP 3736/64, unit 4224, int 217, e2e 260, all passing; I did not reproduce them.
   - The dispatch's base `09bb4cf` does not exist. The real base is `9bf5f92` (the "Task 22 base" commit); the package's commit list matches it.
   - `schema.test.sql` is unchanged. Its generic guards are assumed to cover the new table (test:db reported green).
   - Live Google behaviour (whether page tokens expire, and whether a deleted event's id can be reused) is NOT FOUND in task-22-verify.md.

2. **Strengths.**
   - Sound SQL: composite FKs keep the contact and deal in the client. `reject_sensitive('title')` is on the table (CR020). RLS uses `accessible_client_ids()` (aal2 + `client_ids_of`, so Deleted clients and unassigned staff are excluded). Grants are explicit. The sync functions are service-role only and scoped to `p_client_id`. No delete-client function is re-created, so carry 5 is moot.
   - The restore trigger on `clients.deleted_at` (Deviation 2) is a good call. It fires on any restore path (I checked that `client_restore` in 20261012194253 does `update … deleted_at = null`). It also avoids copying the newest `client_restore` body.
   - `engine_claim_polls` (20261012170749) skips both Deleted clients and demo agencies, so the calendar poll never reaches Google for a demo client (EN85). Checked.
   - The connector follows verify.md closely: 410 is tested by its reason, 403s are split by reason, a missing scope stops before any call, and the private key is one short `trifecta` key. The quiet flag comes from the cursor shape, so a full sync that spans several polls stays quiet.
   - `engine_appointments_sync` restores `engine.bulk` after a quiet call, and an exception rolls the setting back with the transaction.
   - Strong tests: the integration file asserts that no token, title or guest address appears in logs; pgTAP covers owner, staff, outsider and aal1, one event per change, never-backwards and the other-client case; e2e runs axe and checks the timeline line at once.
   - Deviations 1, 3, 4 and 8–10 are reasonable and well argued. A Google-side step that changes outside data belongs to the `google` connector. Making every full sync quiet is the only reading consistent with EN104 and carry 14.

3. **Issues**

   **Critical:** none.

   **Important**

   - **I1. A record wait never re-checks its appointment when its time comes, so "a moved appointment moves its reminders" has known holes.** `src/lib/automation/step.ts:425-442` (`runRecordWait`): at the timeout it goes straight to the next node (line 442) and never re-reads the start.
     - Holes in the move constraint (moves that never wake the run):
       - (a) A move recorded by a quiet full sync (after a 410 or a Restore) emits no `appointment.changed`.
       - (b) A move whose event is matched while the run is leased at the wait is lost. I checked the matcher in `engine_match_events` (20261012191004 l.186-218): it patches `fired` only when `r.wait->>'event'` already equals the kind, and sets `late` only for goals, stops and condition waits. So an arming step that read the old start, or a re-arm that overwrites `wait`, loses the wake. The implementer flags this too.
     - Status hole: an appointment-subject run reads its appointment whatever its status (`conditions.ts:255`), so it arms and fires for a cancelled, no-show or completed appointment. A reminder then goes to the customer for a visit that is off, with `{{appointment.when}}` filled in. The Task 23 goal covers only the template, not custom workflows.
     - Why Important: these are customer messages at the wrong time or for a cancelled visit, against a stated global constraint, and the fix is small.
     - Fix: when the timer fires, reload the appointment with `loadAppointment`:
       - none, or status not booked/confirmed → `stop(ctx, "exited", "NO_APPOINTMENT")` or an `APPOINTMENT_CLOSED` code;
       - start + offset now later than `ctx.now` → re-arm, as on a fresh arrival;
       - otherwise go on.
     - Apply the same status test on arrival. Add one step.test case for each branch.

   - **I2. "Create a calendar event" duplicates appointments that already live in Google.** `src/lib/automation/executors.ts:122-138`.
     - What happens: the four appointment triggers are core and fire for appointments the poll imports (`source = 'google'`). A natural workflow, "Appointment booked → Create a calendar event", adds a second event (with the contact as guest) to the same primary calendar for every Google booking.
     - What follows: both events then map to the same appointment (one by `external_id`, one by `appointment_id`), and the last poll page wins on the times. Deleting the duplicate in Google cancels the CRM appointment. The executor also creates events for cancelled or completed appointments.
     - Why Important: it is an irreversible duplicate in the client's real calendar from the default use of a new step.
     - Fix: add `source` to `loadAppointment`'s columns (`conditions.ts:245,255`).
       - In `createEvent`, finish `done` with no call when `source !== 'manual'`, with `providerRef: external_id` and a history line such as "already in the calendar".
       - Fail `NO_APPOINTMENT` (or a new permanent code) when the status is not booked or confirmed.
       - Add one integration case: a Google-imported booking starts a workflow with the step, and `calendar.inserts` stays empty.

   **Minor**

   - **M1. `connectionFailed` scope path, `step.ts:101-112`: read-then-write on `connections.scopes`.**
     - Two concurrent failures (a Gmail step and a Calendar poll) can each re-add the scope the other removed (lost update).
     - The scope branch also lacks the `.neq("status","invalid")` guard, so it overwrites the code of a connection already stopped (for example GOOGLE_AUTH_REVOKED → GMAIL_HTTP_401).
     - Fix: add the `neq` guard. For the race, accept it with a `ponytail:` note, or use a one-line `array_remove` RPC.
   - **M2. Status stays "connected" after scope failures (`load.ts:66`, report concern).** After 8b removes the Gmail scope, or both scopes, the connection is still "connected" and `emailReady` is still true. The Workflows list does not warn, and steps hold for 72 h. Fix: make `emailReady` require the Gmail scope when the sender is Gmail, as `status.calendar` already requires the Calendar scope.
   - **M3. The first full sync imports past appointments as `booked` (`calendar.ts:144`, `record`).** Every past event with a contact guest comes in as `booked`, and the Past list shows Mark buttons on visits years old. Fix: during a quiet full sync, skip events whose end is before now (code-side, since `timeMin` cannot be used, verify row 16).
   - **M4. The 409 read-back trusts whatever comes back (`calendar.ts:183`).** The event is not checked for `status === "cancelled"`. If Google keeps deleted ids (row 31 NOT FOUND), a person's retry for an event deleted in Google reports "created". Fix: if the GET answer is cancelled, throw a permanent code.
   - **M5. A Trifecta-made event's move updates a closed appointment (`20261012224119_appointments.sql:133`).** A cancelled, no-show or completed appointment's times are still updated, and `appointment.changed` is emitted for it. This is harmless once I1 is fixed. Otherwise, restrict the update branch to booked/confirmed rows, or accept it.
   - **M6. Process: TDD order was not followed for some tests.** The record-wait unit tests, the actions unit test and both e2e tests were written after their code (the report says so). Each now checks real behaviour, so I record this only.
   - **M7. `CALENDAR_HTTP_401` is treated as a Calendar-scope failure (`spec.ts` `SCOPE_FAILURES`).** A 401 from Calendar is a refused access token, not a missing scope, so a token-level 401 removes the Calendar permission while Gmail goes on and later loses its own. Carry 8b asks for exactly this, so it is compliant. Note it for the merge review: a connection can end up "connected" with no scopes (see M2).

4. **Assessment**

   **Task quality:** Needs fixes

   **Reasoning:** The build matches the brief, carries and rulings and is careful about Google's documented behaviour, isolation and logging. Two gaps can send wrong customer-facing results from normal use: a record wait fires on a stale start or a cancelled appointment (I1), and "Create a calendar event" duplicates Google-imported bookings (I2). Both fixes are small.
