# Phase 5 stage 2, worker W1 report (2026-11-19)

Status: DONE_WITH_CONCERNS (concerns at the end; none blocks the merge of this diff). Nothing committed.

All database changes are in one migration, `supabase/migrations/20261125002000_grants_ops_stage2.sql` (M below). Each re-created function was copied whole from its newest body by script (the last file that defines it), and only the lines below changed.

## Items

| # | Item | What changed | Where |
|---|---|---|---|
| 1 | T12 M9 | New `private.grant_milestone_silenced(kind, stage)` (immutable SQL, every execute revoked): true for client_documents, internal, client_approval or submit_by on an application at submitted, awarded, declined or withdrawn. The five copies of the T11-a predicate now call it: `grant_ops_daily` (task part), `grant_ops_board`, `grant_ops_deadlines`, `grant_ops_my_work`, `grant_ops_analytics`. | M:18-24, :97, :196, :247, :277, :340 |
| 2 | Re-review M2 | Analytics `unticked` = (closed_by_submission_id set **and** done_at set) or (open, never closed by a submission, and silenced). A task reopened after the submission closed it counts as open (and overdue when past due) again, as the page shows it. Adding only `t.done_at is not null` was not enough: the reopened task would fall into the T11-a arm and still count as unticked, so that arm also needs `closed_by_submission_id is null`. | M:339-340 |
| 3 | T1 M3 | `private.grant_ops_lead_cleanup` writes one audit row per cleared lead: `grant_application.lead_set`, before `{lead_user_id: <old>}`, after `{lead_user_id: null}`, actor `auth.uid()` (the person who removed the staff row). | M:474-475 |
| 4 | T2 M3 | `grant_milestone_plan` skips a kind the application already has any milestone of (the `offset_days is not null` filter is gone), so a hand-added "client documents due" never gets a second task. | M:531 |
| 5 | T5 M5 | The daily checklist notice counts `expired` with `missing` and `requested`, as the checklist status shows it. | M:122 |
| 6 | T5 M4 | "Check your dates" also fires (a) when the deadline is removed after dates were planned: key `gops:dates_check:<app>:none`, words "... was removed after its dates were planned. Check your dates."; (b) when the deadline moves back to the one the dates were planned from after a notice for another deadline (an earlier `gops:dates_check:<app>:` notice exists with another key). | M:69-87 |
| 7 | T9 M3 | `grant_funder_event_record` refuses a follow-up date before the submission's `submitted_at` with **GR519**. The action maps GR519 to the follow-up field. | M:788-790; `src/lib/actions/grant-submissions.ts:146` |
| 8a | T9 M1 | `grant_submission_record` casts `submitted_at` in the body inside a block that turns `invalid_datetime_format` and `datetime_field_overflow` into a missing time, so it gets the 22023 "Enter when the funder accepted it..." words. 22008 now only ever means "dated before the client's approval". Header comment says so. | M:596-601 |
| 8b | T9 M4 | On a 22023 from the submission writer, the action reads the version's status (RLS) and says "This version was withdrawn. Upload the final file again as a new version, then record the submission on it." for a withdrawn version; otherwise the stage words as before. | `grant-submissions.ts:30-32, 47-52, 101` |
| 8c | T9 M8 | The guard's second GR509 (leaving submitted for ready_to_submit) now raises the spec §5.10 words "This application has not been submitted yet."; the rule it enforces moved to the error's hint. | M:876-877 |
| 9 | T10 M4 | A correction that keeps the decision says "Corrected: The details of the funder's decision on <application> changed. The decision is the same." instead of repeating "Add the reporting dates." | M:1043-1047 |
| 10 | D-1 | New column `grant_submissions.deadline_day_end boolean not null default false`. `grant_submission_record` stores `deadline_at` = the instant when the time is stated; for a date with no time, 23:59:59 that day in `coalesce(deadline_tz, 'America/New_York')`, with `deadline_tz` set to that zone and `deadline_day_end = true`. No date: deadline_at and on_time stay null. `on_time` stays the generated column. Page: a submission with `deadline_day_end` gets the line "The funder states no time for the deadline, so it was taken as the end of its day: 11:59:59 PM, <zone> time."; the not-decided words now say "The grant had no fixed deadline when this was recorded, so on time or late does not apply"; the On time tooltip and the analytics "deadline unknown" tooltip say the new rule. `analytics.ts` and the analytics shape are unchanged. | M:26-31, :671-681; `ops-sections.tsx:114-117, 223`; `src/lib/grants/ops/words.ts:22, 42` |

