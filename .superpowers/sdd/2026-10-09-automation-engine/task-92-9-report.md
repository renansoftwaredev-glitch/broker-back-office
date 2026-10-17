# Task 92-9 report: funding deadline carries (C24, C25, C26, C29, C30, C31, C32) and Agency HQ set-up facts in SQL (C126)

**Status: DONE_WITH_CONCERNS** (the concerns are scope notes and one cherry-pick risk, not failures).

Branch `feat/automation-engine` (lane 1), from 9e050c01. Not pushed.

## Commits

| Hash | Subject |
|---|---|
| f8664605 | fix(funding): Task 92-9: deadline carries C24-C32 and Agency HQ's set-up facts in SQL (C126) |

One migration, made with `npx supabase migration new`: `supabase/migrations/20261016173943_deadline_audit_and_hq_setup.sql` (called M below).

## Items

Each re-created function starts from feat's newest body: `state_deadlines_open`, `state_deadlines_due`, `state_deadline_skip` and `state_deadlines_skipped` from 20261014115057; `state_deadline_alerts` from 20261014113056; `agency_hq_summary` from 20261013222233_payments.sql. Security mode, search_path and grants are kept and restated.

| Item | What changed | Where |
|---|---|---|
| C24 | `private.state_deadlines_open(p_client_ids bigint[], p_today)` replaces `(bigint, date)`. It filters `c.id = any(p_client_ids)` on the clients scan, before it builds the cross join. Null means every funding client, which is the hourly job's view. `state_deadlines_due` passes `array(accessible_client_ids() ∩ p_client_id)`, and the ponytail note is gone. `state_deadline_alerts` passes `array[p_client_id]` or null, and no other line changes. | M:40-84 (filter :75), due M:86-96, alerts M:98-140 (call :112) |
| C26 | For a yearly duty, `prev` is the last date before today and `next` is the first on or after it. The line keeps `prev` while it is missed, and moves to `next` only once it is marked done (renews_on > prev). A lapsed registration drops a renewal, and "Does not apply" drops any line. "Missed" requires that the line existed that day: the client was created on or before `prev` and, for a renewal, so was the registration. A new client or a newly recorded registration therefore never starts out past due. TS: `deadlineLine` already used `pastDue: due_on < today`; its comment now says a missed yearly date stays past due. | M:53-73; src/lib/funding/deadlines.ts:61-63, :75 |
| C29 | When a skip inserts a row, `update public.tasks set done_at = now()` runs on the open `deadline:<state>:<kind>:*` tasks in the same transaction. This follows the codebase's own pattern for closing system tasks. Undo touches no task. | M:166-170 |
| C30 | `state_deadlines_skipped` adds `c.pack_key = 'funding'`, the same filter `_open` uses. | M:196 |
| C31 | The server refuses with 22023, "a renewal of a registration the client holds always applies", when `p_skip` is true and the deadline is `if_registered`. Undo stays allowed. The action refuses first with a plain message, and the UI hides "Does not apply" on renewal lines (`renewal` comes from `isRenewal`). | M:160-163; src/lib/actions/rules.ts:139; src/lib/funding/deadlines.ts:59, :76; src/components/funding/deadlines.tsx:20, :69-79 |
| C25 | New columns `registrations.done_by`/`done_at` (with an FK index). Only the new definer `public.state_deadline_done` writes them, from the session. `updated_by` still means "who last wrote the row". Members now write registrations through column grants that cover every column the form writes but not done_by, done_at, updated_by, created_at or updated_at. `markDeadlineDone` becomes a single RPC call, so the earlier read-then-upsert race is gone. Audit uses the existing `private.audit` pattern: `deadline.marked_done` (after = due_on, renews_on), `deadline.skipped` and `deadline.unskipped`, one row per real change. A repeat that changes nothing writes no row. Labels were added for the Audit log page. | M:28-36, done M:204-235 (audit :229), skip audit M:175-178; src/lib/actions/rules.ts:110-126; src/lib/audit/labels.ts:51-54 |
| C25/C32 (UI) | The registrations page shows a "Deadline marked done" fact, for example "Oct 16, 2026, by owner@…", in the client's time zone. Funding HQ's "Not applying" list shows "By owner@… on Oct 16, 2026." Funding HQ now loads `getClientTeam` for every viewer, where before only admins loaded it, so everyone can see who skipped. The 98-3 layout and components are otherwise unchanged. | src/app/(app)/clients/[clientId]/settings/registrations/page.tsx:22-38; src/components/funding/rules-forms.tsx:66, :169; src/lib/funding/deadlines.ts:83-98; src/app/(app)/clients/[clientId]/funding/(hq)/page.tsx:67, :103-106; src/components/funding/deadlines.tsx:91-95 |
| C126 | `agency_hq_summary` (still security invoker, all reads under the caller's RLS) appends `has_contact`, `workflow_on` (enabled and not deleted), the first location's `location_phone`/`location_address` (lowest id, as Home reads it), `email_provider`, `sms_provider` and `connections` (a jsonb array of provider, status and scopes). It is dropped and re-created because the return type changed, and its grants are restated. `loadSetup` with its 5 reads is gone. `setUpClients` takes the summary rows, and the city label reads `location_address`. `clients_with_contacts` is dropped because nothing calls it now. `loadHq().setUp` is no longer nullable, since it can only fail with the page. | M:237-421 (new columns :267-273, values :398-404, joins :414-416); src/lib/hq/setup.ts:10-42; src/lib/hq/load.ts:43-59; src/app/(app)/hq/page.tsx:64-65 |

Tests added or changed:
- **pgTAP state_deadlines** (49 → 76): C24 (staff see no line of an unassigned client); C26 (on the day, the day after, at the new year; a renewal recorded after the date; one held before it and not renewed; lapsed); C31; C30; audit rows for skip and undo; C29 (a skip closes the task and undo does not reopen it); `state_deadline_done` (staff get CR007, aal1 gets 42501, another agency's client and an unknown id get the same 42501 "client not found", repeat returns false, record, audit row and dates, column grants refuse done_by and done_at, done_by survives another owner's edit while updated_by changes). The fixture clients are now created on a fixed 2026-10-13, so the C26 cases do not depend on the day the file runs.
- **pgTAP agency_hq_summary** (52 → 60): the new facts for owner, staff and another agency.
- **pgTAP app_shell** (20 → 18): the has_contact checks now read `agency_hq_summary`, and the two `clients_with_contacts` catalog checks are gone.
- **pgTAP schema**: the grant matrix gains a registrations case.
- **Unit**: setup.test (new shape), deadlines.test (`isRenewal`, a past-due yearly renewal, `skippedLine` with who and when; the `renewsAfter` test was removed together with the function), rules.test (`markDeadlineDone` is one RPC; a renewal skip is refused before any call), labels.test.
- **e2e deadlines.spec**: done_by and done_at, three audit rows, the skipper shown in Not applying, a VA renewal with "Mark as done" and no "Does not apply", and the registrations page showing who marked Texas done (with axe).

## C24: EXPLAIN before and after

Setup: the local stack after demo:seed (one funding client, "Trifecta Funding (Demo)"), plus 500 funding clients of another agency inserted inside a transaction that was rolled back. The query ran as the demo owner (aal2): `select count(*) from public.state_deadlines_due(null, '2026-10-16')`. Nested plans were captured with auto_explain (log_nested_statements, analyze), as supabase_admin.

**Before (9e050c01).** The inner `state_deadlines_open` computes every funding client on the platform, and the definer filters afterwards:

```
-- state_deadlines_open($1 = NULL, $2 = '2026-10-16')                      duration 2.27 ms
Sort  (actual rows=1002)
  ->  Hash Anti Join  (actual rows=1002)
        ->  Hash Anti Join  (actual rows=1002)
              ->  Nested Loop  (actual rows=1002)
                    ->  Seq Scan on clients c  (actual rows=501 loops=1)
                          Filter: ((deleted_at IS NULL) AND (($1 IS NULL) OR (id = $1)) AND (pack_key = 'funding'::text))
                    ->  Seq Scan on state_deadlines d  (actual rows=5 loops=501)
-- state_deadlines_due                                                      duration 5.14 ms
Sort  (actual rows=2)
  ->  Function Scan on state_deadlines_open d  (actual rows=2 loops=1)
        Filter: (client_id = ANY ((InitPlan 1).col1))
        Rows Removed by Filter: 1000
```

**After (f8664605).** The caller's ids go in, the clients scan keeps 1 row, and nothing is filtered afterwards:

```
-- state_deadlines_open($1 = '{1438,…,1443}' (the owner's 6 clients), $2 = '2026-10-16')   duration 0.34 ms
Sort  (actual rows=2)
  ->  Hash Right Anti Join  (actual rows=2)
        ->  Hash Anti Join  (actual rows=2)
              ->  Nested Loop  (actual rows=2)
                    ->  Seq Scan on clients c  (actual rows=1 loops=1)
                          Filter: ((deleted_at IS NULL) AND (pack_key = 'funding'::text) AND (($1 IS NULL) OR (id = ANY ($1))))
                          Rows Removed by Filter: 505
                    ->  Seq Scan on state_deadlines d  (actual rows=5 loops=1)
-- state_deadlines_due                                                      duration 4.03 ms
Sort  (actual rows=2)
  InitPlan 1 -> Function Scan on accessible_client_ids a (actual rows=6)  Filter: (($1 IS NULL) OR (a = $1))
  ->  Function Scan on state_deadlines_open d  (actual rows=2 loops=1)      -- no filter, no rows removed
```

The full outputs are in the session scratchpad: explain-before.txt and explain-after.txt.

**Same rows.** In the same 500-extra-client setup, a rolled-back check compared the old body, `pg_temp.old_open` (verbatim from 20261014115057, filtered by `accessible_client_ids`), with the new `state_deadlines_due`. It ran as the demo owner and the demo staff member, weekly from 2026-10-16 to 2027-03-15. That window ends before the first date C26 changes on purpose. Result: owner 22 days, 44 rows old and 44 rows new, 0 differing. Staff: 22 days, 0 and 0 (the funding client is not assigned to them). The pgTAP file pins the rows for the other dates, including the intended C26 differences.

## C126: Agency HQ calls before and after (`DEBUG_QUERIES=1`)

Method: `next dev` started by Playwright with `DEBUG_QUERIES=1` and `DEBUG=pw:webserver`. A throwaway spec (never committed, deleted after use) created an owner with TOTP in an agency of its own, with 3 clients (1 funding and 2 HVAC, built through `create_client_with_pack`), and then 8 clients. For each count it made one warm-up render of `/hq` and one counted render.

| Render | Before (9e050c01) | After (f8664605) |
|---|---|---|
| 3 clients | **14 calls**: app_shell, state_deadlines_due, agency_hq_summary, funding_files (+0–2 ms); health_problems, app_errors, agency_offer, agency_members (HEAD), agencies (+30 ms); **locations, messaging_settings, connections, workflows, rpc/clients_with_contacts (+73 ms, a third wave that waited for the summary)** | **9 calls**: app_shell, state_deadlines_due, agency_hq_summary, funding_files; health_problems, app_errors, agency_offer, agency_members (HEAD), agencies |
| 8 clients | 14 calls (the same 5 set-up reads in a third wave, +46 ms) | 9 calls (two waves) |

"x of y set up" now reads nothing beyond the one `agency_hq_summary` call, whatever the number of clients. It has no separate row cap: it gets one row per client from the summary, so the only limit left is the existing 1,000-client ponytail note on HQ itself. Before, the connections read (several rows per client) and the workflows read (one row per switched-on workflow) could hit 1,000 rows long before 1,000 clients.

## Gate (each run once, in order)

| Step | Result |
|---|---|
| `supabase db reset` (local), `seed:packs`, `demo:seed` | ok (13 packs seeded; demo seeded) |
| `test:db` | **129 files, 6226 tests, PASS** |
| unit (`vitest run`) | **234 files, 5387 tests: 5386 passed, 1 failed.** The failure is the known load flake `tests/unit/proposals/what-if.test.ts` ("the browser's math reproduces every sent figure of every pack", 30 s timeout; the known flake carried in 92-12). The first full run overlapped test:db. A second full run alone hit the same timeout. **Rerun alone: 19/19 passed** (that test took 7.6 s). |
| int (`NODE_OPTIONS=--max-old-space-size=4096`) | **71 files, 709 tests, all passed** |
| typecheck | clean (`.next/dev/types` deleted first) |
| lint | 0 errors; 2 warnings, both pre-existing, in `.superpowers/.../mock-src/*.mjs` |
| e2e: funding-hq, deadlines, rules (registrations), hq, lenders | **31 passed** (3.6 min). The dev-server log showed "destination stream errored while writing data" and "aborted" lines during hq.spec. These come from aborted navigations, and every test passed. |
| `demo:reset` | done (Trifecta Demo re-seeded) |

Extra checks during the work:
- Every new user-facing string passes `claimProblems`: the refusal message, "Deadline marked done", the who-and-when lines and the three audit labels. Checked with a throwaway unit test that was deleted.
- No funding text names AI or tools. No money gate was touched, and credit repair was not touched. No engine SQL, `step.ts`, `run.ts` or payments files were edited. No pack definition changed, so no pack version bump was needed.

## Concerns and notes for the reviewer

1. **C126 scope went past the two named facts.** The brief names "has a contact" and "switched-on workflows", but it also asks that "x of y set up" make one call and never be cut off at 1,000 rows. With only those two facts, HQ would still have made three more `.in(client_id)` reads (locations, sending settings, connections), and connections can pass 1,000 rows first. So the summary also carries the first location, the sending providers and the connections. `sendingReady` and `clientChecklist` in TS still judge the client, so Home and HQ cannot drift apart. If you want the narrow version, drop the five extra columns and put back the three reads.
2. **Cherry-pick risk with lane 2.** feat's newest `agency_hq_summary` body lives in `20261013222233_payments.sql`, which lane 2 owns. If lane 2 re-creates `agency_hq_summary` in its own migration, whichever migration lands later must carry both column sets: its own columns, plus the C126 columns `has_contact` … `connections`.
3. **Registrations are now column-granted for members.** Members can write `client_id, state, kind, number, status, renews_on, bond_cents, bond_expires_on, vault_document_id`. They can no longer send `created_at`, `updated_at`, `updated_by`, `done_by` or `done_at`; triggers set the first three anyway. Any new registrations column will need a grant. schema.test.sql pins this.
4. **The C26 "missed" rule is conservative.** A date counts as missed only if the line existed that day: the client existed, and for a renewal the registration was created on or before that date. A registration recorded today with a past `renews_on` shows next year's date, as before, and does not show past due.
5. **"Mark as done" does not close the deadline's open task.** C29 only covers skip, and that is what was built. Closing the task on mark-done too would be a one-line follow-up in `state_deadline_done`, if wanted.
6. **Funding HQ now reads the team for every viewer**, so staff can see who skipped (C32). Before, only admins read it. For a staff viewer this adds the team read and the emails lookup on that page.

## Pre-review fix (coordinator, concern 5)

- Commit `9a79f7f9` fix(funding): Task 92-9 pre-review: Mark as done closes the deadline's open task, as a skip does.
- New migration `20261016182500_deadline_done_closes_task.sql` (made with `npx supabase migration new`; the first one is already committed). It re-creates `public.state_deadline_done` from its newest body (20261016173943). The only change: after the registration upsert, `update public.tasks set done_at = now()` closes the open `deadline:<state>:<kind>:*` tasks in the same transaction, the same way `state_deadline_skip` does (C29). The security mode, search_path and grants are unchanged and restated.
- pgTAP `state_deadlines.test.sql` (76 → 78): the 60-day alert on 2027-01-14 makes B's California task (2 alerts). Marking the report done then closes `deadline:CA:annual_report:2027-03-15` in the same transaction.
- Concerns 1, 3, 4 and 6 were accepted as built. Concern 2 is cleared: lane 2's 92-5 migration re-creates no function this task touches.
- Tests: test:db **129 files, 6228 tests, PASS**; e2e `deadlines.spec.ts` **2 passed**.

## Fix round 1 (review task-92-9-review.md: I-1, M-1 to M-4)

**Commit:** `005c9b6a` fix(funding): Task 92-9 fix round 1: deadline lock against the hourly job, next-cycle alerts, first-recorded registrations, renewal skips removed.

New migration `20261016185038_deadline_fix_round_1.sql` (called F below), made with `npx supabase migration new`. Newest bodies re-created:
- `state_deadlines_open`, `state_deadline_alerts` and `state_deadline_skip` from 20261016173943;
- `state_deadline_done` from 20261016182500.

Security mode, search_path and grants are kept and restated.

| Finding | Fix | Where |
|---|---|---|
| I-1 | pgTAP pins the reach of both task updates. On a skip: another client's open Texas task (A's), B's tasks of another state (VA) and another kind (TX commercial_broker), a task already closed (its done_at unchanged), and a task that is no deadline's (no engine key). All stay as they were. On a mark: another client's California task, a California task already closed and a later cycle's (2099) task stay as they were, along with B's other tasks. | supabase/tests/state_deadlines.test.sql:224-242, :266-283 |
| M-1 | One advisory lock per client, `pg_advisory_xact_lock(hashtextextended('state_deadlines:' \|\| client_id, 0))`, the codebase's own pattern. `state_deadline_skip` and `state_deadline_done` take it before they read or write (done reads the open line after the lock). The job takes it per line before it makes the task and alerts, then reads the line again with a new statement, and makes nothing if the line was skipped or marked meanwhile. Whichever side comes second waits, and then sees what the first committed (READ COMMITTED: each plpgsql statement takes a new snapshot). This also means two "Mark as done" at once write one registration update and one audit row: the second returns false. | F:135-137 (job), F:182 (skip), F:225 (done) |
| M-2(a) | While a yearly date stays missed, the job alerts and makes the task for the next date (missed + 1 year). "Mark as done" closes the deadline's tasks only up to the date it marked (`right(engine_key, 10) <= due`), so the next cycle's task stays open. A skip still closes them all. | F:129-131, F:238-240 |
| M-2(b) | New table `private.registration_firsts (client_id, state, kind, first_at)`. An after-insert/update-of-client_id-state-kind trigger on registrations (definer) keeps the earliest `created_at`. The table is backfilled from today's registrations, and rows go only with the client. A renewal's "the line was there that day" reads it, so deleting a held registration and recording it again after a missed date keeps the date past due. Known edge: a client that held a registration years ago, let it go, and records a new one just after a fee date sees that date as past due. Holding it before counts as being on that renewal cycle. | F:21-48, F:89-91 |
| M-3 | **Chose the data step** over ignoring the skips in `_open`. Every skip on an `if_registered` deadline is deleted, and each gets one `deadline.unskipped` audit row with no actor (the system) and `before = {skipped_by, skipped_at}`. Why this is safer for the audit trail: the original who and when move into the append-only audit log, where no API role can change or remove them. The removal itself is recorded. And the skip table, Funding HQ's Not applying list (with its Undo) and the open lines agree. Ignoring the skips in `_open` would have kept a row that the list still shows as "Not applying" while the line is listed, and a later Undo would have deleted it. | F:50-59 |
| M-4 | (a) agency_hq_summary fixture: B gets `b-trash`, which is on but in the trash. B's `workflow_on` stays false. (b) "Mark as done" on a line whose registration already exists, by another owner: the record is active again, with the new done_by and done_at. | supabase/tests/agency_hq_summary.test.sql:158-167, :178, :305; supabase/tests/state_deadlines.test.sql:303-309 |

