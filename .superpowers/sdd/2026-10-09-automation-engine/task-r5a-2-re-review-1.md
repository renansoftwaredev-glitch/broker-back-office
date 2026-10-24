# Task R5a-2 re-review 1 (fix rounds 1 and 2; fe31c180..1c015fea, 9 commits, .superpowers excluded)

1. **Spec Compliance:** ✅ The fixes close I1 and m1–m7 from task-r5a-2-review.md, and the race named in EN380. m8 was left to the merge gate (EN378).

   **Run here on the lane 1 database (553xx):**

   | Check | Result |
   |---|---|
   | pgTAP `calendar_settings.test.sql` | **48 / 48** |
   | pgTAP `calendars`, `call_abroad`, `audit_team` | **201 / 201** |
   | int `tests/integration/calendars.test.ts` | **9 / 9** (both new race tests included, 64 s) |
   | unit: `actions/calendars`, `audit/*`, `calendars/*`, `settings/*` | **39 / 39** |
   | typecheck | clean |

   **Read-only checks on the database:**
   - The applied bodies match the file: `for share` in `calendar_members_set`; BK013 in `schedule_save`; `location_text` dropped in `audit_settings`; `jsonb_agg(m.user_id…)` in `calendar_people_audit_row`.
   - Each function exists once: no overloads, `prosecdef`, `search_path=""`.
   - ACLs: the two public functions give execute to authenticated only; the two private ones to postgres only.
   - `authenticated` has no insert or update on `availability_schedules`, `calendar_members` or `availability_rules`, so the definers are the only way in.
   - The migration list ends at 20261024010036.
   - The fix commits are on no remote (`git branch -r --contains 30e32202` is empty), which is the condition EN380 set for editing the migration in place.

   ⚠️ **Could not verify:**
   - **The share-lock mutant through the int race test.** Running it needs a committed function change on the database, which my rules forbid. The implementer's mutation table shows test A fails without `for share`. I reasoned it through and agree: without the share lock, the BK012 check reads the old owner, then the foreign key's key-share at the insert waits behind `schedule_save`'s `for update` and goes through afterwards.
   - **The screens.** I did not see the phone layout of the filters (m5, two to a row) or the Edit hours dialog without "Whose hours". No screenshots were taken, and Playwright is not allowed. The merge gate's full e2e (axe, 390 px with no sideways scroll) is the check of record.

2. **Strengths.**
   - **I1 is fixed in the database, not only on screen.**
     - `schedule_save` is re-created from its newest body (20261023021619). The only addition is the BK013 block, placed after both `calendar_may_edit` checks, so staff still get CR007 first.
     - Giving a schedule to the business stays allowed, which matches BK012's rule.
     - A save that keeps the owner is never blocked by a leftover row (pinned).
     - The dialog shows "Whose hours" only for a new schedule (`!me && !schedule`), and a unit test fails without that condition.
   - **The race is closed both ways round.**
     - `calendar_members_set` (newest body, with only the four-line lock added) holds the schedules it names `for share`, in id order, from before BK012 to the end of the transaction.
     - `schedule_save` already held its schedule `for update` before BK013.
     - Two int tests use real held-open sessions (the R5a-1 pattern) and check the wait, the error code, and the end state of both tables.
     - No deadlock path: `schedule_save` locks one schedule row; `calendar_members_set` locks its calendar, then schedules in id order; `for share` locks never conflict with each other.
   - **m1:** `audit_settings` is re-created from its newest body (20261022144221), with its revoke and comment restated. pgTAP pins that both an insert and an update are logged without the meeting link or the phone number.
   - **m2:** people are logged by user id (pinned with `[]` → the two ids). `auditDiff(…, person)` names them, and the calendar owner, through the page's existing `who`, with "Former member" for someone removed. Rows logged as text before the fix still show as text (unit-tested).
   - **m3:** `duplicateCalendar` makes the copy, then sets its people, and deletes the copy if the people fail. It shares `calendarRow`, `memberRows` and `calendarSaveFailure` with the existing actions, and its unit test covers success, the clean-up and a slug clash.
   - **m4–m7:**
     - the step line is a polite live region (m4);
     - empty filter choices read "All statuses", "All types", "Anyone" (m5);
     - `StaffSettingsNote` leaves out My availability and My calls, tested through the real layout with an owner control (m6);
     - `reorderServices` takes only the client's whole list, each service once (m7: partial, doubled and foreign lists are tested).
   - **Mutants I ran:** each in a scratch copy of the pgTAP file, inside its own `begin; … rollback;`. I checked each file started with `begin;` and had no BOM. Afterwards the real file passed 48/48, the live `schedule_save` still had BK013, and the demo agency was intact.

   | Mutant | Result |
   |---|---|
   | BK013 guard removed from `schedule_save` | **killed** (tests 44, 45) |
   | `location_text` kept in `audit_settings` | **killed** (tests 40, 42) |
   | `for share` removed from `calendar_members_set` | survives pgTAP, as expected in one session; the int race test A is the test that catches it |

3. **Issues.**

   **Critical:** none.

   **Important:** none.

   **Minor**
   - **n1. A failed Duplicate clean-up is silent.** In `src/lib/actions/calendars.ts` (`duplicateCalendar`), when `calendar_delete` itself fails during the clean-up, its error is ignored. The member sees the people error while an Off copy with no people stays, and it is not on the list until the next reload. This is unlikely (it needs two failures in a row), the ponytail note records it, and the copy starts Off. Fix if wanted: when the delete fails, call `refresh()` before throwing so the leftover copy shows, or add "the copy is still there, off" to the message.

4. **Assessment.**
   **Task quality:** Approved
   **Reasoning:** Every finding from the review is fixed, each with a test that fails without its fix; I killed two of the mutants myself, and the third is caught by the int race tests. The new migration re-creates its functions from their newest bodies, restates their grants and adds no overloads. I found nothing the fixes broke: pgTAP 249/249, int 9/9, unit 39/39, typecheck clean.