## The new error code

GR519: "The follow-up date is before the client submitted the application. Choose a date after the submission."

Added to `src/lib/actions/common.ts:449` (Phase 5 block), `tests/unit/grants/error-codes.test.ts` (range 501 to 519 and the exact words), the spec §5.10 table (`docs/superpowers/specs/2026-11-16-grant-operations-phase-5-design.md`, one row) and the action (field error on `followUpDueAt`). The contracts doc is W2's; see concerns.

## Body diffs (old newest body vs new body, by script)

Every function keeps its validations, guard flags, audit rows, "Test data: " prefixes, revokes and grants. Lines changed, and nothing else:

- `grant_ops_daily` (from 20261125001110): the `moved` CTE (words and key for a removed deadline; the planned-milestone `exists` split out; the two new conditions); the task CTE's T11-a line; the checklist count adds `'expired'`.
- `grant_ops_board`, `grant_ops_deadlines`, `grant_ops_my_work` (from 20261125001210): one line each, the T11-a predicate replaced by the helper.
- `grant_ops_analytics` (from 20261125001510): the three `unticked` lines become two.
- `private.grant_ops_lead_cleanup` (from 20261125001510): two lines added (the audit call) at the top of the loop.
- `grant_milestone_plan` (from 20261125000210): one line, the `offset_days is not null` filter removed.
- `grant_submission_record` (from 20261125001510): the `v_at` declaration loses its cast; a 6-line cast block at the top of the body; the insert column list adds `deadline_day_end`; the select's deadline expressions (3 lines) and one `cross join lateral` for the zone (2 lines).
- `grant_funder_event_record` (from 20261125000900): three lines added after the summary check (GR519). Now `create or replace`.
- `private.grant_ops_stage_guard` (from 20261125001000): the second GR509 raise (1 line becomes 2).
- `grant_outcome_record` (from 20261125001000): the notice's decision `case` wrapped in a same-decision branch (3 lines become 5).

The doc comment above each function is carried with only the sentences its change needs (submission time words and D-1, the plan's skip rule, GR519, the cleanup's audit row).

## Commands