**How M-1 was proved.**
- New integration test in `tests/integration/deadlines.test.ts:93` (helpers from :72). A superuser job runs as one long statement: `state_deadline_alerts` for one client and day, then `pg_sleep(3)` inside the same transaction, in the background. The test waits through `pg_stat_activity` until the job is asleep with its task made but not committed. The owner then calls `state_deadline_skip` (Texas), and later `state_deadline_done` (California, a second run of the job). After both commit, no deadline task of that state is open.
- **Before the fix migration** (the test run against the 182500 functions), it failed: one open task, reproducing the review. **After F**, it passes.
- The pgTAP file cannot show concurrency: it is one session.

**How M-3 was proved.** On the local stack, before F was applied:
- A committed VA registration and a VA skip were recorded for the demo funding client (Trifecta Funding (Demo)). `state_deadlines_open` for that client returned no VA line.
- After `migration up`: 0 skip rows remained, the line `VA 2027-09-15` was back, and one `deadline.unskipped` audit row existed for `VA:sales_based_broker`, with no actor and `before` holding skipped_by and skipped_at.
- The fixture rows were then removed: the registration, the audit row and the firsts row.

**Mutations, each run against the pgTAP file and then restored from `pg_get_functiondef`.** All were caught:
- the skip without the client predicate (test 65);
- the skip's prefix widened to `deadline:` (tests 66 and 78);
- done without the client predicate (test 77);
- done's prefix widened (test 78);
- done keeping the old done_by on conflict (test 87);
- done closing later cycles (test 78);
- the job with no next-cycle date (tests 29 and 30);
- `registration_first` letting the latest date win (test 33);
- `workflow_on` counting a trashed workflow (agency_hq_summary tests 31 and 40).

