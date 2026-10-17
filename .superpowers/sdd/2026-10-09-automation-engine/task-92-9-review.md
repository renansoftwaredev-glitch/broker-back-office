# Task 92-9 review: funding deadline carries (C24, C25, C26, C29, C30, C31, C32) and Agency HQ set-up facts in SQL (C126)

Reviewed: `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, commits f8664605 and 9a79f7f9 on base 9e050c01.
Inputs: task-92-9-brief.md, task-92-plan.md (rows C24, C25, C26, C29, C30, C31, C32, C126), task-92-9-report.md, task-92-9-package.diff.
The controller's accepted choices were judged for correctness only: the wider C126, column grants on registrations, the cautious C26 "missed" rule, and Funding HQ loading the team for staff.

## Verdicts

- **Spec: compliant.** Every row is built as the brief asks, and the accepted extensions are correct.
- **Quality: Needs fixes.** Critical 0, Important 1, Minor 4.

## Spec, row by row

| Row | Verdict | Evidence |
|---|---|---|
| C24 | Met | `state_deadlines_open(bigint[], date)` filters `c.id = any(p_client_ids)` on the clients scan (M:75). `state_deadlines_due` passes `array(accessible ∩ p_client_id)` (M:91-92). An empty set becomes `'{}'`, never null, so it never widens to "every client" (mutation M1 confirms the tests guard this). The alerts job passes null, which means every client. I re-checked the "same rows" claim with 500 extra funding clients and mixed VA registrations, every 9 days over two years (2026-10-16 to 2028-10-16): filtering inside vs. filtering outside gave **0 differing rows** (`EXCEPT ALL` both ways). EXPLAIN ANALYZE on the body: with one id, the clients scan keeps 1 row and the sort sees 3 rows. With null, the scan keeps 501 rows and the sort sees 1502. The claim holds. |
| C25 | Met | `done_by`/`done_at` with an FK index (M:28-31). Only `state_deadline_done` writes them (182500:27-30). Members get column grants that leave them out (M:33-36), and the tests refuse `done_by` and `done_at` from members. Audit uses `private.audit`, with one row per real change (M:175-179, 182500:33-34). |
| C26 | Met (see M-2) | prev/next logic at M:54-73. Missed only if the line existed on that day. pgTAP covers the day itself, the day after, the new year, a late-recorded registration, a held one and a lapsed one. TS `pastDue` is unchanged. Its comment is updated. |
| C29 | Met (see I-1, M-1) | The skip closes the open `deadline:<state>:<kind>:*` tasks in the same plpgsql call (M:167-170). Undo touches no task. The pre-review fix does the same on mark-done (182500:31-32). |
| C30 | Met | `c.pack_key = 'funding'` (M:196). Tested. Mutation M20 is caught. |
| C31 | Met (see M-3) | The server refuses 22023 when `p_skip` is set and the deadline is `if_registered` (M:160-163). `(state, kind)` is the PK of `private.state_deadlines`, so the check cannot catch a non-renewal row. The action refuses first, from static rules, so it is no oracle. The UI hides the button (deadlines.tsx:69-79). |
| C32 | Met | "By <email> on <day>" (deadlines.ts:83-98). Funding HQ loads `getClientTeam` for every viewer. |
| C126 | Met, wider by agreement | The body is the payments body plus 7 columns and 2 joins (diffed against 20261013222233). It stays security invoker, with search_path `''` and the same grants. `setUpClients` matches Home's checklist: `sendingReady({null,null})` equals `sendingReady(null)`, the first location is the lowest id, and workflows are enabled and not deleted. |

Global constraints:
- **Newest bodies.** Each re-created function was diffed against the last `create … function` before this task:
  - `state_deadlines_open`, `_due`, `_skip` and `_skipped` against 20261014115057;
  - `state_deadline_alerts` against 20261014113056 (only the call line changed);
  - `agency_hq_summary` against 20261013222233;
  - `state_deadline_done` (182500) against 173943 (only the task update was added).

  Security mode, search_path and grants are kept. The live ACLs match the migration statements.
- **No oracle.** `state_deadline_done` gives an unknown id and another agency's id the same 42501 "client not found" before any work (tested). Mutation M14 is caught.
- **Money.** No money column was added. The new HQ fields reach only server components (`HqTable` and `DataList` have no "use client"), so they never enter the RSC payload.
- **Funding text.** I ran every new string through `claimProblems`: the refusal (both cases), "Deadline marked done", both "by …" forms and the three audit labels. All return `[]`.
- **Migrations.** Two migrations, stamped by the CLI. Neither touches engine SQL, `step.ts`, `run.ts` or the payments files.

## Answers to the six questions

1. **agency_hq_summary leaks.** None found. Every new fact is a subquery or join keyed on `c.id` and read under the caller's RLS (invoker). These are the same tables and the same RLS as the removed `loadSetup` reads and Home's `clientFacts`.
   - Turning it into a definer (M21) fails 12 + 4 tests.
   - Dropping the client key on `has_contact` (M25) or on `connections` (M26) fails tests.
   - `messaging_settings` has a PK on client_id, so the join cannot duplicate rows.
   - The result is bounded at one row per active client, so only the existing HQ-wide 1,000-client ponytail cap remains.
   - Gap: `workflow_on`'s `deleted_at` filter is untested (M-4).
2. **C26 stuck or never due.** A line cannot stay stuck after "Mark as done": renews becomes prev + 1 year, which is greater than prev. A line also never stays hidden: once `renews_on` is past, prev catches up with it. Two edges remain (M-2):
   - While a date stays missed, the next cycle's alerts and task never come.
   - Deleting and re-adding a registration clears a missed renewal.
3. **C29 transaction and race.** The task is closed in the same transaction. **There is a race**, and I reproduced it (M-1).
4. **C31 server refusal.** It is enforced in the definer. M6 is caught, and nothing else writes `state_deadline_skips`. Skip rows from before this task are not cleaned up (M-3).
5. **Audit who and when.** `audit_log` stores `actor_user_id` and `created_at`, and its select policy is owners and admins only (owners only for security incidents). The rows carry no email: `after` holds only the dates. The emails in the UI come from `getClientTeam`, which staff already get on the contacts, pipelines and documents pages. No new class of exposure.
6. **C24 EXPLAIN and the same rows.** Both hold. Evidence is in the C24 row above.

## Findings

### Critical
None.

### Important

**I-1. The task-closing update in the two definers has no test that pins its scope.** At `supabase/migrations/20261016173943_deadline_audit_and_hq_setup.sql:168-169` and `supabase/migrations/20261016182500_deadline_done_closes_task.sql:31-32`, `update public.tasks … where t.client_id = p_client_id and starts_with(t.engine_key, 'deadline:<state>:<kind>:')` runs as the definer, so RLS does not stop it. Four mutations pass all 78 tests in `supabase/tests/state_deadlines.test.sql`:
- M13: drop `t.client_id = p_client_id` from the skip.
- M15: the same drop in done.
- M12 and M16: widen the prefix to `'deadline:'`.

The tests at :211-221 and :238-245 only check that the target task closed.

Failure scenario: a later edit loses the client predicate, for example a refactor to `where starts_with(...)`. One owner's "Does not apply" then closes every open Texas deadline task of every agency on the platform, and nothing fails.

Fix (tests only):
- Before the skip at :213, give another client (A or C) an open `deadline:TX:sales_based_broker:…` task, and give B an open task with another engine key (for example `deadline:CA:…`, or a plain task).
- Assert that both stay open after the skip and after the mark at :240.

### Minor

**M-1. The hourly alert job can re-create a task between a skip (or mark) and its commit.** Code: `private.state_deadline_alerts` at `20261016173943…sql:110-126`.
- The loop's cursor snapshot is taken when the job starts.
- The task insert at :121-125 re-checks neither the skip nor the registration.
- The skip's `UPDATE` at :168 cannot see a task the job inserted but has not committed.

I reproduced this on the local stack with a throwaway committed fixture, deleted afterwards:
1. Session A: `begin; select private.state_deadline_alerts('2026-11-01', X); select pg_sleep(4); commit;`
2. Session B, 1.5 s later, as the owner at aal2: `state_deadline_skip(X, 'TX', 'sales_based_broker', true)`. It returned `t` and committed first.
3. After both commits: one skip row, and the task `deadline:TX:sales_based_broker:2026-12-31` is **open**.

The same applies to `state_deadline_done` (182500:31). The window is the whole job, which covers every funding client in one transaction.

Related effect: two concurrent "Mark as done" calls both read the line as open. Both return `true`, both write a `deadline.marked_done` audit row, and the second re-stamps `done_by`. So the report's "a repeat writes no row" holds only for repeats made one after another.

Fix:
- `perform pg_advisory_xact_lock(<client id>)` (or `select … from clients where id = p_client_id for no key update`) as the first write step of `state_deadline_skip` and `state_deadline_done`, with done's open-line read after the lock.
- In the alert loop, take the same lock, then re-check the line with a fresh statement before inserting the task and notifications.

**M-2. Two edges of C26.** Code: `20261016173943…sql:53-73` and alerts :115-116.
- (a) While a yearly date stays missed, `state_deadlines_open` returns the missed date, so `v_left < 0` skips the line and **no 60/30/7 alert or task is ever made for the next cycle**. Checked in a rolled-back transaction: for a funding client created on 2026-10-13, on 2028-01-14 (60 days before 2028-03-15) California's line is 2027-03-15 and `state_deadline_alerts` returns 0, with no CA notification or task. Before C26, the 2028 alerts would have fired. The past-due line, plus the earlier cycle's overdue task (if nobody closed it by hand), is then the only signal.
- (b) The "missed" test for a renewal reads `r.created_at` (:69). An admin who deletes a held VA registration and records it again (for example to fix a typo) after a missed Sep 15 silently rolls the line to next year, without "Past due". This comes from code reading; I did not run it.

Fix: record both in the plan as accepted. Or have the alert loop also consider the next date while a missed one is open, and key the "existed that day" test on the earliest registration of that state and kind (or on an audit row) rather than on the current row's `created_at`.

**M-3. Skip rows recorded before C31 keep hiding a held renewal.** `state_deadlines_open` honors any skip (:81). The migration does not remove existing `private.state_deadline_skips` rows on `if_registered` deadlines. Before this task, "Does not apply" was offered on renewals.

Failure scenario: on a database where an admin skipped Virginia's renewal under Task 90, the renewal stays hidden and gets no alerts after this migration, although the server now says it "always applies". It shows only under Not applying, with Undo.

Fix: in the migration, `delete from private.state_deadline_skips s using private.state_deadlines d where d.state = s.state and d.kind = s.kind and d.if_registered;`. Or ignore skips for `if_registered` at :81. If you ship the delete, an `audit` row for it is optional.

**M-4. Two smaller test gaps (the code is right).**
- (a) `workflow_on`'s `and w.deleted_at is null` (`20261016173943…sql:400`): mutation M22 passes all 60 tests in `agency_hq_summary.test.sql`. The only trashed and enabled workflow belongs to C, which also has live enabled ones (fixture :159-170). Add a trashed, enabled workflow to B, whose only live workflow is off.
- (b) `state_deadline_done`'s conflict path `done_by = excluded.done_by` (`20261016182500…sql:30`): mutation M19 passes. The only mark in the tests inserts a new registration. Mark done a line whose registration already exists, for example after `a lapsed Texas registration is not done` (state_deadlines.test.sql:101), and assert `done_by` and `done_at`.

### Notes (not counted)
- Lane 2 branches (for example feat/lane2j) still call `rpc("clients_with_contacts")` in `src/lib/hq/load.ts:23`, and it carries the 20261016161240 migration. Any lane-2 commit cherry-picked onto feat that touches `src/lib/hq/load.ts` or `database.types.ts` must keep this task's version. The function is dropped here.
- After "Mark as done" on a missed yearly line, the line comes straight back with next year's date. This is consistent with Task 90's always-listed design: renews_on becomes the next date owed.
- I did not run e2e. The UI-only C31 button hiding is covered by `tests/e2e/deadlines.spec.ts` (VA line has no "Does not apply"), and the server refusal is mutation-tested.

## Mutations tried

How: database mutations replaced the live function with `create or replace` (from `pg_get_functiondef`), ran the pgTAP file through psql in its own rolled-back transaction, then restored the saved definition. All six definitions were confirmed byte-identical afterwards, and the files re-ran clean (state_deadlines 78/78, agency_hq_summary 60/60, app_shell 18/18). TS mutations were `sed` edits, each reverted with `git checkout -- <file>`, and `git status` is unchanged. Unit and e2e were never run together.

| # | Where | Mutation | Result |
|---|---|---|---|
| M1 | state_deadlines_due | pass null (all clients) when no id is given, else `array[p_client_id]` | caught (4 fail: owner/agency lines, C24 staff, aal1) |
| M2 | state_deadlines_due | drop `p_client_id is null or a = p_client_id` | caught (test 4 fails, then the file errors) |
| M3 | state_deadlines_open | never keep prev (`then y.next`) | caught (6 fail, C26 block) |
| M4 | state_deadlines_open | drop the registration `created_at <= prev` | caught (1 fail: late-recorded VA) |
| M5 | state_deadlines_open | drop the client `created_at <= prev` | caught (12 fail) |
| M6 | state_deadline_skip | no `if_registered` refusal | caught (C31 and audit) |
| M7 | state_deadline_skip | the task update closes nothing | caught (C29) |
| M8 | state_deadline_skip | undo reopens the tasks | caught |
| M9 | state_deadline_skip | audit even when nothing changed | caught |
| M10 | state_deadline_skip | audit actor null | caught |
| M11 | state_deadline_skip | prefix `deadline:<state>::` (closes none) | caught |
| M12 | state_deadline_skip | prefix widened to `deadline:` | **survived** (I-1) |
| M13 | state_deadline_skip | drop `t.client_id = p_client_id` | **survived** (I-1) |
| M14 | state_deadline_done | drop `require_client_admin` | caught (9 fail, incl. no-oracle pair) |
| M15 | state_deadline_done | drop `t.client_id = p_client_id` | **survived** (I-1) |
| M16 | state_deadline_done | prefix widened to `deadline:` | **survived** (I-1) |
| M17 | state_deadline_done | the task update closes nothing | caught |
| M18 | state_deadline_done | renews = today + 1 year | caught |
| M19 | state_deadline_done | conflict path keeps old `done_by` | **survived** (M-4b) |
| M20 | state_deadlines_skipped | drop the `pack_key` filter | caught (C30) |
| M21 | agency_hq_summary | SECURITY DEFINER | caught (12 + 4 fail) |
| M22 | agency_hq_summary | `workflow_on` counts trashed workflows | **survived** (M-4a) |
| M23 | agency_hq_summary | `workflow_on` ignores `enabled` | caught |
| M24 | agency_hq_summary | last location instead of first | caught |
| M25 | agency_hq_summary | `has_contact` on any client | caught (app_shell) |
| M26 | agency_hq_summary | connections of every client | caught |
| T1 | actions/rules.ts | no renewal refusal in `setDeadlineSkip` | caught (rules.test) |
| T2 | funding/deadlines.ts | `renewal: false` | caught (deadlines.test) |
| T3 | hq/setup.ts | `contacts: 1` | caught (setup.test) |
| T4 | hq/setup.ts | `workflowOn: true` | caught (setup.test) |
| T5 | funding/deadlines.ts | skipped line drops `who` | caught (deadlines.test) |

Other checks run: C24 rows equal (0 differences, 500 clients, 82 days over two years); EXPLAIN ANALYZE of the open body with one id and with null; the M-1 race reproduced; M-2(a) alert suppression confirmed; `claimProblems` over every new string.

---

# Re-review 1 (fix round 1)

Reviewed: commit 005c9b6a on base 9a79f7f9 (lane 1, stack 553xx). Inputs: task-92-9-fix-1-package.diff and the "Fix round 1" section of task-92-9-report.md.
New migration `supabase/migrations/20261016185038_deadline_fix_round_1.sql` (called F below).

## Verdict

**Needs fixes.** Critical 0, Important 0, Minor 3.

All first-review findings are fixed in the code, and I verified that each fix behaves correctly. The M-1 fix is right in both orderings. Two of its guards survive mutation, though: the job's re-read of the line (R-1) and done taking the lock before it reads (R-2). Precedent from 92-5 asks for a short round in that case: two tests, plus a ponytail note (R-3).

## First-review findings

| Finding | State | Evidence |
|---|---|---|
| I-1 | Resolved | New pgTAP cases cover the reach of both updates. All four first-review mutations are now caught against F's bodies: client predicate dropped on skip (1 fail) or on done (1 fail), prefix widened on skip (2 fail) or on done (1 fail). |
| M-1 | Resolved in code, see R-1 and R-2 | Ordering "job first": the integration test fails without the job's lock (R1), the skip's lock (R3) or done's lock (R4). Ordering "skip committed after the job's snapshot, before its lock": a superuser session held the client's lock, recorded a CA skip and committed while the job waited. The original returned 0 alerts and 0 open tasks. With R2 (no re-read) it returned 1 alert and 1 open task for the skipped line. Double "Mark as done": the original returned t then f, with 1 audit row. With R5 (lock after the read) it returned t then t, with 2 audit rows. |
| M-2(a) | Resolved | F:130. Next = prev + 1 year always holds, because both are the same MM-DD and prev < today ≤ next. Done closes only tasks up to its date (F:238-240), and the skip still closes all. Mutations R6 (done closes later cycles) and R7 (no next-cycle date) are caught. |
| M-2(b) | Resolved; edge acceptable | `private.registration_firsts`: a definer trigger with search_path `''`, execute revoked, backfilled, cascading with the client. Members cannot write `created_at` (C25's column grants), so they cannot backdate it. Mutations R8 (read the current row) and R9 (latest date wins) are caught. |
| M-3 | Resolved; safe to re-run | I ran F:52-60 twice in a rolled-back transaction, with one VA skip (a renewal) and one TX skip. Run 1 deleted VA, kept TX, and wrote one `deadline.unskipped` audit row with no actor and `before = {skipped_by, skipped_at}`. Run 2 deleted nothing and added no audit row. The Audit log page shows a null actor as "System" and displays no `before` for deadline rows. |
| M-4 | Resolved | (a) The trashed-workflow mutation fails 2 tests. (b) Keeping the old done_by on conflict fails 1 test. |

## The coordinator's questions

- **Lock key and scope.** The key is one per client, `'state_deadlines:' || client_id` (F:135, :182, :225). It does not serialize clients against each other. Two actions on the same client but different deadlines also wait for each other, which is harmless. However, the hourly job is one transaction and takes the lock for every client with a line within 60 days, so it holds all of them until it commits (R-3).
- **Lock order and deadlock.**
  - User paths take one lock. Before it they only read: `require_client_admin` and the existence checks write nothing.
  - The job takes deadline locks in cursor order, then the `notification:` locks inside `notification_add`.
  - No path takes a `notification:` lock and then a deadline lock.

  So there is no cycle between the job and a user. Two jobs running at once could order their clients differently. Postgres would detect that deadlock and abort one, and cron runs again next hour. Cron does not overlap itself, and nothing else calls the job concurrently except the integration test, which runs one job at a time. This is noted only.
- **M-3 re-runnable and audit kept.** Yes to both (see the table).
- **The M-2(b) edge is acceptable.** A client that held a registration long ago, removed it, and records it again just after a fee date sees that date as past due. The error is on the safe side: a visible reminder rather than a silently lost miss. One click clears it. "Mark as done" moves the line to next year, and so does entering `renews_on` in the form. The cost is one `deadline.marked_done` audit row for a date that may not have been owed. Renaming a registration's state carries its original `created_at` to the new state through the `update of state` trigger. That is the same kind of edge, also acceptable.

## New findings (all Minor)

**R-1. The job's re-read of the line is untested.** `continue when not exists (select … from private.state_deadlines_open(array[v.client_id], p_today) …)` at F:136-137. Mutation R2 (`continue when false and not exists …`) passes all 87 pgTAP tests and all 3 tests in `tests/integration/deadlines.test.ts`. The integration test covers only "the job takes the lock first".

Failure scenario, reproduced as described in the M-1 row:
1. An owner's skip holds the client's lock.
2. The hourly job's cursor has already listed the line, and the job waits for that lock.
3. Once the skip commits, the job without the re-read makes the task and sends the alerts for a deadline that no longer applies.

Fix: add a second race test. A superuser session takes `pg_advisory_xact_lock(hashtextextended('state_deadlines:' || id, 0))`, inserts the skip (or the registration), sleeps and commits, while the job starts after the lock is taken. Then assert that no task or notification was made.

**R-2. Done taking the lock before it reads is untested.** At F:225, the lock comes before the open-line read at :226-230. Mutation R5 moves the lock after the read, and it passes both suites. The report claims the result ("two 'Mark as done' at once … the second returns false"), but no test checks it.

Failure scenario, reproduced: with R5, two owners mark California at the same moment. Both calls return true and two `deadline.marked_done` rows are written. On the original, the second call returns false and one row is written.

Fix: add an integration test where one owner's `state_deadline_done` runs inside a held-open transaction (superuser session with the owner's claims), the second owner's call comes in, and the test asserts `false` and one audit row.

**R-3. The job holds one advisory lock per in-window client until it commits.** At F:135, the job locks each client that has a line 0 to 60 days out, every hour, whether or not that line is due an alert. In November and December, every funding client is in the window (Texas, 2026-12-31). Two effects:
- The shared lock table has a ceiling. Locally, one transaction holding 11,000 such locks worked and 14,000 failed with "out of shared memory". That table is shared, so near the ceiling other sessions fail too. Hosted instances with fewer `max_connections` hit it sooner.
- An owner's skip or mark on any of those clients waits for the whole job, and `authenticated` has an 8 s statement timeout.

This is fine at today's size. The repo rule asks for a `ponytail:` comment that names the ceiling (about max_locks_per_transaction × max_connections, shared) and the upgrade path:
- lock only lines that will act this hour, that is, after checking the task and this mark's notifications; or
- run the job one client per transaction (a procedure with COMMIT).

## Mutations tried (re-review)

How: each mutation used `create or replace` from a saved `pg_get_functiondef`. I ran `state_deadlines.test.sql` through psql. For the lock and re-read guards I also ran `tests/integration/deadlines.test.ts` alone (no unit or e2e alongside). Each definition was then restored and confirmed byte-identical. The race and double-mark probes used a throwaway committed agency and client, deleted afterwards (0 rows left). Afterwards state_deadlines passed 87/87, and `git status` is unchanged.

| # | Guard | Mutation | pgTAP | Integration |
|---|---|---|---|---|
| R1 | job lock (F:135) | removed | pass | **caught** |
| R2 | job re-read (F:136) | `continue when false and …` | pass | pass: **survived** (R-1) |
| R3 | skip lock (F:182) | removed | pass | **caught** |
| R4 | done lock (F:225) | removed | pass | **caught** |
| R5 | done lock before read | lock moved after the read | pass | pass: **survived** (R-2) |
| R6 | done closes up to its date (F:240) | condition removed | **caught** | not run |
| R7 | next-cycle date (F:130) | `v.due_on` kept | **caught** (2) | not run |
| R8 | firsts in `_open` (F:89-91) | read current `registrations.created_at` | **caught** | not run |
| R9 | `least()` in the trigger (F:41) | latest wins | **caught** | not run |
| I1a-d | first-review I-1 mutations | client predicate / prefix, skip and done | **caught** (all four) | not run |
| M4a / M4b | first-review M-4 | trashed workflow counts / old done_by kept | **caught** | not run |

Probes: M-3 data step run twice (rolled back); the snapshot-first race (original vs R2); the double mark (original vs R5); the advisory-lock ceiling (11,000 ok, 14,000 out of shared memory).

---

# Re-review 2 (fix round 2)

Reviewed: commit cdc8b6cb on base 005c9b6a (lane 1, stack 553xx). Inputs: task-92-9-fix-2-package.diff and the "Fix round 2" section of task-92-9-report.md.
New migration `supabase/migrations/20261016192803_deadline_job_locks_acting_lines.sql` (called G below).

## Verdict

**Needs fixes.** Critical 0, Important 1, Minor 0.

The SQL is right. The unlocked pre-filter cannot miss a line that should act, the re-check under the lock is complete, and the newest-body rule is kept. The new integration tests are the problem: they depend on the CLI's speed (Q-1). On unchanged code they fail more often than they pass here, and their race checks can pass without the race ever happening.

## R-1, R-2, R-3

| Finding | State | Evidence |
|---|---|---|
| R-3 | Resolved in SQL | G:33-39: a line takes the lock only when its task is still to make or an owner lacks this mark's alert. G:42-46 is a `ponytail:` note that names the ceiling, the 8 s wait and the upgrade path. Checked directly with psql: after a run on 2026-11-01 (1 alert), a second run while another session held the client's lock for 6 s returned 0 in about 0.5 s, without waiting. |
| R-1 | SQL unchanged and right; test unreliable (Q-1) | The re-read is at G:47-49. Mutation R2 was caught once, at :147. Whether the test reaches the race depends on timing (Q-1). |
| R-2 | SQL unchanged and right; test mostly reliable (Q-1) | Mutation R5 was caught once, at :167. |

## The coordinator's questions

- **Can the unlocked pre-filter miss a line that should act?** No. The body under the lock acts only in two cases, and it reads both again with fresh statements:
  - it makes the task when no `v_key:` alert exists (G:51);
  - it alerts each owner who lacks `v_key:v_mark:<owner>` (G:61-62).

  The pre-filter skips exactly when neither case holds, with the same `v_key` and `v_mark`. Rows that change between the pre-filter and a later run are only new alerts (which this job writes) or new owners (who lack the mark, so the line acts in the next hour). Mutations show that each part is load-bearing:
  - P2, ignoring the owners: pgTAP 38-39 and the integration alert counts fail.
  - P4, checking mark 60 only: the same tests fail.

  Its first condition matters only for an agency with no owner. There it adds a useless lock each hour and nothing else. This is noted only.
- **Is the re-check under the lock complete?** Yes. Under the lock, a new statement checks that the line is still open with the same `due_on` (G:48-49). That covers a skip, a mark (whose due date moves or whose line goes), a renewal recorded on the form, a lapse, an archived client and a pack change. After that, the task and alert guards read again. `now()` is fixed for the transaction, so `v_due` and `v_left` cannot drift.
- **Is the newest-body rule kept?** Yes. G differs from F's job body only in the pre-filter, the `v_mark`/`v_key` lines moved above it, and the comment. The function is still plpgsql, invoker, with search_path `''`. `revoke … from public, anon, authenticated, service_role` is restated, and the live ACL is `postgres=X/postgres` only. No other function changed: open, skip, done and registration_first are byte-identical to round 1.

## New finding

### Important

**Q-1. The new race tests depend on timing.** At `tests/integration/deadlines.test.ts:73-77`, `heldOpen` holds the session open for only `pg_sleep(3)`. Everything the test does around it goes through `superuserQuery`: `jobAsleep`'s polling, `runJob` and `asleep`. Each of those calls launches `supabase db query --local`. Here one such call took 2.5 s, and the CLI now also prints a new-version notice.

- **It fails on unchanged code.** :140, `expect(asleep(\`lock-idle-…\`)).toBe(true)`, failed in 8 of 11 runs of the unmodified file: `expected false to be true`. Polling, then `runJob`, then `asleep` take more than 3 s, so the holder has already committed. With psql, the same check (a 6 s hold, the idle run back in about 0.5 s) shows that the SQL is right. The int gate is therefore red or flaky depending on how fast the CLI runs on the machine.
- **The R-1 part can pass without the race.** When `jobAsleep` notices the sleep late, plus about 2 s for `runJob`'s CLI start, the job reaches the database after the holder has committed. Its first read then already sees the skip and returns 0 without waiting, and mutation R2 would pass. The R-2 part has the same exposure, but its second call goes through supabase-js (about 100-300 ms), so it usually lands inside the window.
- **Consequence:** P1 and P3 (pre-filter mutations) were "caught" at :140 in runs where the unmodified file also fails there. Those catches prove nothing.

Fix (tests only):
- Hold much longer, for example `pg_sleep(15)`, or pass the hold time in.
- Before acting, check that the holder is still asleep, so the race is really exercised.
- For R-3, assert that `runJob` came back while the holder is still asleep, with a margin that does not depend on the CLI.
- A faster path for these calls (a direct `pg` connection or psql through `docker exec`) would also do. The repo has no `pg` package now, so the longer sleep is the smaller change.

## Mutations tried (re-review 2)

How: as before, using `create or replace` from a saved `pg_get_functiondef`. I ran pgTAP `state_deadlines.test.sql` through psql and `tests/integration/deadlines.test.ts` alone. Each definition was restored and confirmed byte-identical. The psql probe used a throwaway committed fixture, deleted afterwards. Afterwards pgTAP passed 87/87 and `git status` is unchanged.

| # | Guard | Mutation | pgTAP | Integration |
|---|---|---|---|---|
| P1 | pre-filter (G:35) | `continue when false and …` (round 1's behaviour) | pass | failed at :140, but :140 also fails on the unmodified file (Q-1) |
| P2 | pre-filter: owners lacking the mark | `or false and not exists …` (skip once any alert exists) | **caught** (38, 39) | **caught** (alert counts) |
| P3 | pre-filter: first condition | `(true or exists …)` | pass | failed at :140 only (same caveat). The condition is logically redundant except for an agency with no owner. |
| P4 | pre-filter: this mark | key fixed to `:60:` | **caught** (38, 39) | **caught** |
| R2 | re-read under the lock (G:48) | `continue when false and …` | pass | **caught** at :147 (timing-dependent, Q-1) |
| R5 | done's lock before its read | lock moved after the read | pass | **caught** at :167 |

Baseline integration runs of the unmodified file: 3 passed, 8 failed at :140.

---

# Re-review 3 (fix round 3, Q-1 only)

Reviewed: commit be8f8303 on base cdc8b6cb (lane 1, stack 553xx; tests only, `tests/integration/deadlines.test.ts`). Inputs: task-92-9-fix-3-package.diff and the "Fix round 3" section of task-92-9-report.md. No SQL changed: the live `state_deadline_alerts` and `state_deadline_done` are byte-identical to the definitions saved in re-review 2.

## Verdict

**Approved.** Critical 0, Important 0, Minor 0.

Q-1 is resolved. Each race test now proves that the race ran before it checks the outcome. The file passed 6 of 6 runs, and R2, R5 and P1 each fail at the outcome check, after the race check has passed.

## Q-1 checks

- **Do the tests prove that the race ran?** Yes, and in each case the proof comes before the outcome check, so a race that did not happen fails instead of passing quietly.
  - M-1 skip and mark, and R-2's second mark: the member's call must take more than 1 s (:146, :155, :198). An uncontended call returns in a few hundred ms, so a longer one waited for the holder's lock.
  - R-1: `job.began < heldUntil` (:180). `began` is the job's `now()`. `heldUntil` is the holder's `xact_start` plus its hold, and the holder can commit only after that. So the job's transaction, and with it the cursor it opens right away, began while the skip was still uncommitted. Then `n = 0` with no CA task or alert proves the job waited for the lock and re-read the line.
  - R-3: after `runJob` returns 0, `holder(…)` is still non-null (:171). The holder ends only by committing, so the job came back without waiting for the lock.
- **Are they stable?** The unchanged file passed **6 of 6 runs** (5/5 tests each, 74-77 s per run). In re-review 2 the same environment failed 8 of 11. One CLI call took about 2.5 s, and the 15 s holds (`JOB_WAITS_S`) fit the 2-3 CLI calls made inside them.
- **Do R2, R5 and P1 each fail?** Yes, each in one run:
  - R2 (no re-read under the lock): fails at :181, `expected 2 to be +0`.
  - R5 (done's lock after its read): fails at :199, `expected true to be false`.
  - P1 (no pre-filter): fails at :171, "the job came back while the lock was still held".

  Each definition was restored and confirmed byte-identical. No session was left in `PgSleep`, and no "Deadlines …" fixture client was left over.
- **The 6 s hold for member calls is right.**
  - A member waits for whatever is left of the hold after `asleepNow` sees the sleep. That is at most about 6 s, when it sees it at once, and about 3.5 s typically, after one 2.5 s CLI poll.
  - Authenticated's 8 s `statement_timeout` therefore keeps a margin of about 2 s.
  - The > 1 s proof keeps a margin of about 2.5 s on the low side.

  A longer hold would cross 8 s, and the implementer saw 57014 at 15 s. A much slower CLI (about 5 s per call or more) could push detection late enough to fail the > 1 s check. That failure would be loud, not a silent pass, so it is acceptable. Noted only.

## Mutations tried (re-review 3)

| # | Guard | Mutation | Integration (tests/integration/deadlines.test.ts) |
|---|---|---|---|
| R2 | job re-read under the lock | `continue when false and not exists …` | **caught** at :181 (after the :180 race proof passed) |
| R5 | done's lock before its read | lock moved after the open-line read | **caught** at :199 (after the :198 wait proof passed) |
| P1 | job pre-filter | `continue when false and exists …` | **caught** at :171 |

Unchanged-file runs: 6 passed, 0 failed.
