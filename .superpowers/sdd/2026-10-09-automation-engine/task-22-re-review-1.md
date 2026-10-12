# Task 22 re-review 1 (fix round 09d1646..ee13b69)

I read the fix diff (`task-22-fix1-09d1646..ee13b69.diff`, 760 lines) once, and the "Fix round 1" section of task-22-report.md. That section names each covering test and shows RED counts (5 unit and 2 integration failing before the code) and GREEN counts (unit 4230, int 219, test:db 3736/64, the two e2e). I did not re-run anything. Line numbers are at ee13b69.

### Finding Verdicts

- **I1 (record wait re-checks at its time): ADDRESSED.**
  - Evidence: `src/lib/automation/step.ts:428-451`. `runRecordWait` now calls `loadAppointment` on every visit, the timer's own included. Results: none → NO_APPOINTMENT (:431); not booked or confirmed → APPOINTMENT_CLOSED (:432); claimed at its time with start + offset later than the stored time → re-arm with a "waiting" line (:447-451); unchanged or earlier → next node (:447).
  - Tests: step.test.ts (+4: gone; closed at its time and on arrival; moved later; unchanged or earlier) and the integration test "a move a quiet full sync records still moves the reminder (review I1)". That test makes a 410 quiet resync and asserts that no `appointment.changed` was emitted, that the run re-arms at the new start − 24 h, and that it later goes on.
  - The fix brings new breakage for waits set *after* the start; see N1.
- **I2 (no duplicate calendar events): ADDRESSED.**
  - Evidence: `src/lib/automation/executors.ts:129-130`. A closed appointment → `APPOINTMENT_CLOSED` (400, permanent, no call). A `source !== "manual"` appointment → done with no Google call, `providerRef` = external id, code `ALREADY_IN_CALENDAR`. `runExecutor` passes `out.code` to `engine_finish` only when `isCode` accepts it (step.ts, runExecutor). `describe.ts` adds the "Skipped: …" line. `loadAppointment` now reads `source, external_id` (`conditions.ts:245,255`).
  - Test: integration "Create a calendar event leaves Google's own bookings alone and refuses a closed appointment (review I2)" asserts `calendar.inserts` is empty, the step is `{done, "fromgoogle", ALREADY_IN_CALENDAR}`, and the no-show run fails with APPOINTMENT_CLOSED.
- **M2 (email ready needs Gmail's permission): ADDRESSED.**
  - Evidence: `src/lib/automation/needs.ts:86-90`. `emailReady(…, gmailAllowed = true)` is false when Gmail is the sender and the scope is gone. `src/lib/automation/load.ts:66` passes `scopes ⊇ gmail.send` for the Google row. This is the only caller (grep).
  - Tests: needs.test +1; load.test case "connected with Calendar only → not ready".
- **M3 (full sync leaves out past events): ADDRESSED.**
  - Evidence: `src/lib/connectors/google/calendar.ts:146-150`. `syncRows` drops events that have already ended when `quiet`, keeps cancellations, and keeps everything on an incremental sync. `record` uses it (:162).
  - Test: google-calendar.test "a quiet full sync leaves out events that have already ended; a change after it does not".

### New Breakage in the Fix Diff

- **N1 (Important): the re-read and closed check break record waits set *after* the appointment's start (positive `offset_minutes`).**
  - Context: `definition.ts:116` allows positive offsets, and `gallery.ts:251` describes them as "… after the appointment".
  - (a) Appointment-subject runs, `step.ts:432`. A visit marked Completed or No-show (the buttons this task adds) is "closed". So "Wait until 2 hours after the appointment → send a review request / thank-you" exits APPOINTMENT_CLOSED at its time once staff mark the visit done. A workflow started by the new "Appointment completed" or "Appointment no-show" trigger with such a wait exits on arrival, every time. Before the fix the wait went on at its time.
  - (b) Contact-subject runs, `conditions.ts:266`. The contact branch of `loadAppointment` reads only appointments with `starts_at >= now`. At a positive-offset wait's time the appointment has already started, so the re-read at `step.ts:430` finds nothing → NO_APPOINTMENT. Worse, it may find the contact's *next* appointment: `until > set` then reads as "moved later" (:447-451), and the wait re-arms onto a different visit.
  - The unit and integration tests cover only `offset_minutes: -1440`. My I1 suggestion ("not booked/confirmed → exit") was too broad and led to this.
  - Fix:
    - Store the appointment id in the wait when arming (`wait.appointment_id`), and at the time re-read that row by id rather than "the contact's next".
    - Treat `cancelled` as closed always. Treat `no_show`/`completed` as closed only when the wait's time is before the start (`offset_minutes < 0`).
    - Add one step.test case each for a +120-minute wait on a completed appointment (goes on) and for a contact run with a +120 wait (goes on, same appointment).
- **N2 (Minor): early wake with a time already past skips `if_passed`.** At `step.ts:450`, a run claimed early (a retry) whose appointment moved so that the time is already past goes to the next node. A fresh arrival in the same state follows `passed(ctx, node)` and its `if_passed`, so this case can send what `if_passed` would skip. It is rare: the wake must be lost and the run claimed early. Fix: `return passed(ctx, node)`.
- **N3 (Minor): the I2 skip keys on `source !== "manual"`** (`executors.ts:130`).
  - What works: a real manual booking is not hidden. `createAppointment` never sets `source`, so it defaults to `manual`.
  - What fails: future Jobber, HousecallPro, ServiceTitan, Calendly, cal.com and Microsoft bookings are not in the client's Google Calendar, yet they would be skipped. The run log would say "came from the calendar, so it is there already", which is false for them.
  - Fix: skip only when `source === "google"`, the calendar this step writes. The other sources are not built yet, so nothing is wrong today.
- **Checked, no breakage:**
  - The "moved earlier → continue" path (:447) leaves the node, so a reminder cannot fire twice on one visit.
  - When the wake was lost, a move earlier fires at the old (later) time, late but once. A woken move (`fired`) re-arms at the earlier time as before.
  - The re-arm cannot loop without bound. It re-arms only when `until > set` or the run was claimed early, and each re-arm stores the new time. At that time `until == set` goes on, unless the appointment really moved later again, which `max_days`/WAIT_MAX bounds (:448).
  - A moved-later time that is already past re-arms once in the past and goes on at the next claim.
  - `isCode` guards the new done-step code.

### Out-of-Scope Observations

- M1, M4, M5 and M7 remain deferred, as ruled. M6 is recorded only.
- Unchanged from the first review: a contact-subject run's appointment is "the next booked or confirmed one". This contact-scope reading interacts with N1(b); storing the appointment id in the wait fixes both.

### Verdict — **Fix round:** Findings remain open (N1)

I1, I2, M2 and M3 are each addressed, with tests that name them. The I1 fix adds one Important regression, N1: a wait set after the appointment's start exits when the visit is marked Completed or No-show, or loses the contact's appointment. N2 and N3 are Minor.