**Gate, each run once:**

| Step | Result |
|---|---|
| test:db | **129 files, 6237 tests, PASS** (state_deadlines 78 → 87; agency_hq_summary still 60, with the fixture changed) |
| unit (tests/unit/funding, tests/unit/hq) | **20 files, 667 tests, all passed** |
| int (`NODE_OPTIONS=--max-old-space-size=4096`) | **71 files, 710 tests, all passed** (+1: the M-1 race test) |
| typecheck | clean |
| lint | 0 errors (the same 2 warnings in `.superpowers` mock files) |
| e2e funding-hq, deadlines, hq | **16 passed** |

No TS change: the function signatures are the same, and the new table is private, so `database.types.ts` is unchanged.

## Fix round 2 (re-review 1: R-1, R-2, R-3)

**Commit:** `cdc8b6cb` fix(funding): Task 92-9 fix round 2: the deadline job locks only lines acting this hour; race tests for the re-read and the double mark.

New migration `20261016192803_deadline_job_locks_acting_lines.sql` (called G below), made with `npx supabase migration new`. It re-creates only `private.state_deadline_alerts`, from its newest body (20261016185038). The grants are restated.

| Finding | Fix | Where |
|---|---|---|
| R-3 (EN255) | The job now checks, without locks, whether a line acts this hour: its task is still to make (no alert yet for this date), or an owner lacks this mark's alert. Only those lines are locked, and then re-read under the lock. A line already alerted for this mark takes no lock. An owner's skip or mark therefore waits for the job only in the hour that line acts. A `ponytail:` note names what is left: the locks of the lines acting this hour are held until the job commits. On a mark day (Texas, 60/30/7 days before Dec 31) that is every funding client's lock. The ceiling is the shared lock table, about max_locks_per_transaction × max_connections (11,000 worked locally, 14,000 did not), plus authenticated's 8 s timeout. The upgrade is one client per transaction, a procedure that commits after each client. | G:33-40 (unlocked check), G:42-46 (ponytail), G:47-49 (lock and re-read) |
| R-1 | Integration test. A superuser session takes the client's deadline lock, records "California does not apply", and sleeps 3 s inside its transaction. The job for 2027-01-14 starts after the lock was taken, so its list still shows the line. It returns 0, and no CA task or notification exists afterwards. The same test also covers R-3: after one run on 2026-11-01 (2 alerts), a second run in the same hour returns 0 while another session still holds the lock. | tests/integration/deadlines.test.ts:129-151 |
| R-2 | Integration test. The first owner's `state_deadline_done` runs inside a transaction held open for 3 s (a superuser session with the first owner's claims). The second owner's call returns false, and the client has exactly one `deadline.marked_done` row, whose actor is the first owner. | tests/integration/deadlines.test.ts:153-170 |