- `npx supabase test db` on the 7 changed or new pgTAP files before the migration: RED for the stated reasons (helper and column missing; 22008 for an out-of-range time; no removed/moved-back/expired notices; analytics on_time 3 and reopened task unticked; no cleanup audit row; plan made a second client_documents task; amount-only correction repeated the award words).
- `npx supabase db reset`: exit 0.
- Same 7 files plus `grants_p5_views` after the migration: PASS, 8 files, 376 tests.
- `npm run gen:types`: exit 0; `database.types.ts` adds `deadline_day_end` to grant_submissions Row, Insert, Update.
- `npm run test:db` (full, after `db reset`): exit 0, PASS, 273 files, 14,722 tests (the `funding_f1_hq` #47 baseline did not fail).
- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0.
- `npx vitest run tests/unit/grants tests/unit/actions`: exit 0, 102 files, 2005 tests passed (W2's work in progress in those folders included).

## Tests changed

- New `supabase/tests/grants_p5_stage2.test.sql` (5): the helper's truth table, that exactly the five readers call it, its privileges, the new column, GR519 in the funder writer.
- `grants_p5_submissions` (82 to 86): out-of-range time is 22023; s_c1 on the day-only grant is on time with the end-of-day deadline in New York and `deadline_day_end`; a day-only deadline already past is late; GR519; the second GR509 asserts the spec words.
- `grants_p5_reminders` (51 to 55): removed deadline (key and words), moved back, expired document counted as missing.
- `grants_p5_analytics` (23 to 24): a5's day-only deadline now counts on time (compliance on_time 4, deadline_unknown 0); a reopened closed-by-submission task counts open and overdue.
- `grants_p5_foundation` (30 to 31): the cleanup's audit row.
- `grants_p5_milestones` (59 to 60): the plan on app_far makes three tasks, not a second client documents one; workspace read count 23 to 22.
- `grants_p5_outcomes` (83 to 84): the amount-only correction's words.
- `tests/unit/actions/grant-submissions.test.ts`: withdrawn-version words; GR519 on the field.
- `tests/unit/grants/error-codes.test.ts`: GR519.

## Files changed

- `supabase/migrations/20261125002000_grants_ops_stage2.sql` (new)
- `supabase/tests/grants_p5_stage2.test.sql` (new), `supabase/tests/grants_p5_submissions.test.sql`, `grants_p5_reminders.test.sql`, `grants_p5_analytics.test.sql`, `grants_p5_foundation.test.sql`, `grants_p5_milestones.test.sql`, `grants_p5_outcomes.test.sql`
- `src/lib/database.types.ts` (generated)
- `src/lib/actions/grant-submissions.ts`, `tests/unit/actions/grant-submissions.test.ts`
- `src/lib/actions/common.ts` (one line, GR519; not in my list, but the brief says to add the code wherever codes are listed and the unit test requires it there)
- `tests/unit/grants/error-codes.test.ts`
- `docs/superpowers/specs/2026-11-16-grant-operations-phase-5-design.md` (one row in §5.10)
- `src/lib/grants/ops/words.ts`
- `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/ops-sections.tsx`

Not changed: `submission-section.tsx` and `outcome-section.tsx` (the new sentence goes in the submission's detail lines, which submission-section already renders; outcome-section has no on-time words), `src/lib/grants/ops/analytics.ts` and its test (shape unchanged).

## Concerns and hand-offs

1. **W2 / controller, needed for D-1's page line:** `src/lib/grants/ops/snapshot.ts:37` must add `deadline_day_end` to its `grant_submissions` select. Until then `ops-sections.tsx` reads it through a cast (marked `shortcut:`) and the end-of-day sentence never shows; on_time itself is right. Once the select has it, the cast can become `x.deadline_day_end`.
2. **The analytics page label** `src/app/(app)/clients/[clientId]/grants/analytics/page.tsx:198` says "Deadline time unknown". After D-1 that row counts submissions with no deadline date, so "No deadline date" fits. Not in my file list.
3. **T2 M3 mirror:** `next-step.ts` `planAhead` (W2's) does not know which kinds exist, so the secondary "Plan the dates" button can still show when every remaining kind was added by hand; the plan then answers "Planned 0 dates". The primary step is right (it only offers planning when there are no milestones at all).
4. **The contracts doc** (W2's) lists the Phase 5 codes and the analytics compliance meaning; it should get GR519 and the D-1 rule.
5. **Re-review M2 limit:** a reopened task that someone ticks again keeps `closed_by_submission_id`, so it counts as closed without being ticked, not as on time or late. Reminders, the board and My grant work still treat a reopened pre-submission task after submission as silenced (ruling T11-a); only analytics and the page count it open.
6. **T5 M4 limit:** the moved-back rule keys on the deadline; a deadline that goes A to B to A to B sends the B notice once only (its key already exists).
7. **T9 M8 judgement:** the spec's GR509 words ("has not been submitted yet") read oddly for a refused move out of submitted; the specific rule is in the error's hint for logs. Screens show CODE_MESSAGES by code, so no page changes.
8. **D-1 and older rows:** submissions recorded before this migration with a day-only deadline keep deadline_at null and on_time null (no backfill: the deadline at their recording time is not stored). No real rows exist yet.
