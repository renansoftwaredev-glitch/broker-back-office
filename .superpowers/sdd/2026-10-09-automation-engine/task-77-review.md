# Task 77 review: add contacts to a workflow in bulk (ef782b0..6f28103, commit 6f28103)

## 1. Spec Compliance: ✅

The brief's tables, functions, words and tests are all there, and carries 1–8 and 10–13 are met. Carry 9 is met in half only: it names
"the helper the engine already uses" and also says "the same as Task 74", and those two rules differ (Minor 3). That one needs a ruling.

⚠️ What I did not verify:
- The pgTAP, integration and e2e counts and the throughput numbers (carry 8: 25.2 s to match 10,000 events, 54.6 s until every run was
  done). I did not run them, because pgTAP and the matcher write to the database. I ran only the two touched unit files: 54/54 pass.
- A live two-session race between Cancel and a matcher round. I checked it by reading the code only (Minor 4).

## 2. Strengths

- **SQL guards.** All four public functions are `security definer` with `search_path=''`. Each one runs `require_client_access` or
  `require_client_admin` before it reads anything it returns or locks anything. aal2 is enforced inside `private.accessible_client_ids()`
  (`20261009064258_client_assignments.sql:61-66`).
- **Selection helper.** `private.enrollment_job_contacts` runs as the invoker and no API role can execute it (including service_role).
  Preview and create share it, so the two always count the same contacts.
- **Lock order.** `enrollment_job_create` takes `FOR KEY SHARE` on the workflow before anything else and touches no run.
  - That lock really does wait for a switch in progress, because `workflow_set_enabled` takes `FOR UPDATE`
    (`20261010173449_workflow_functions.sql:187`). The migration header is correct.
  - Cancel locks the job row and then takes the events with `SKIP LOCKED`. The matcher also takes its events with
    `FOR UPDATE SKIP LOCKED` (`20261011133619_engine_waits.sql:139`), so neither side ever waits on the other.
  - Status takes no locks.
- **Clock stamp (EN39).** The job and its events are stamped with `clock_timestamp()` after the workflow lock (migration l.150). A
  switch-on that this add waited for has `enabled_at` = the switch transaction's `now()` (`engine_cron.sql:39`), which is strictly earlier
  than the stamp. Without the clock stamp, the matcher's `e.created_at >= wf.enabled_at` would skip every event of the add. The pgTAP file
  tests this case.
- **Exactly once.**
  - All events go in with one `INSERT … SELECT` from `unnest(v_ids) with ordinality`.
  - The ids are distinct by construction: a set of contact rows, or `contacts.id = any(...)`.
  - The unique key `(client_id, source, external_id)` backs this up (checked in the local catalog).
  - The batch math `(n-1)/batch_size*every_minutes` uses integer division and fits in int at the limits (9,999 × 10,080).
- **Nothing written on a refusal.** WF004, WF005, WF006, WF008 and 22023 are all raised before the first insert. The pgTAP file asserts 0
  jobs and 0 queued events after them.
- **No function re-created.** The migration has no `create or replace`, and none of the new names existed before. The newest matcher
  body (`engine_waits.sql:296-299`) already copies `actor` into `started_by` (only when that user still exists) and copies `job_id`. It
  starts no run for a deleted contact (`v_contact` is null, so `v_subject_id` is null). `automation_events` has no FK to contacts, so that
  event stays and is processed without a run.
- **Consent rule.** The preview reads the latest consent row exactly as the send gate does: same filter and same
  `order by captured_at desc, id desc limit 1` (`send_gate_fixes.sql:144-148`).
  - Statuses are only `granted` and `revoked` (catalog check), so "is distinct from granted" is exactly the gate's block for marketing.
  - `consents_contact_idx` serves the lookup.
- **Client zone.** At a set time is read on the server in `clients.timezone` (read through RLS), never in the browser's zone. Refusals
  are checked at the field.
- **Labels and privacy.** The label is built on the server, never taken from the browser. The audit holds only `{job_id, contacts}`.
  The selection travels only in server-action bodies.
- **EN75 honesty.** `bulkState` uses the same strict comparison the matcher skips on (`enabled_at > created_at`, or the workflow is off).
  So the list says "Stopped" exactly when the matcher will skip the waiting events, and it never shows "waiting" forever.
