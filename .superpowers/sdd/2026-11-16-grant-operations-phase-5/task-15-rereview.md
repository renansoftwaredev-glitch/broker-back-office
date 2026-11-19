# Task 15 fix wave: re-review (4279206c..7ba18ada)

Read-only. I diffed every re-created body against its newest earlier body with `awk` extraction and `diff`, read the page, unit and pgTAP diffs, and ran catalog queries on the local DB. I ran no tests.

## Strengths

1. **Every re-created function equals its newest earlier body except the intended lines.** I confirmed no later `20261125*` file re-creates any of the seven, so each predecessor is the newest.
   - `grant_submission_record` (from 000900:179): the only changes are the `v_closed` variable, the `done`/`marked` CTEs (final_fix.sql:151-165), and `closed_milestones` in the audit (:170). Validation, the T2-b deadline, the stage move, the audit row, the `Test data: ` notice and the revoke/grant are all kept.
   - `grant_ops_analytics` (from 001310): two hunks only. `unticked` (:232-234) gains the `closed_by_submission_id` arm and keeps the T11-a predicate as the other arm; `tasks_on_time` and `tasks_late` get `and not unticked` (:315-316). Every test-data and workspace filter and the `is_client_admin` gate are unchanged.
   - `grant_application_lead_set`, `grant_ops_lead_cleanup`, `grant_version_fingerprint_set`, `grant_version_internal_approve` and `grant_application_outside_move`: each differs only by the `Test data: ` prefix. The prefix uses `o.data_origin`, the version's `test_data` (from the grant, C-8), and `not v_live` respectively. No guard flag, audit row or revoke was lost: revokes and grants are re-issued at :180, :343, :391, :425, :457, :532, :606. The lead-cleanup trigger is untouched and still points at the same function name.
2. **Deletion cannot be blocked.** The key is `on delete set null (closed_by_submission_id)` (:19-20). The catalog shows `ON DELETE SET NULL (closed_by_submission_id)`, so only the nullable column is nulled and `workspace_id` is not touched. `grants_p5_submissions.test.sql` (new, last section) runs `delete from clients` for the client (fx) that owns `app_a`, with submissions, corrected resubmissions and a closed milestone (`m_internal`), and uses `lives_ok`. The `app.grant_disposing` switch only turns off the F5 kept-documents guard, which is another test's subject.
3. **Submission behaviour is right.**
   - Submit-by `done_at = least(now(), v_at)` (:152). `v_at > now()` is already refused, so the value is the client's time. The milestone is left unmarked.
   - The other three kinds, `done_at is null` only, are set to `now()` and marked. Done tasks are not selected, so they are untouched. Follow-up and report-due kinds are not touched.
   - A resubmission selects no open rows, so it makes no second close and raises no error. The first mark stays, and the test asserts that.
4. **Backfill.** It takes the submission that nothing supersedes. It is a plain `UPDATE ... FROM` with `done_at is null`, so it does nothing on an empty database and nothing on a database already fixed (re-run safe). The implementer also ran the extracted block in a rolled-back transaction.
5. **Analytics.** `closed_by_submission_id is not null` forces `unticked`, so such a milestone leaves `tasks_on_time`, `tasks_late`, `tasks_open` and the workload open/overdue counts, and lands only in `tasks_closed_unticked`. The pgTAP case moves from 1/1/3/1 to 1/1/3/3, with one past-due and one future-due closed milestone, so the old "counted as on time/late" bug would fail it (the report's RED #14 shows that).
6. **Tests assert behaviour.** The pgTAP cases check exact notice texts (live plain, test data prefixed), exact `done_at`/mark rows, the audit object, and exact analytics JSON. The unit test brackets the date boundaries for both the stated-time and day-only deadlines.
7. **C-1 and C-6 hold.** All seven re-created functions were first created in `20261125*` Phase 5 files. The only DDL is on `grant_milestones`, a Phase 5 table. The writes to `tasks` are data changes made as `grant_application_withdraw` already makes them. The contracts note is compatible: an optional trailing parameter with a default, and no field change, so 1.1 stays.
8. **Words.** The new strings ("Closed when the application was submitted", the `unticked` tooltip) name no tool or vendor and promise nothing. Plan B4's added sentence is words only.

## Issues

### Critical

None.

### Important

None.

### Minor

1. **System-closed tasks now emit `task.completed` engine events.** `tasks` carries the AFTER UPDATE trigger `engine_task_completed` (it calls `private.engine_emit`). Each submission now closes up to three more tasks than before, and the backfill closes every open pre-submission task of every already-submitted application in one statement (final_fix.sql:193-199). The withdraw precedent already does this for one task. Any workflow a client built on "task completed" will fire for steps nobody ticked. Fix: before staging, check whether any workflow listens to `task.completed`; if one does, note it in the stage report or move the backfill behind the same suppression the engine offers.
2. **A task reopened after the submission closed it is inconsistent between the page and analytics.** (Report concern 4.) The page shows it open (`ops-sections.tsx:88` needs `done and marked`), but analytics counts it as closed without being ticked, so it appears in neither open nor overdue. Rare. Fix: clear `closed_by_submission_id` when a task is reopened, or add `t.done_at is not null` to the new analytics arm (final_fix.sql:232).
3. **The B2 test shows the delete works but has no RED against a NO ACTION key** (the report lists no such run). It would only fail if the cascade order were unlucky. The `set null` clause is correct by inspection, so this is a coverage note only.
4. **"Plan the dates" is still offered as a secondary button when every date is past** (`next-step.ts` change only affects the primary step; report concern 3). It answers "Planned 0 dates". Fix: hide the button with the same `planAhead` check.
5. **The "Closed" badge has no icon.** `status-badge.tsx` renders an unknown status as text only. It reads fine, but the file says a status is always icon plus word. Fix: add `closed` to `KNOWN` with an icon.
6. **`planAhead` mirrors the database plan in TypeScript** (`milestonePlan` is otherwise only used in tests, and `basis` is inferred from `d.at`). It matches `grant_milestone_plan` for stated and unknown times today, but it is a second copy. Fix: if the database plan changes, change both; a stage-2 helper would remove the copy.

## Assessment

**Ready: Yes.** No lost rule and no Critical or Important issue. The six Minor items can go to the stage report. Not verified by me: that the pgTAP suites and the render check pass (I did not run them; I relied on the implementer's report and the code and catalog evidence above).
