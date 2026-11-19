# Phase 5 stage 2, worker W3 report (2026-11-19)

Status: DONE_WITH_CONCERNS. Nothing is committed and no production code was changed. One concern blocks a clean e2e result: the journey's first test hangs in the shared `axe` helper in 3 of 4 runs. Details are in the concerns section.

Line numbers are those of the working tree. Paths are short: `st/` = `supabase/tests/`, `int/` = `tests/integration/grants/`, `e2e/` = `tests/e2e/`.

## Items

| Item | What changed | Where |
|---|---|---|
| T1 M5 | A lead taken off the client account (delete of `client_assignments`) loses the staff row through its key, which clears the lead. The owner and admin are told. Plan 31 → 33. | `st/grants_p5_foundation.test.sql:158-169` |
| T4 M5 | The internal approval refuses (GR516) an accepted document whose `valid_until` falls before the funder's deadline (`expires_before_deadline`). It also refuses one that has already expired. With a note, the approval goes through. Plan 84 → 87. | `st/grants_p5_versions.test.sql:249-271` |
| T7 M5 | Three new cases. (1) GR014 on an archived workspace, for both a record and a revoke. (2) P0002 for changes requested on a workspace with no primary contact. (3) T1-a with `in_person` changes requested on an application whose lead no longer reaches the workspace: the task goes to the recorder and no one is told. The waiting reminder now covers a version older than 3 days: while its client approval is in force it is left out, and after a revocation it is reminded again. The purge cascade from a workspace is covered: decisions and approval requests go with it, under `app.grant_disposing`. Plan 131 → 141. The "revoke notice reaches the lead when someone else revokes" bullet was already covered (`rv_a`, admin revokes, lead told). | `st/grants_p5_approvals.test.sql:349-383, 519-527, 550-565, 620-625` |
| T8 M6 + re-review NOT_TIED | Two new integration tests. (1) The refusals before anything is sent: NOT_AT_REVIEW, GR513, NO_PAGES, GR504 (replaced), GR518 (registered only) and WITHDRAWN, with no email sent. (2) NOT_TIED: a temporary trigger refuses the tie after the email goes out. The action says to send again, the email went out, and the request stays `sent` and untied. The trigger is dropped in `finally`. pgTAP "e-signature with changes_requested → 22023" already exists (`grants_p5_approvals`, "an e-signature records an approval only"). | `int/esign-approval.test.ts:247-311` (plus `fileId`, :50, :134) |
| T9 M7 | New cases: GR505 for a revoked approval; staff of another workspace calling `grant_funder_event_record` (42501); GR014; P0002 for a follow-up with no primary contact. A rejection that an admin records on the test-data application tells the lead and the owner, not the recorder, and its notice starts with "Test data: ". Funder event count 3 → 4. Plan 86 → 93, including re-review M3 below. | `st/grants_p5_submissions.test.sql:195-201, 325-341, 405-415` |
| T10 M3 | New cases: GR014; GR509 for a first decision on an application no longer at submitted; the guard's other leg (the `app.grant_ops_move` flag set with no outcome row → GR510); an award corrected to a decline with no closeout (awarded → declined, event "Decision corrected...", the decline is the outcome). Outcome count 6 → 7. Plan 84 → 89. | `st/grants_p5_outcomes.test.sql:182-199, 202-205, 324-335` |
| T12 M8 | New pgTAP cases: staff of the agency not assigned to the client, and a signed-in person of no agency, get no card, no work and no date from the three readers. The privilege test now also asserts `proconfig = {search_path=""}`. The lead rows leave out declined and withdrawn applications; an award stays until a closeout and then leaves too. Plan 31 → 37. e2e: "Show withdrawn" adds the Withdrawn column (with its tooltip) and Clear filters hides it again. Not done: the `funderDeadlineWords` "No fixed deadline" unit case, because `tests/unit` is not in my files. | `st/grants_p5_views.test.sql:27-37, 193-198, 214-222, 292-306`; `e2e/grants-ops-board.spec.ts:132-141` |
| T14 | The contract test now records an **award** ($75,000, with an uploaded notice), checks that the row and the stage are awarded, and only then checks that the analytics shows `awards.cents: 0` and `excluded_test_rows: 1`. That makes the test-data exclusion of an awarded amount a real check. | `int/ops-contract.test.ts:3, 129-143` |
| Re-review M3 | Catalog check: `grant_milestones_closed_by_submission_fkey` references `grant_submissions` with `confdeltype = 'n'` and `confdelsetcols = {closed_by_submission_id}`. | `st/grants_p5_submissions.test.sql:460-465` |
| T13 M3 | The redundant `percentile_cont` assertion is removed. Plan 24 → 23. | `st/grants_p5_analytics.test.sql` (former :271-273) |
| T11 M8 | The fix round already removed the backdating and made the spec wait for the next minute (the re-review says ADDRESSED). This stage adds a database assertion that `created_at <= internal_approved_at <= client_decided_at` once the decision is recorded, so the order is checked, not only staged. | `e2e/grants-ops-journey.spec.ts:224-227` |
| T11 M9 | The seed writes the C-2 stand-in's version 1 as `internal_approved`, with `internal_approved_by` = the demo owner and `internal_approved_at` = now() (C-2 v1.1: a release is an owner's or admin's step and counts as the internal approval). The rows stay test data. In the journey's C-2 test, version 1 shows "Approved inside the agency by", "Approve for the client" is not offered, and "Record a written approval" is present and closed. In the board spec's My grant work, "Approvals waiting on me" is absent. | `scripts/seed-grants-ops.ts:11-15, 151-156`; `e2e/grants-ops-journey.spec.ts:326, 333-340`; `e2e/grants-ops-board.spec.ts:175, 184-185` |
| T11 M13 | `fixtureFiles` filters on `clients.agencies.is_demo = true` (embed `agencies!clients_agency_id_fkey!inner`; the FK name is needed because clients has two keys to agencies). `removeOpsFixture` is unchanged and works: `npm run demo:reset` passed with the fixture present. | `scripts/seed-grants-ops.ts:86-89` |
| D-1 | The journey's submission is now "On time" (with its tooltip). The page says "The funder states no time for the deadline, so it was taken as the end of its day: 11:59:59 PM, New York (Eastern) time." The database has `deadline_day_end = true` and `on_time = true`. The header comment is updated. No assertion broken by W2's `Disclose` was found: the e2e checks only level-1 headings, and the summaries are found with `locator("summary")` or `getByText`. | `e2e/grants-ops-journey.spec.ts:14-17, 248-253` |

