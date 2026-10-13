### Finding Verdicts

I read the fix diff with `git diff 9b8750b f65312a`, covering packs, src and tests. Line numbers are at f65312a. I re-ran no suites and ran no focused test: the open doubts below can be settled from the code.

- **EN146 (I1): PARTLY ADDRESSED.**
  - Gate holds are fixed in `src/lib/automation/step.ts:953-965`. A non-GATE_ERROR SMS hold whose `until` is at or after the visit start now sends the email fallback at once, through its own `sendMessage`/gate, or skips the step when there is no fallback.
  - `test-run.ts:236-245` mirrors this.
  - Covered by two unit tests in `step.test.ts` (one also checks that a hold ending before the visit still holds) and by the integration test "a visit that starts before texts may go…".
  - Not fixed: the workflow's own sending hours. The `SEND_WINDOW` hold at `step.ts:884` runs before the gate and never reaches this check (the implementer's named risk).
    - For a reminders workflow with sending hours, for example 09:00–17:00, the 2-hour reminder for any visit before 11:00 is held to the window and reaches the contact after the visit started.
    - The email fallback goes through the same window check, so it is held too.
    - The ruling ("an appointment-class send whose hold would end at or after the visit start is not held") covers this hold. It is customer-facing, but only for owners who add sending hours, since the template has none.
    - Fix: apply the same visit check in the `SEND_WINDOW` branch. When `opens` is at or after the start of a visit that is still ahead, skip the step with `VISIT_STARTS_FIRST`, because the email would meet the same window. Mirror it in test-run and add one unit test.
- **EN147 (I2): ADDRESSED.**
  - `packs/shared/workflows.json:72-80` adds the goal `appointment.reschedule_requested` → exit and the trigger `t_moved001` `appointment.changed`, with `reentry` still `after_end`.
  - The integration test shows the run exits on R, no "see you soon" goes, and a later move starts exactly one new run with "is booked for".
  - Stacking is impossible: `engine_match_events` inserts `on conflict (workflow_id, subject_type, subject_id) where status in ('active','paused','failed') … do nothing` (`20261012191004_client_trash_runs.sql`, matcher l.212).
  - See N2 for new breakage.
- **M1: ADDRESSED.**
  - `needs.ts:105-118` with `load.ts` (`statusOnly: isStatusOnly(pack_key)`).
  - Texts that gate 2a always refuses (not transactional, or no class) now say "This text / These texts go by email", or the class line when there is no fallback.
  - Allowed texts say "Turn on GoHighLevel texting", never Twilio.
- **M2: ADDRESSED.** `needs.ts:109`: the email promise appears only while `a2p !== "approved"`.
- **M3: ADDRESSED.**
  - `sms-inbound.ts:178-182`: `message.replied` is queued (and its error thrown) before `answerReminder`.
  - New unit test `tests/unit/connectors/sms-inbound.test.ts`.
- **M4: ADDRESSED.**
  - `sms-inbound.ts:195` uses `starts_at > receivedAt`, and `:201` makes a started visit a plain reply.
  - A NaN `receivedAt` cannot reach `new Date(NaN).toISOString()`, because the late-read guard at `:182` rejects it first.
  - The integration test pins that a late C leaves both visits booked.
- **M5: ADDRESSED.** `step-card.tsx:535,537`. Keys hold one dot, so replacing the first dot is enough. Having no test of its own is acceptable: the id is internal, and the e2e builder specs pass per the report (not re-run).
- **M6:** noted for the merge summary. Nothing to verify.

Named risks:
- **SEND_WINDOW:** yes, a reminder can still reach the contact after the visit started. See EN146 above.
- **Closed day holding the email fallback:**
  - The email's own gate (step 6, no `send_anyway`) can hold it with `CLOSED_DAY`. On waking, the step restarts at the text, so nothing is sent twice.
  - The email can go after the visit only when the closed period runs to or past the visit start, which means a visit booked on a closed day. That is a narrow case. Accept as [A], or set `send_anyway` on the reminder steps if Renan wants visits on closed days covered.
- **A visit moved during a live run gets no fresh confirmation:** acceptable. The live run's record waits re-read the visit (Task 23, review I1), so the next reminder states the new time. This is what EN147 ruled.
- **M5 with no failing test:** acceptable, as above.

### New Breakage in the Fix Diff

- **N1 (Important): EN146 skips or re-routes every held text in an appointment run, including texts after the visit.**
  - Where: `step.ts:955` and `test-run.ts:238`.
  - What happens:
    - The check fires for any SMS in a run whose subject is an appointment, not only for `content_class: "appointment"`. For such runs, `loadAppointment` (`conditions.ts:253-261`) returns the run's own visit, whatever its time or status.
    - So a text after the visit, in an owner's workflow on `appointment.completed` or `appointment.no_show` (both appointment-subject triggers), always matches "hold until ≥ start" once the visit has passed.
    - Any quiet-hours, cap or closed-day hold then sends the email at once or, with no fallback, silently skips the text, with no task.
  - Example: a "Thanks for your visit" text on a visit marked completed at 20:30 is dropped, where before it went at 09:00 the next morning.
  - Fix: also require that the visit is still ahead (`Date.parse(visit.starts_at) > ctx.now`, and the test context's `now` in test-run). Add a unit case: a visit that has passed plus a quiet hold still holds.
- **N2 (Important): the new `appointment.changed` trigger starts a fresh reminders run, whose first step is the "is booked for" confirmation, for visits that are not open or not ahead.**
  - Where: `packs/shared/workflows.json:74`.
  - What happens:
    - `private.engine_appointment_events` emits `appointment.changed` on any `starts_at` change, whatever the status (`20261012224119_appointments.sql:67-68`).
    - Once the earlier run has ended (completed after the 2-hour reminder, exited on cancel or R), `after_end` allows a new run.
    - `n_confirm1` runs before any record wait's `closed()` check. So staff correcting the time of a cancelled, completed or no-show visit, or a calendar sync moving a past event, texts or emails the contact "your appointment … is booked for <time>".
  - Fix:
    - Template: make the first node an `if_else` on `appointment.status` in booked/confirmed, ideally with the visit still ahead, else end. `appointment.status` and `appointment.starts_at` are condition fields, `conditions.ts:40-41`.
    - Or engine: a run on `appointment.changed` whose visit is not open or has started exits at once.
    - Add one integration case: moving a cancelled visit sends nothing.

Checked and clean:
- **No double send.** On EN146 the gate refused the text and wrote nothing. The email's `begin` writes the one step run, so a restart finds it through `stepAt` → `resumeStep` and never re-sends.
- **A later released text try** (wake after an email `CLOSED_DAY` hold, or `GHL_DND`) starts from the text with nothing sent, so at most one message goes.
- **No stacked runs** (the unique index, above).

### Out-of-Scope Observations

- `appointment.changed` fires on every move of a visit with a live run too. Each one is matched and dropped by `on conflict do nothing`, which is harmless; only a full calendar sync with `engine.bulk` off would make that noisy.
- The visit-check boundary is `until >= start`. A hold that ends one minute before the visit still holds, so the text "see you soon" can arrive one minute before the start. That matches the ruling's wording; a minimum-lead margin, like EN116's `ON_TIME_MS`, would be a product call.

### Verdict

**Task quality:** Needs fixes

**Reasoning:** EN147 and M1–M5 are addressed. EN146 fixes gate holds but not the sending-hours hold, and in doing so it skips or re-routes texts after the visit in any appointment run (N1). The new `appointment.changed` trigger sends a "booked for" confirmation for cancelled or past visits (N2). All three fixes are small.