**Proof.** Each mutation was swapped in with `create or replace` from `pg_get_functiondef`, `tests/integration/deadlines.test.ts` was run alone, and the definition was then restored. The restored definition's md5 matched the saved one.
- **R2 (the job without its re-read, `continue when false and not exists …`):** caught by the R-1 test.
- **R5 (done's lock moved after the open-line read):** caught by the R-2 test (1 failure; the round 1 race test still passes, as the reviewer saw).
- **R-3:** the new test run against round 1's job (before G was applied) failed. That job waited for the held lock even with nothing to send. After `migration up` it passed (5/5).

**Gate, each run once:**

| Step | Result |
|---|---|
| test:db | **129 files, 6237 tests, PASS** |
| int (`NODE_OPTIONS=--max-old-space-size=4096`) | **71 files, 712 tests, all passed** (+2: R-1/R-3 and R-2) |
| unit (tests/unit/funding, tests/unit/hq) | **20 files, 667 tests, all passed** |
| typecheck | clean |
| lint | 0 errors (the same 2 warnings in `.superpowers` mock files) |
| e2e funding-hq, deadlines, hq | **16 passed** |

No TS or type change.

## Fix round 3 (re-review 2: Q-1, tests only)

**Commit:** `be8f8303` test(funding): Task 92-9 fix round 3: the deadline race tests hold long enough and prove the race ran (Q-1). This commit has no SQL change. Only `tests/integration/deadlines.test.ts` changed, and no dependency was added.

**What changed (tests/integration/deadlines.test.ts:72-201):**
- **Hold length.** The held-open session now takes its hold time as an argument. It sleeps 6 s where a member's call waits for it (`MEMBER_WAITS_S`). Authenticated's 8 s statement timeout cuts off a longer wait: a first try with 15 s everywhere failed with 57014 on the skip and the second mark. Where only the superuser's job waits, or nobody does, it sleeps 15 s (`JOB_WAITS_S`), so two CLI calls (about 2.5 s each) fit inside the hold.
- **Holder asleep before acting.** `asleepNow` polls `pg_stat_activity` until the holder is asleep, with its work done and not committed. It returns the holder's earliest end: its `xact_start` plus the hold, on the database's clock. The other side acts right after.
- **Proof that the race ran:**
  - Member calls (M-1 skip and mark, R-2 second mark): each is timed and must take more than 1 s. An uncontended call returns in a few hundred ms, so a longer one waited for the holder's lock.
  - R-1: `runJob` also returns `now()`, the start of the job's transaction. It must be earlier than the holder's earliest end, so the job's list was read while the skip was uncommitted.
  - R-3: after `runJob` returns 0, the holder must still be asleep. The holder only ends by committing, so it was asleep when the job came back, and the job did not wait for the lock.

**10 runs of the file on unchanged code (cdc8b6cb SQL, this test file):** 10 of 10 passed, 5/5 tests each, taking 73.8 to 85.4 s per run.

**Mutations, one at a time.** Each was swapped in with `create or replace` from `pg_get_functiondef`, the file was run once, and the definition was restored. The restored `state_deadline_done` matched the saved definition's md5, and the job body carries no `continue when false`. All three fail:

| # | Mutation | Result |
|---|---|---|
| R2 | the job without its re-read (`continue when false and not exists …`) | **fails** at :181, `expected 2 to be +0`. The race check at :180 had passed, so the race ran. |
| R5 | done's lock moved after its open-line read | **fails** at :199, `expected true to be false`. The 1 s wait check at :198 had passed. |
| P1 | the job without its pre-filter (`continue when false and exists …`) | **fails** at :171, "the job came back while the lock was still held: expected null not to be null". |

**Cleanup.** One loop of runs was stopped when the first 15 s try hit the timeout. No fixture agencies or `member-…` users were left over, and no session was left sleeping.
