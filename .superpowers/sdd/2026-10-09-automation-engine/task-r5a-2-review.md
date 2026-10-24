# Task R5a-2 review: Settings → Calendars and My availability (8ab3b469..fe31c180, 6 commits)

1. **Spec Compliance:** ✅ (every screen, tab, step, filter, carry and ruling in the brief is built; EN372 is applied in both the wizard and the Availability tab; the R5a-1 carries, audit log and the no-people banner, are done; deviations 1–9 in the report are reasonable and stay inside the brief).
   ⚠️ Could not verify:
   - pgTAP: the local stack (55322) was down for this review (ECONNREFUSED), and I may not start it. `calendar_settings.test.sql` (39) and the report's mutations M1–M3 were not re-run. The mutation checks below are reasoned from the tests.
   - e2e: not re-run (not allowed). The screenshots in `design/built/r5a-2/` exist (20 files) but I did not open them.
   - The full e2e gate never ran clean in one pass: 427/2/7, with the two failing files then passing 21/21 alone. The full e2e was not re-run after fe31c180.
   - Whether the `created_at <> now()` skip in `private.calendar_audit` is pinned by any test. No test in this file reaches it. apply_pack or audit tests might, but I could not run them.

   Re-run here: the focused unit tests (`actions/calendars`, `calendars/words`, `audit/labels`, `nav`) pass, **108 / 108**.