Also: `st/grants_p5_stage2.test.sql` (W1's new file) gets the house transaction guard, so the unit test `tests/unit/scripts/pgtap-guard.test.ts` passes. W2 had reported that failure. The file still reads only the catalog.

## Commands

| Command | Exit | Result |
|---|---|---|
| `npx supabase db reset` (first) | 0 | |
| per-file `npx supabase test db st/<file>` while writing | 0 | foundation 33, versions 87, approvals 141, submissions 93, outcomes 89, views 37, analytics 23, stage2 5: all PASS |
| `npx supabase db reset` (before the full run) | 1, then 0 | first try: `DbSetupError: error running container: exit 1` while initialising the schema (load). The retry was clean. |
| `npm run test:db` (full) | 0 | PASS, 273 files, 14,754 tests (`funding_f1_hq` #47 did not fail) |
| `npx supabase test db st/grants_p5_stage2.test.sql` (after the guard) | 0 | PASS, 5 |
| `npm run test:int -- int/esign-approval.test.ts --maxWorkers=1` | 0 | 5 passed (2 failed in a first run on my own test bugs: a void RPC through `ok()`, and two statements in one `superuserExec`; both fixed) |
| `npm run test:int -- int/ops-contract.test.ts --maxWorkers=1` | 0 | 4 passed |
| both integration files again at the end, alone | 0 | 2 files, 9 tests passed |
| `npm run demo:seed`, `npm run seed:grants` | 0, 0 | |
| `npm run seed:grants-ops` | 1, then 0 | first run: the embed needed the FK hint (more than one clients→agencies relationship); fixed |
| `npm run demo:reset` with the fixture present | 0 | |
| `npm run seed:grants-ops` again | 0 | |
| targeted e2e, 4 specs, `--workers=1` | 1 | first start: the `next dev` webServer exited (the known notice). Second: 16 passed, 1 failed (journey test 1: timeout in `axe` at journey :117), 6 did not run. |
| journey alone (3 more runs; every other start loses the webServer the same way) | 1 | run A: tests 1-4 passed (including D-1 and the T11 M8 order check), test 5 timed out in `axe` at :310. Runs B and C: test 1 timed out in `axe` at :117. |
| journey `--grep "C-2\|house 404"` | 0 | 2 passed (the T11 M9 C-2 test) |
| `npm run typecheck` | 0 | |
| `npm run lint` | 0 | |
| `npm test` | 1 | before the guard fix: 3 failed = the 2 demo-safety baseline + pgtap-guard on stage2 |
| `npm test` (final) | 1 | 523 files: 522 passed, 1 failed; 11,457 tests: 11,455 passed, 2 failed, only the known demo-safety baseline |

So every e2e assertion this stage changed has passed at least once: board, analytics and demo-funding all passed; journey tests 1-4 in run A; C-2 and the 404 test by grep. No single journey run passed end to end.

## Files changed (W3)

- `supabase/tests/grants_p5_foundation.test.sql`, `grants_p5_versions.test.sql`, `grants_p5_approvals.test.sql`, `grants_p5_submissions.test.sql`, `grants_p5_outcomes.test.sql`, `grants_p5_views.test.sql`, `grants_p5_analytics.test.sql`, `grants_p5_stage2.test.sql` (guard only; W1's file)
- `tests/integration/grants/esign-approval.test.ts`, `tests/integration/grants/ops-contract.test.ts`
- `tests/e2e/grants-ops-journey.spec.ts`, `tests/e2e/grants-ops-board.spec.ts`
- `scripts/seed-grants-ops.ts`

A temporary probe spec (`tests/e2e/grants-ops-probe.spec.ts`) was used to diagnose the hang and then deleted. `test-results/` was removed.

## Bugs found by the new tests

None. Every new pgTAP and integration case passed on the first run against the current code, apart from my own test mistakes noted above.

## Concerns

1. **The journey's first test hangs in the shared `axe` helper in 3 of 4 runs; fails alone, so real by the house rule.** `tests/e2e/helpers.ts:31` waits for every running, finite animation's `finished`. In the journey it never returns (page.evaluate runs to the 240 s test timeout) at the `axe` right after "Choose lead" (:117). It hung once at the `axe` right after "Add the reporting date" (:310). Stage 1's gate passed this spec 7/7, and none of my changes touch those steps; the pages changed since then are W2's (the `Disclose` `<details>`, `Term` moved to `src/components/grants/term.tsx`, team-dates imports). A probe that ran the same steps (with its own admin, without the other staff member) saw no running animation after the save, and twice passed `axe` within seconds. So the cause is not found. Candidates: a Term tooltip, or a `<details>` toggled by Disclose's effect while a transition runs, leaving an animation whose `finished` never settles, or a series of new ones. Suggested next step for the controller or W2: log `document.getAnimations()` inside the journey at :117, or give the helper's wait a time cap. Both files are outside my list.
2. The T7 M5 bullet "P0002 and its **action mapping**" and the T12 M8 bullet "`funderDeadlineWords` No fixed deadline" are unit tests under `tests/unit`, which is not in my files. The SQL side of P0002 is covered.
3. T7 M5's "approval in force" exclusion can only be reached at `client_review` by moving the stage past the guard (an approval in force normally means `ready_to_submit`). The test does that with `session_replication_role = replica` and says so in a comment.
4. The NOT_TIED test creates and drops a trigger on `public.grant_approval_requests` on the local stack during the test. It is safe only because the run is alone (`--maxWorkers=1`). A run beside another test that links a request would see the refusal.
5. The demo owner shows as the C-2 stand-in's approver ("Approved inside the agency by <owner>"). That is a fixture's stand-in for Phase 4's release, written as test data. Under C-8 it never counts as a real approval.
