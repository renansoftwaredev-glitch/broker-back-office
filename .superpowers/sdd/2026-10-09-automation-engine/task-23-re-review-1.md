### Finding Verdicts

The fix diff (`task-23-fix1-53f0ab1..687cf61.diff`, 647 lines) was read in full. Suites were not re-run, so the RED/GREEN counts in the report are unverified. The new tests do cover each change and would fail without it.

- **M1 / EN116 (short-lead bookings): ADDRESSED.**
  - **Template:** `packs/shared/workflows.json` `n_reply001` gains `ends_by {appointment.starts_at, -120}` (diff line 30).
  - **Engine, on arrival:** `step.ts` `runWait` sets the timeout to the sooner of `timeout_minutes` and the appointment start + offset (diff 338, `endsBy` 370-374). If that time has already passed, `passed()` applies: default continue, no call task.
  - **Engine, at the timeout:** on_timeout runs only if `visitAhead` (diff 362-363, 375-378): the appointment exists, is booked or confirmed, and starts after `now`. Otherwise the run goes to the next step.
  - **Tests:**
    - Unit `step.test.ts` (diff 573-601): the sooner end for a 6 h booking and the unchanged 20 h end for a 3-day booking; the task runs while the visit is ahead and is skipped once it has started; the 5-minute margin.
    - Integration "a booking 6 h before the visit…" (diff 438-462): confirmation, then the call task due before the start, then the 2-hour reminder, then completed.
    - Content test asserts `ends_by` (diff 629).
  - **Normal path unchanged:** for a 3-day booking the reply wait still ends at start − 4 h.

- **The new `ends_by` on event waits (engine change): sound.**
  - **Schema:** an optional `strictObject`, `field` is the literal `appointment.starts_at`, and `offset_minutes` is an integer ≤ 0 within ±maxMinutes (`definition.ts`, diff 152, 174). Existing definitions, which lack it, parse unchanged.
  - **No effect on other waits:** `endsBy` returns null without `ends_by`, so the timeout is `Math.min(x, +Infinity)`, the same as before. `visitAhead` runs only when `ends_by` is set (diff 362). Duration, until, recurring and conditions waits are untouched.
  - **No double send:** the change only picks a time and a next node; it sends nothing itself.
  - **Builder:** the wait card shows a read-only line (`step-card.tsx`, diff 124). The builder cannot set `ends_by`, and `setWait({...wait})` keeps it on save.
  - **Gallery:** says "(and no later than 2 hours before the appointment)" (`gallery.ts`, diff 232).

- **The 5-minute "on time" margin: correct and bounded for the shipped template; one narrow edge (New Breakage, Minor 1).**
  - **Where it applies:** only in `runRecordWait` on arrival (not armed), when `until ∈ [now − 5 min, now]`. The run then goes to the next step instead of `if_passed` (`step.ts`, diff 392, 410).
  - **Scope:** record waits only, and only appointment record waits (invoice record waits stay NOT_BUILT). Armed waits are unchanged.
  - **Before-visit reminder after the start?** For the template's −120 and −1440 offsets, the latest send is start − 115 min or start − 23 h 55 min, so never after the start. It can happen only for an offset between −4 and −1 minutes.

- **The stated limit (a booking made less than 2 h before the visit gets only the confirmation): acceptable.**
  - The −24 h wait is passed, so its reminder is skipped.
  - The reply wait's end is passed, so `passed()` continues with no call task.
  - The −2 h wait is passed by more than 5 minutes, so `if_passed: skip` drops the reminder.
  - Nothing is sent or tasked after the visit. The confirmation already states the time.
  - A booking made between 2 h and 2 h 05 min before the visit gets the 2-hour reminder right after the confirmation. That is harmless.

- **M2 / EN117 (rebooked no-show): ADDRESSED.**
  - `no_show_rebook` goals = `appointment.booked → exit` (`workflows.json`, diff 53).
  - `appointment.booked` is in `GOAL_EVENTS` (`definition.ts:22`), and the matcher matches goals on the contact (`20261012191004_client_trash_runs.sql:199-204`).
  - Integration "no-show rebook ends when they book again" (diff 486-507): exited GOAL, one email, no task. Content test (diff 637).

- **M3 (live regions): ADDRESSED.** Both regions in `src/components/contact-automations.tsx` now use `min-h-5 text-sm` (diff 80 and 103), as `contact-forms.tsx:183` does.

- **M4 ("Mark replied" beyond the 20 listed runs): ADDRESSED.**
  - `src/lib/automation/load.ts`: a separate `count: "exact", head: true` query on client, contact, `test = false` and `status = 'active'` (diff 271). `open = count > 0` (diff 294).
  - A failed count throws through `rows`/`ok` (`src/lib/data/load.ts:24`; null data on a head query gives `[]`).
  - Unit test (diff 539-547): 20 completed runs listed, one live run counted, filters asserted.

- **M5 (comment placement): ADDRESSED.** `REASON_TEXT`'s header comment sits directly above it again (`src/lib/automation/describe.ts`, diff 200-205).

- **M6 (e2e test order): deferred by the controller.** Not judged.

### New Breakage in the Fix Diff

**Critical:** none.

**Important:** none.

**Minor:**
1. **`src/lib/automation/step.ts` (diff 410): the 5-minute margin can send a before-visit step after the visit starts when the offset is between −4 and −1 minutes.**
   - **What:** `until >= now − ON_TIME_MS` accepts a time up to 5 minutes past. With `offset_minutes: -1`, that is up to 4 minutes after the start.
   - **Who is affected:** no shipped template. Only a hand-built "N minutes before" wait with N < 5.
   - **Fix:** for a negative offset, cap the margin at the offset: `until >= ctx.now - Math.min(ON_TIME_MS, -w.offset_minutes * MINUTE)` when `w.offset_minutes < 0`.

### Out-of-Scope Observations

1. **An appointment moved earlier during the reply wait still loses the 2-hour reminder.**
   - `ends_by` is computed once, on arrival. The event wait is not woken by `appointment.changed`: the matcher wakes an event wait only for its own event, `message.replied`.
   - If the visit is moved earlier while the run sits in the reply wait, the wait ends at the old start − 2 h. That can be after the new start: the task is skipped (correct), and the −2 h reminder is passed and skipped.
   - It sends nothing wrong. It is narrower than before this fix.
2. **`ends_by` gets no subject check at publish, and neither do record waits.** `publish-check.ts` has no subject rule for either. On a run with no appointment, `endsBy` is null (plain timeout) and `visitAhead` is false, so the on_timeout steps never run. Only JSON templates can set `ends_by` today.
3. **The run log does not say why the call task was skipped.** When the visit is no longer ahead at the timeout, the log shows "resumed (WAIT_TIMEOUT)" and the next step. A "Skipped: the appointment has already started" line would explain the missing task.
4. **The margin also covers ordinary tick lag on arrival at the −24 h wait.** A booking made 23 h 55 min to 24 h before the visit now gets the day-before reminder right after the confirmation. This is harmless.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage.

One new Minor: the 5-minute margin with offsets between −4 and −1 minutes (fix: cap it at the offset). Three out-of-scope observations above.