2. **Strengths.**
   - **Re-created functions:** `calendar_archive`, `calendar_members_set`, `schedule_save` and `schedule_delete` match their only earlier bodies (20261022200537_calendars.sql) exactly, plus the audit lines. Each has `search_path = ''` and its revoke and grant restated. There are no overloads. The new `calendar_delete` follows the same `BK002`-then-`calendar_may_edit` pattern, with explicit grants, and aal2 comes in through `has_client_access → accessible_client_ids`. The private helpers are revoked from every role, service_role included.
   - **Audit design:**
     - The column list on the calendars trigger keeps `calendar_archive` from logging twice, and pgTAP pins this ("once, never also as a change").
     - Rows that are replaced whole are logged once per save through `calendar_audit`, which writes nothing when nothing changed (pinned for schedules, people and calendars).
     - Labels follow the existing `SETTINGS`/`VERBS` pattern.
     - About names the record and links to the right tab.
   - **Staff isolation is enforced twice:** on the server (`powers.admin` before any settings load; nav `admin: true`) and in the database (CR007 through `calendar_may_edit`, and clients' update policy, pinned "staff do not change them"). My availability filters to the caller's own schedules on the server, before anything reaches the client component.
   - **EN372 is applied everywhere:** `startingHours` is used both by the wizard's "their own hours, new" and by New schedule, in `calendar_timezone ?? client.timezone`. e2e checks the stored rows (Mon–Fri 08:00–17:00, America/Chicago).
   - **The e2e checks real behaviour:**
     - SQL reads of the made calendars, members, cents, slug, audit actions and the staff actor count;
     - BK011 shown in the dialog, and the slug refusal on its step;
     - keyboard tabs, axe at each state, 390 px with no sideways scroll, and claimProblems on each tab's rendered text.
   - **Copy** names no AI or tool and reads plainly. Nothing copies a dead link before R5b. The words live in one place (`words.ts`, unit-tested).
   - **The shared week grid** (`WeekRanges`) is a clean lift of Business hours: labelled native time inputs and per-range errors.

   Mutation reasoning (database not reachable). Each guard and the test that would catch its removal:
   - `calendar_may_edit` dropped from `calendar_delete`: "staff do not delete a team calendar" (CR007).
   - `has_client_access` dropped: the other-agency test expects BK002 but would get 42501.
   - The trigger's column list dropped: the archive test sees two rows.
   - The no-change skip dropped: the three "writes nothing" tests.
   - `calendar_people_audit_row` sorting dropped: the "same people again" test.
   - The `if v.active = p_archived` in `calendar_archive`: redundant with `calendar_audit`'s equality skip, so no test is needed.

3. **Issues.**

   **Critical:** none.

   **Important**

   - **I1. Editing a schedule's owner breaks the "own or the business's schedule" rule (BK012) for calendars already booking on it.**
     - **Where:** `src/components/calendars/schedules.tsx:169` (the "Whose hours" select is shown when editing, not only when creating), and `supabase/migrations/20261023021619_calendar_settings.sql:207` (`schedule_save` sets `owner_user_id = v_owner` with no check).
     - **What happens:** `calendar_members_set` refuses a member on someone else's schedule (BK012). `schedule_save` does not, so an owner or admin can open "Edit hours" on Dana's schedule (or the business's), choose Sam, and save.
     - **Why it matters:**
       - Every `calendar_members` row on that schedule now has Dana, or every person on the business's hours, booking on Sam's hours. The slot engine reads the member's `schedule_id`, so they are offered at the wrong times.
       - The next save of any of those calendars then fails with BK012, because `calendar_members_set` re-checks every row.
       - R5a-1 left `schedule_save` permissive, but this task's screen puts the change one click away, and nothing tests it.
     - **Fix:** in a new migration, `schedule_save` refuses an owner change when `calendar_members` rows on the schedule belong to a user other than the new owner (or, for a person's schedule, to anyone else). Use BK012 or BK011 with plain words, re-created from the body in this migration with the grant restated. In the dialog, either show "Whose hours" only for a new schedule, or say why it cannot change. Add a pgTAP pin (an admin moving a booked-on schedule to another person is refused) and one e2e or unit assertion.

   **Minor**

   - **m1. The calendars audit trigger logs `location_text`.**
     - **Where:** `20261023021619_calendar_settings.sql:70-72`.
     - **What:** the field holds the business address, a phone number, or a video link that may carry a passcode ("Address (optional)", "Number or note", "Link or note"). The comment on `private.audit_settings` says to attach it only to tables whose columns hold no contact values: address, phone and email are dropped, nothing else is. The `locations` table's own address and phone are kept out of the audit log for exactly this reason.
     - **Fix:** in a new migration, re-create `audit_settings` from its newest body (20261022144221_call_abroad.sql) and also drop `location_text`. Or log calendars through `calendar_audit` with an explicit column list. Pin it in pgTAP.

   - **m2. People are stored by email in audit rows.**
     - **Where:** `20261023021619_calendar_settings.sql:57-64`.
     - **What:** `calendar_people_audit_row` writes members' emails, and `schedule_audit_row` writes schedule names, which default to "<email>'s hours". Team audit rows store `user_id` and resolve the email when the page is shown (`who(subject)` on the Audit log page). Emails written this way stay in the log after a member is removed and never follow an email change.
     - **Fix:** store `user_id`s in `people` and let the Audit log page resolve them through its existing `emails` map. The schedule's name can stay.

   - **m3. A failed Duplicate leaves a partial copy and a stale list.**
     - **Where:** `src/components/calendars/calendar-list.tsx:74-89` (`duplicate`).
     - **What:** when `setCalendarMembers` fails after `saveCalendar` made the copy, the copy stays with no people and the row error shows. It is off, so nothing is booked on it, but it is an orphan.
     - **Fix:** after any partial success, still say "Made X (copy) without its people" in the status line.

   - **m4. The New calendar steps are not announced.**
     - **Where:** `src/components/calendars/calendar-wizard.tsx:116` (`onSubmit`, `setStep`).
     - **What:** moving to the next step replaces the dialog's content while focus stays on Next. "Step n of 4 · …" sits only in `aria-describedby`, so a screen-reader user hears nothing about the new step.
     - **Fix:** focus the step's first field or the step line (`tabIndex={-1}`) after a step change, or make the step line `aria-live="polite"`.

   - **m5. An unfiltered filter reads as its own name.**
     - **Where:** `calendar-list.tsx:229-238` (`Filter`).
     - **What:** with no filter set, each select's chosen option reads as its label ("Status", "Type", "Owner"), so the combobox is announced as "Status, Status". Matching the mockup is fine, but the empty option means "all".
     - **Fix:** make the first option "All statuses", "All types", "Anyone", keeping the visible label through `aria-label`.

   - **m6. Staff see a contradicting line on My availability.**
     - **What:** the Settings layout's general staff line, "Only owners and admins can change them", also shows there, where staff do change their own hours (report deviation 9).
     - **Fix:** a one-line exception in the layout for `my-availability` (and `my-calls`, which has the same contradiction).

   - **m7. `reorderServices` accepts a subset of ids.**
     - **What:** a subset gets sorts 0..k−1 that can collide with the services left out. The UI always sends them all.
     - **Fix:** `.refine` that `ids` covers every service the client has, or refuse otherwise.

   - **m8. The full e2e gate was not one clean pass.**
     - **What:** 427/2/7, and the 7 did not run. Both failures are explained: this task's pin, and the implementer's own leftover cron job from a cut integration run. Both files then passed 21/21 alone, and the full e2e was not re-run after fe31c180.
     - **Fix:** the merge gate's full e2e is the check of record (as in EN376). The int failure, reply-suggest at night, is not this task's code (carry C184).

4. **Assessment.**
   **Task quality:** Needs fixes
   **Reasoning:** The build matches the brief and the approved mockup. Staff isolation, the re-created functions and the audit carry are solid and well tested. One gap needs fixing: the new Edit hours screen lets an admin move a schedule that calendars book on to another person, which breaks the BK012 rule and gives those calendars wrong times. It needs a database guard and a test.