- **Cancel UI.** One click, one confirmation dialog. The result is announced and takes focus. The scrolling table stays reachable by
  keyboard.

## 3. Issues

### Critical
None.

### Important

**I1. The preview sentence is false for some re-entry settings (concern 1; the brief caused this).**
`supabase/migrations/20261011162312_enrollment_jobs.sql:110-112`, `src/components/bulk-add.tsx:29`.
- `already_in` counts only live runs (active, paused or failed), and the words say these contacts "will be skipped". The matcher
  (`engine_waits.sql:276-326`) works differently:
  - **never:** any earlier non-test run of the workflow blocks the start (`REENTRY_NEVER`), ended runs included. The number is too low,
    and the sentence implies the rest will start.
  - **after_end:** correct.
  - **queue:** a contact with a live run is not skipped. It gets `reentry_pending = true` and runs the workflow again when its current run
    ends. "Will be skipped" is false here. An owner reading it believes those contacts will not get the messages, and they will.
- **Why this matters:** this is the sentence H9 exists for. It is read just before a step that sends messages, and the product rule is
  "facts only".
- **Cheapest honest fix:** both parts are needed. Wording alone cannot fix "never", because the number itself is wrong. Counting alone
  cannot fix "queue", because the verb is wrong.
  1. In a new migration, re-create `enrollment_job_preview` from this body with the same signature. Count `already_in` by the live
     version's `settings.reentry`:
     - `never`: any non-test run of this workflow for the contact.
     - Otherwise: a live run.
  2. Give `<BulkAdd>` the live version's re-entry setting (`loadWorkflow` can read
     `definition->settings->>reentry` for `current_version_id`), and choose the verb by mode:
     - never: "N have been in this workflow before and will be skipped."
     - after_end: the brief's sentence.
     - queue: "N are already in this workflow: each starts it again when their current run ends."
  3. Add one pgTAP row per mode.

**I2. Pressing Enter in any field of "Add contacts" starts the bulk add before the owner has seen the preview.**
`src/components/bulk-add.tsx:111` and `:188`.
- **What happens:** the form has a submit button, so implicit submission fires `start()` when Enter is pressed in the condition "Value",
  "Contacts per batch", "Every" or "Date and time" fields.
  - Typing a tag value and pressing Enter (a common habit in filter boxes) starts the add for that filter. The default is Now with no
    batches, and the preview only appears 400 ms after the last change, so the owner may not have seen it.
  - With Now and no batches, every event is released at once and matched within one tick. Cancel then has nothing left to stop, so the
    workflow's messages go to the whole selection.
  - For staff, if the form holds exactly one text field, the same Enter shows "Only owners and admins can do this."
- **Why this matters:** the usability acceptance requires "the preview in front of them". An Enter key should not launch a send to up to
  10,000 contacts.
- **Fix:** make the form's `onSubmit` only call `preventDefault()`, and make Start `type="button"` with `onClick={start}`.
  - A form with no submit button and more than one text field does nothing on Enter.
  - The `preventDefault` covers the single-field case.
  - Add an e2e step: press Enter in the Value field, and no bulk add is created.

### Minor

**M3. Carry 9's DST rule is not Task 74's live rule.**
`src/lib/actions/workflows.ts:469`, and the comment in `tests/unit/actions/workflows.test.ts:583`.
- `wallClockToIso` moves a time in the spring-forward gap ahead by the length of the gap: 2:30 becomes 3:30 CDT (08:30Z).
- Task 74's engine helper `private.local_instant` moves it to the moment the clocks change: 2:30 becomes 3:00 (task-74 report l.82-84;
  task-74 carry 3). Task 74's own concern 3 already records this difference for the test-run mirror.
- The unit test's comment calls 3:30 "Task 74's rule", which is wrong.
- Nothing starts early either way; it starts up to the length of the gap late, one night a year.
- **Fix (controller's choice):**
  - Either make `wallClockToIso`'s gap branch return the moment of change, which aligns every caller with the engine and closes Task 74
    concern 3;
  - Or rule that the TS helper (already used for EN19's "until" entry) is the intended one, and correct the comment and the test name.

**M4. "Cancel the rest" disappears once a job is cancelled, even if events are still waiting.**
`src/lib/automation/load.ts:501`.
- Cancel skips an event the matcher holds at that instant. If that matcher round then rolls back (the 40/53/57/58/42/XX/0A re-raise),
  the event stays unprocessed.
- The row then reads "Cancelled: N not added" next to Waiting 1 and a next-batch time, with no button. The event starts on the next tick.
- **Fix:** `canCancel: powers.admin && status.pending > 0`. `enrollment_job_cancel` already allows a repeat and keeps the first
  `cancelled_at`.

**M5. The list says "Adding" when the live version no longer has a manual trigger.**
`src/lib/automation/describe.ts:253-262`.
- A publish that removes the "Started from a contact" trigger mid-drip makes the matcher skip every remaining batch: `trigger_kinds &&
  v_kinds` fails, and the event is processed without a run.
- The row keeps saying "Adding" with a next-batch time while every batch lands in Skipped.
- **Fix:** read `trigger_kinds` in `loadRunLog` and treat a missing `manual` like off, with the words "Stopped: the workflow no longer
  starts by hand". Add one `bulkState` case to the unit test.

**M6. The label for chosen ids counts the ids that were sent, not the contacts added.**
`src/lib/actions/workflows.ts:435`.
- `{ids:[mine, mine, other client's]}` is labelled "3 chosen contacts", but the job's total is 2.
- Nothing leaks: another client's id and a missing id are counted the same way, and the SQL never tells them apart. The label is still
  wrong.
- No screen sends ids yet.
- **Fix:** "Chosen contacts" with no number, since the Contacts column already shows the real count.

**M7. No test calls the four definers at aal1.**
`supabase/tests/enrollment_jobs.test.sql`.
- aal2 is enforced by construction through `accessible_client_ids()`, but nothing would catch a future guard change.
- **Fix:** add one `throws_ok(..., '42501')` with `"aal":"aal1"`, for example on preview and on create.

**M8. Small wording problems.**
- `describe.ts:258` prints the raw cancelled count ("Cancelled: 1000 not added"), while every other number uses `formatCount`.
- `run-log.tsx:286` says Skipped means "could not start (… or the contact was deleted)". A run that started and whose contact was deleted
  afterwards also moves to Skipped (concern 5). Suggested wording: "Skipped: already in this workflow, the workflow was turned off, or the
  contact was deleted."

**M9. Optional: a filter label stores condition values verbatim.**
`src/lib/actions/workflows.ts:422-433`.
- "Everyone who matches: Email is jane@x.com" is stored in `enrollment_jobs.selection_label` and shown in every run's start reason. The
  comment says "Never contact data".
- No one gains new access: the same value is in the saved filter, and the audit holds no label.
- Any value is still stored as typed, including an SSN-shaped one typed into a custom-field condition.
- **Fix:** pass the label through `stripSensitive` (`src/lib/funding/sensitive.ts`) or correct the comment.

## 4. Assessment

**Task quality:** Needs fixes

**Reasoning:** The SQL is sound: guards, grants, RLS, lock order, the EN39 clock stamp, the exactly-once insert, nothing written on a
refusal, and an honest EN75 status. Two things on the owner-facing path must be fixed before an owner can trust it with up to 10,000
contacts: the preview states something false for re-entry "queue" (and undercounts for "never") (I1), and an Enter key can start the add
before the preview is read (I2).

---

## Dispatch questions, one by one

1. **Concern 1 (already in).** Yes, the sentence is false for owners:
   - **queue:** contacts already in are queued and run later. "Will be skipped" is wrong.
   - **never:** the number is too low, because contacts whose earlier run ended are skipped too.
   - **after_end:** exact.

   Cheapest honest fix: count by mode in SQL and choose the verb by mode in TS. Neither alone is enough (I1).
2. **Concern 4 (cancel and SKIP LOCKED).** Acceptable.
   - The matcher only holds events that are already due, so a held event is a start that is happening at that moment.
   - The result line and "Cancelled: N not added" use the count actually removed (`cancelled_contacts`), and the four numbers still add up.
   - The confirmation's count is the waiting count when the page loaded, which can be stale. The result line corrects it.
   - The only lie I found is the rare rolled-back round in M4: "Cancelled" next to Waiting 1 with no button.
3. **Concern 5 (skipped is worked out, not counted).** Acceptable.
   - `enrollments` cascade on contact delete (`enrollments_client_id_contact_id_fkey … ON DELETE CASCADE`), so the run no longer exists
     anywhere in the run log.
   - Started = runs that exist, and the numbers still add up. Counting skips would need a matcher change, which is out of scope.
   - Remove does not delete runs (it sets them to `exited`), so Remove does not shift counts.
   - Only the Skipped explanation needs a word change (M8).
4. **Concern 6 (up to 10 database calls per run-log page).** Acceptable.
   - The calls are capped at 10 and run in parallel.
   - Each one is indexed: the queue's unique `(client_id, source, …)` index and the new partial `enrollments_job_idx`.
   - Upgrade path if the list grows: one status function that takes `bigint[]`. A `ponytail:` note at `load.ts` (the `statuses`
     Promise.all) would record it. Not required.
5. **SQL.**
   - **Definers, guard order, grants and RLS.** Every definer has `search_path=''`. The guard comes first, then the lock or the reads;
     aal2 is checked inside the guard.
     - Grants: `revoke all` on the table, then `select` for authenticated and full DML for service_role, matching the read-only branch
       of the grant matrix.
     - RLS is on, with one select policy using `= any(array(select private.accessible_client_ids()))`. There are no write policies and no
       API writes (pgTAP checks 42501).
     - Functions: execute is revoked from public and anon and granted to authenticated. The helper is revoked from every API role.
   - **Lock order.** The workflow is locked before anything else and no run is touched. Cancel locks the job, then the events with skip
     locked. Status takes no locks. ✅
   - **Set-based insert.** One statement, distinct ids, backed by the unique key. ✅
   - **Batch math and refusals.** The `not_before` math is correct (pgTAP checks `[0,0,60,60,120]`). WF004, WF005, WF006 and WF008 write
     nothing. ✅
     - Side note: a direct RPC call with `p_batch_size` 0 raises 22012 before any insert (the action refuses it first).
   - **Clock stamp after the lock (EN39).** Correct, and needed even without a wait: under READ COMMITTED, a switch-on can commit after
     the transaction started. ✅
   - **Re-created functions.** None. The migration only creates new objects. The matcher behaviour it relies on is the newest body
     (`20261011133619_engine_waits.sql`). `contacts_in_segment` has one overload, `(bigint, jsonb, bigint default null)`, the EN70 body
     from `20261011130111`, so the 2-argument call resolves to it. ✅
6. **Carries.**
   - **2 (EN75):** ✅ The matcher needs no change; the status reports skipped; the list says "Stopped".
     - Gap: a removed manual trigger (M5).
     - Note: after a stopped job's remaining batches have all been processed, the row reads "Done" with the skips counted. The carry
       limits "Stopped" to while events are left, so this is acceptable.
   - **3 (EN76):** ✅ WF006 with the exact words; nothing written; tested.
   - **4:** ✅ The newest `contacts_in_segment`, called with 2 arguments for lists and filters alike.
   - **5 (ids scoping):** ✅
     - Only this client's existing contacts count.
     - Another client's id and a missing id are dropped silently and identically: no event, no count, no distinct error, no words that
       reveal either. A foreign saved list gives the same 23503 as a missing one.
     - A contact deleted before its batch starts no run and is counted as skipped (tested).
     - Gap: the ids label (M6).
   - **6 (consent):** ✅ Latest row by `captured_at desc, id desc`; no row counts as not agreed; the preview only informs, and the gate
     still decides (integration test: `blocked NO_CONSENT`).
   - **7:** ✅ One set-based insert. Start uses `useTransition` and returns early while pending.
   - **8:** ✅ as reported (not re-run).
   - **9 (client zone):** ⚠️ The client's zone, on the server, never the browser's. The gap rule differs from Task 74's live helper (M3).
   - **10 (privacy and words):** ✅
     - The selection never goes in a URL (POST bodies only; e2e checks the URL). The audit holds ids and counts only.
     - Start reasons use "a former team member" when the person is gone. No AI or tool names.
     - Plain words for WF004, WF005, WF006, WF008 and CR007. A start more than a year away is 22023 only on a direct RPC call; the action
       refuses it first, in words.
     - Optional: M9.
   - **11 (roles):** ✅
     - Owners and admins: `requireClientAdmin` in the action, then the definer refuses staff with CR007.
     - Staff: preview and the Bulk adds list, with no Start and no Cancel (UI and e2e).
     - Another agency: 0 rows, and 42501 on preview and status.
   - **12 (accessibility):** ✅
     - Labels are words. The preview is in an `aria-live` paragraph.
     - A refusal shows `role="alert"` and focus returns to Start once the request ends.
     - Cancel is one click and one confirmation; the result is focused. axe passes at 375 px.
     - The Enter key path is I2.
   - **13 (rules):** ✅ New migration, no re-created function, definers with `search_path=''`, back-dated fixture clients, EN13 noted.

---

# Re-review: fix rounds 1 and 2 (6f28103..fe36971: 5c8f7cc, fe36971)

**Verdict: Approved** (0 Critical, 0 Important, 2 Minor, neither blocking).

## What I checked

I read the whole diff and the "Fix round 1" and "Fix round 2" sections of the report.

I ran these checks, all read-only:
- 8 focused unit files: 364/364 pass. They cover time, conditions, load, publish-check, step-card, test-run, describe and the workflow
  actions.
- `tsc --noEmit`: clean.
- 3,000 start-filter checks timed as a read-only select: 0.058 ms each, so about 0.6 s per filter for 10,000 contacts.
- `wallClockToIso` against `private.local_instant` for 10 skipped times, read-only. All 10 agree. They cover Chicago (2:00, 2:59 and 3:00),
  London, Santiago and Havana (gaps at midnight), Lord Howe (a half-hour gap), Chatham, St John's and Gaza.

I did not re-run pgTAP, the integration tests or e2e, because they write to the database. The red and green evidence for those comes from
the report.

## 1. Is each finding fixed, with a test that would fail without the fix?

- **I1 (preview by re-entry rule): fixed.**
  - SQL: `never` counts any non-test run; the other rules count a live run. This is the same as the matcher
    (`engine_waits.sql:276-326`).
  - Words: one sentence per rule.
  - Tests: pgTAP `(2,never)` would fail on the old body, which gave 1. The queue row tests the new column; its number is unchanged by
    design, because only the wording was false. The unit tests cover each rule in singular and plural.
- **I2 (Enter starts the add): fixed.** Start is `type="button"` with `onClick`, and the form's `onSubmit` only calls `preventDefault()`.
  - The e2e presses Enter in two fields and checks that no server action is posted and no job is created. The report says it was red
    before the fix.
  - The Value field was not pressed, but it goes through the same form-level path.
- **M3 / EN80 (one daylight-saving rule): fixed in `wallClockToIso`, for every caller.**
  - A skipped time is now the moment the clocks change, found by halving the span down to whole minutes. The loop always steps forward and
    ends.
  - Tests: unit cases pinned to the instants `local_instant` gives, and a pgTAP check on the SQL side. The old expectations (3:30, and so
    on) fail against the new code.
- **M4 (Cancel button after a cancel): fixed.** `canCancel = admin && pending > 0`. No test covers it (Minor 2).
- **M5 ("Adding" with no manual trigger): fixed.** `bulkState` says "Stopped: the workflow no longer starts by hand" and the row shows no
  next-batch time. A unit test covers it.
- **M6 (chosen-ids label): fixed.** The label uses the database's count of resolved ids, through `countSelection` (one helper shared with
  the preview). The unit test sends `[3,4,3,99]` with a preview count of 2 and expects "2 chosen contacts".
- **M7 (no aal1 test): fixed.** Four aal1 refusals with 42501. These pin behaviour that already held, which is what M7 asked for.
- **M8 (wording): fixed.** The cancelled count uses `formatCount` (unit-tested). The Skipped line names every reason.
- **M9 (sensitive values in labels): fixed.** `stripSensitive` runs before the label is cut, so an SSN in a condition becomes "[removed]"
  (unit-tested).

## 2. Were both re-created `enrollment_job_preview` bodies built correctly?

Yes.
- **Round 1** comes from the only earlier body (`20261011162312`). The diff is exactly `v_reentry`, the `already_in` predicate and the new
  column; the consent subqueries are byte-identical.
- **Round 2** comes from round 1's body (`20261011172141`). It adds a CTE, the trigger and filter read, and `filtered_out`; the consent
  subqueries are byte-identical.

Both are:
- `security definer stable set search_path = ''`.
- Guarded the same way: the workflow (not in the trash) is read first, then `require_client_access`, with aal2 inside the guard, before
  anything is read or computed.
- Dropped and created again (the return type grows), with `revoke … from public, anon` and `grant … to authenticated` restated.

The existing pgTAP row that checks all four functions are definers with an empty search_path runs after both migrations.

## 3. Does the preview agree with the matcher for every re-entry rule?

Yes. The matcher checks the trigger's filter first (l.221-239), then the re-entry rule (l.276-326). The preview counts the same way:

| Rule | Already in, passes the filter | Already in, fails the filter | Not in, fails the filter |
|---|---|---|---|
| never (any earlier run) | already in, skipped | already in (skipped either way) | filtered out |
| after_end (live run) | already in, skipped | already in (skipped either way) | filtered out |
| queue (live run) | already in, starts again later | filtered out (the accepted deviation: never queued) | filtered out |

Each contact is counted once (`filtered_out = is_out and not (is_in and reentry <> 'queue')`).

The trigger read matches the matcher too:
- **Which triggers:** `kind = 'manual'` and `params <@ {"workflow_id": w}`, the same as the event's `payload.match`.
- **No filter:** a trigger without an object filter takes everyone.
- **Unreadable filter:** one that raises 22023 passes nobody. The preview tests each filter once against contact 0. That is safe because
  `contacts_in_segment` checks the filter before it reads any contact, and it guards data-dependent casts. The pgTAP row for `wf2` proves
  the unreadable case.
- **Filter check itself:** the same `engine_contact_matches` (the E1 form). The pgTAP agreement row adds to `wfv` and the matcher starts
  exactly the 2 the preview predicted.

What the preview cannot see, by nature: tags or runs that change before a batch's time, and the 10-runs-a-day cap. Both are outside what
it promises.

## 4. Did EN80 break anything in the other `wallClockToIso` callers?

No regression found.
- **Normal times and repeated times:** they return from the first two branches, which did not change.
- **Callers that pass midnight** (`conditions.ts` date conditions, the run log's date filters in `load.ts`): a gap that starts exactly at
  the typed time gives the same instant under both rules (Santiago and Havana checked), so nothing changes for them.
- **Changed behaviour, as intended:**
  - Times typed inside a gap now match the engine: step-card's "until", contact-form due times, checklist times.
  - `test-run.ts`'s recurring clock now matches `private.next_fire`, which closes Task 74's concern 3.
- **No other test depended on the old rule:** the focused unit files pass.

## 5. Any other regression in the touched code?

None found.
- `previewSentence` was removed and nothing else imports it. Types check.
- A repeat cancel shows "Cancelled: N not added" next to the button, which is consistent.
- `bulkState` checks "off or switched since" before "no manual trigger", so the off wording wins when both hold.
- The start-filter check costs about 0.6 s per filtered trigger for 10,000 contacts, and only when the manual trigger has a filter. A very
  large over-limit list on a filtered workflow could get close to the API role's statement timeout. That would show the generic error
  instead of the count. Note only.

## Findings

1. **Minor:** `src/lib/actions/workflows.ts:465`. The comment still says a time in a spring-forward gap "moves on by the gap, as Task 74's
   waits do". Since EN80 that is false. Change it to "is the moment the clocks change (EN80)".
2. **Minor:** M4 (`canCancel` while events remain after a cancel) has no test that would fail without it. A `load.test.ts` case with a
   cancelled job and `pending > 0` expecting `canCancel: true` would pin it.

**Task quality:** Approved

**Reasoning:** Every finding from the first review is fixed as ruled. Both preview bodies come from the newest body with their guards and
grants kept, the preview now counts exactly as the matcher decides under every re-entry rule, and EN80 agrees with
`private.local_instant` in every zone tried without changing the callers that pass midnight or ordinary times. The two Minor items are a
stale comment and a missing test for a fix that is already correct.
