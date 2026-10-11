# Task 16 report: HQ flag "Workflow failing"

Status: DONE_WITH_CONCERNS (every check passes; the concerns are scope choices and a copy gap on the workflow list, named below)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE e9eec9a.
Commit: `9aff848 feat(hq): Workflow failing flag from failed runs, guard pauses and invalid connections` (11 files, staged by path; tree
clean; not pushed).
Read first: task-16-brief.md, task-16-carries.md, dispatch-common.md, task-9/10/14 reports, merge-main-2-report.md, progress.md (every
line naming Task 16, incl. the "Tasks 10/16" carry and E5), preflight.md (T16 rows, EF17, EF40, EF45), the plan's Global Constraints
and Task 16, the newest bodies (`agency_hq_summary` in 20261011021801_hq_mrr_own_accounts.sql per carry 1; `engine_match_events` /
`engine_fire_schedules` / `private.engine_stalled_runs` for the real codes), and `node_modules/next/dist/docs/01-app/03-api-reference/02-components/link.md`.

## Built, file by file

### `supabase/migrations/20261011073329_hq_workflow_problems.sql` (made with `npx supabase migration new hq_workflow_problems`)
- Indexes:
  - `enrollments_problem_idx on public.enrollments (client_id) where status in ('failed', 'paused')` (the brief's, verbatim);
  - `enrollments_stalled_idx on public.enrollments (client_id) where status = 'active' and expired_leases > 5` (Task 10's ponytail note
    on the view asked for it);
  - `automation_events_set_aside_idx on private.automation_events (client_id) where error_code is not null`.
- `public.hq_engine_problems() returns table (client_id bigint, problems int)`: `language sql stable security definer`,
  `search_path = ''`, owned by postgres. Per client, it counts:
  - the rows of `private.engine_stalled_runs`;
  - events of `private.automation_events` with `error_code is not null and processed_at >= now() - 24 h`.
  It answers only for `client_id = any (array(select private.accessible_client_ids()))`, which is empty without aal2. Revoked from
  public, anon and service_role; granted to authenticated.
- `drop function public.agency_hq_summary();` then `create function` from the PL15 body, copied by a script with asserted one-time
  replacements. A diff against 20261011021801 shows only three changes:
  - the last column `workflow_problems int`;
  - one grouped CTE `problems`: `select client_id, sum(n)::int … group by client_id` over a `union all` of five sources (below);
  - `coalesce(pr.workflow_problems, 0)` in the select list, plus `left join problems pr`.
  Still security invoker with `search_path = ''`. The `revoke … from public, anon` and `grant … to authenticated` are restated.
- The five sources (none loops per client):
  1. runs with `(status = 'failed' or (status = 'paused' and error_code in ('SELF_TRIGGER', 'LOOP_NODE_VISITS'))) and not test`;
  2. `enrollment_events` rows with `enrollment_id is null and kind = 'blocked' and reason_code = 'RUNS_PER_DAY' and not test`, from
     the last 24 hours;
  3. `connections` with `status = 'invalid'` when an enabled, not-trashed workflow's **current** version has the provider in
     `needs` (an `exists`, so each connection counts once);
  4. enabled, not-trashed workflows with `trigger_kinds @> array['schedule']` and `next_fire_at is null` (stopped schedules);
  5. `public.hq_engine_problems()`.
- Header: what counts and why, the PL15 source, and the EN13 re-stamp note.

### `src/lib/hq/flags.ts`
- `FlagKey` adds `"workflow_failing"` after `"funding_stuck"` (EF40). `FLAG_LABELS.workflow_failing = "Workflow failing"`, so the order
  is: no_leads, overdue_work, sync_failed, funding_stuck, workflow_failing, payment_problem, renewal_due, onboarding_slow.
- `FlagInput.workflow_problems: number`.
- `clientFlags` pushes `workflow_failing` when `workflow_problems > 0`. A canceled client still gets no flags (unchanged rule).

### `src/lib/hq/summary.ts`
Not changed. `HqRow = FlagInput & …` and `RawHqRow = Omit<HqRow, …>`, so both gain `workflow_problems: number` from `FlagInput`.
`toHqRows` passes the field through, and a unit test proves it.

### `src/components/hq-panels.tsx`
- `FLAG_ICONS.workflow_failing = Workflow` (lucide, `aria-hidden`).
- `FlagList({ flags, clientId })`. The "Workflow failing" item is an `AppLink` to `/clients/<id>/workflows` that wraps the icon and the
  words (`inline-flex min-h-6`, a 24 px target). The other flags are unchanged.
- `HqTable` passes `client.client_id`.

### Tests and helpers
- `tests/unit/hq/flags.test.ts`:
  - the brief's test, verbatim name: "workflow failing fires at one problem, not at zero, and sits after sync failed";
  - a new order test: funding_stuck, workflow_failing, payment_problem;
  - the eight-flag order test and the `FLAG_LABELS` words updated.
- `tests/unit/hq/summary.test.ts`: the fixture gains the field, plus a test that `toHqRows` keeps the database's count and the client is
  flagged.
- `tests/unit/scripts/demo-data.test.ts`: the `FlagInput` literal gains `workflow_problems: 0`. The demo seeds no workflows, runs or
  connections. Typecheck required this one-line change.
- `supabase/tests/agency_hq_summary.test.sql`: plan 26 → 36.
  - The brief's 4 assertions, verbatim.
  - New assertions:
    - C = 4: a visit-guard pause, a stopped schedule, a stalled run and a set-aside event (as M2);
    - staff S gets `[3, 0, 1]` for A, B, T;
    - owner M gets 0 rows from `hq_engine_problems()`, although C has 2;
    - no MFA → empty;
    - grants (authenticated only);
    - definer, stable, postgres-owned, empty search_path.
  - Fixtures with negatives that must not count:
    - an invalid connection needed only by an off workflow, only by an old version, or by nothing;
    - test runs that failed or were guard-paused;
    - a WORKFLOW_OFF pause;
    - a RUNS_PER_DAY line 25 h old, a test line, and another refusal reason;
    - stopped schedules in the trash or switched off;
    - runs with 6 expired leases but no lease, and with 5 expired leases;
    - a set-aside event 25 h old, and a matched event.
- `supabase/tests/hq_scale.test.sql`: plan 4 → 8.
  - Fixture: per client, 1 workflow on that needs twilio (connected) and 200 runs (5 failed, 95 completed, 100 waiting, 1 of them
    stalled), plus 2,000 history lines, 1 RUNS_PER_DAY refusal and 1 set-aside event. The existing 100,000 contacts also queue 100,000
    events.
  - Assertions:
    - the brief's `doesnt_match(… 'Seq Scan on enrollments' …)`;
    - `matches(… 'enrollments_problem_idx')`;
    - the sum is 800 (8 per client);
    - the helper's own plan has no `Seq Scan`. It is explained as the superuser with M's claims, because the caller's EXPLAIN shows a
      definer as one function scan.
  - `pg_temp.hq_plan()` now wraps a general `pg_temp.plan_of(regprocedure)`.
- `tests/e2e/users.ts`: new `seedPublishedWorkflow(clientId, name): Promise<number>`. It makes a valid definition (Contact created →
  add tag), version 1, made current, switched off. `seedFailedRuns` needs a published workflow and no helper made one. `seedFailedRuns`
  itself is reused unchanged (EF45).
- `tests/e2e/hq.spec.ts`: "HQ shows Workflow failing for a client with a failed run and links to its workflows". It is the last test of
  the first block. Steps:
  1. Seed one failed run on HQ Gamma.
  2. The tile reads "Clients needing attention 3".
  3. Gamma's Flags cell reads "Workflow failing" with one svg.
  4. The link points to `/clients/<gamma>/workflows`.
  5. Click it: the URL and the h1 "Workflows".
  6. The "Failed runs" banner says "1 workflow has failed runs: Missed call follow-up" and links to that workflow's `runs?status=failed`.
- `src/lib/database.types.ts`: regenerated. The change is additive: `agency_hq_summary` Returns gain `workflow_problems`, and
  `hq_engine_problems` is new.

## Carries

| Carry | How it is met | Proof |
|---|---|---|
| 1 PL15 body | Re-created from 20261011021801 (not 20261008200353). `client_plans` join and the `internal` nulls kept exactly; drop + create; security invoker, `search_path`, revoke/grant restated | Body diff (3 hunks, additions only); PL15 pgTAP (own account billing nulls, MRR 49700) still green |
| 2 grouped, real codes | One grouped CTE, `union all` of 5 sources, no per-client loop. Codes from the shipped SQL: `failed`; `paused` + `SELF_TRIGGER`/`LOOP_NODE_VISITS`; `blocked` + `RUNS_PER_DAY` (matcher lines, `enrollment_id` null). `WORKFLOW_OFF` and `test` excluded. **Stalled runs: counted** (choice below) | pgTAP A=3, B=0, T=1, C=4; 10 mutants caught |
| 3 scale | `hq_scale.test.sql` green with the new data and CTE; 200-client numbers below; E5 answered | pgTAP + the measurements below |
| 4 copy / RLS | "Workflow failing": plain words, no AI or tool names. HQ stays invoker, so staff see only clients they reach; the definer filters to `accessible_client_ids` | pgTAP staff `[3,0,1]`; M sees none of C's; no MFA → nothing |
| 5 rules | `migration new`; no committed migration edited; definer `search_path=''`, explicit revokes; EN13 noted; Next.js Link guide read | — |
| progress "Tasks 10/16" | Per-client counts of set-aside events (24 h) and stopped schedules are both in the count | pgTAP C=4 and the mutants |

**Stalled runs: counted.** A run in `private.engine_stalled_runs` cannot move on: its step keeps failing loudly. Nobody else surfaces it:
the Task 9 and Task 10 reports both name "Task 16's HQ flag" as where it shows, and the view's own comment says HQ reads it through a
definer. It counts by the view's definition, so the `> 5` threshold lives in one place.

## Scale (carry 3)

Measured in this worktree's local DB with the scale fixture at **200 clients** (200,000 contacts, 40,000 runs, ~400,000 history lines),
analyzed, as owner M (aal2):

| Measure | New body | PL15 body |
|---|---|---|
| `count(*) from agency_hq_summary()`, best of 5 | 18.8 ms | 16.1 ms |
| EXPLAIN ANALYZE | 22.0 ms execution, 2.0 ms planning | — |

Plan of the new parts:
- Runs: Bitmap Index Scan on `enrollments_problem_idx` (1,000 rows), 0.3 ms.
- RUNS_PER_DAY: Index Scan on the current month's partition index (`client_id, enrollment_id, created_at`) with `enrollment_id IS NULL`
  and `created_at >= now() - 24 h` as index conditions, 0.5 ms. The two future partitions and the default partition are empty and
  seq-scanned in microseconds.
- Connections: Bitmap Index Scan on `connections_client_id_provider_key`.
- Workflows (stopped schedules): Seq Scan of 200 rows.
- The helper: Bitmap Index Scans on `enrollments_stalled_idx` and `automation_events_set_aside_idx`, 0.2 ms.

No Seq Scan on enrollments or contacts. The 100-client test "100 clients summarize in under a second" passes.

**E5 (GIN `workflows_trigger_kinds`): never chosen.** Checked at 5,000 workflows (200 clients × 25, 10 trigger kinds, 80 % on):

| Query | Plan chosen | Time |
|---|---|---|
| Matcher's own predicate (`client_id = … and enabled and deleted_at is null and trigger_kinds @> array[kind]`) | Bitmap Index Scan on `workflows_client_id_key_key` | 0.04 ms |
| Kind filter across clients | Seq Scan | 0.37 ms |
| Schedule fire | `workflows_next_fire_idx` | 0.09 ms |
| HQ stopped-schedule branch | Seq Scan | 0.34 ms |

Not dropped (the carry says not in this task).

## TDD evidence

- **Unit, red:** `npx vitest run tests/unit/hq`: 5 failed, 39 passed. Green: 44 passed.
- **pgTAP, red:**
  - `agency_hq_summary` stopped after 18 tests (column `workflow_problems` does not exist).
  - `hq_scale` failed test 6 (no `enrollments_problem_idx`) and stopped at 7.
- **pgTAP, green:** 36/36 and 8/8.
- **A design fix found on the way:** the first version of the helper lived in `private`. The invoker summary failed with "permission
  denied for schema private": members have no usage on that schema, and a SQL function body is parsed as the caller. It moved to
  `public`, as Task 14's `workflow_set_aside_events` is.
- **SQL mutants, all caught.** Each was applied to the live function in this worktree's DB, the file was run, and the original was
  restored and re-run green afterwards.

| Mutant | Failing tests |
|---|---|
| every paused run counts | 20, 26 |
| test runs count | 20, 26 |
| refusals of any age count | 21, 26 |
| any refusal reason counts | 21, 26 |
| connections needed by an off workflow count | 19–20, 26 |
| any version decides | 19, 26 |
| stopped schedules in the trash count | 29 |
| no stalled or set-aside source | 29 |
| helper answers for every client | 23, 32 |
| set-aside events of any age count | 29 |

- **e2e, red:** `FlagList` rendered the words and icon without the link. The new test failed at the link's `toHaveAttribute` (element
  not found) and the other 6 passed. The file was restored byte for byte, and the final run below is green.

## Counts (in this worktree)

| Check | Result |
|---|---|
| `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed` | OK; 13 packs; demo 6 clients, 158 contacts, 159 deals |
| `npm run test:db` | 48 files, 3063 tests, PASS (3049 + 14: agency_hq_summary +10, hq_scale +4) |
| `npm test` | 144 files, 3792 passed (3789 + 3) |
| `npm run test:int` | 15 files, 137 passed; then `npm run demo:reset` (6 clients, 158 contacts) |
| `npm run gen:types` | additive (see above) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/hq.spec.ts tests/e2e/agency-os.spec.ts` (port 3100) | 13 passed (hq 7 incl. the new test, agency-os 6) |
| afterwards | ports 3100 and 4699 free; no dev server or background process left running |

## Deviations (and why)

1. **Three sources beyond the brief's four:** stopped schedules, stalled runs and set-aside events. The first and last are the progress
   carry "Tasks 10/16: per-client counts of set-aside events and stopped schedules", left to Task 16 again in the Task 10 acceptance
   line. Stalled runs are carry 2's choice. RUNS_PER_DAY and set-aside events count for 24 hours only, so they clear by themselves.
   Failed and paused runs count until a person retries, skips or removes them.
2. **The helper is `public.hq_engine_problems()`, not a `private` helper.** Members have no usage on schema `private`, so the invoker
   summary cannot name a private function. It is RPC-reachable, but it returns only counts for the caller's own clients. It is revoked
   from public, anon and service_role.
3. **Two extra partial indexes** (`enrollments_stalled_idx`, `automation_events_set_aside_idx`). The helper reads cross-client private
   data, and without them it would scan all enrollments and all queued events on every HQ load. Both are tiny: stalled runs and
   set-aside events are rare. The new predicate columns (`expired_leases`, `error_code`) change only on a lease that ran out or an event
   set aside, so the normal claim and match writes do not lose HOT updates.
4. **`summary.ts` not edited:** the field arrives through `FlagInput`.
5. **Files beyond the brief's list:** `tests/unit/scripts/demo-data.test.ts`, a one-line typecheck fix. `tests/e2e/users.ts` gains
   `seedPublishedWorkflow`, a workflow maker and not a second failed-runs helper. Without it, `seedFailedRuns` has no published
   workflow to use.
6. **pgTAP plans grew** by 10 and 4, more than the brief's 4 and 1, for the extra sources, staff, isolation and catalog checks.
7. **Local-DB incident (this worktree only):** an ad-hoc measurement script's first line (`\timing`) swallowed its `begin`. Its
   200-client fixture therefore committed to this worktree's local database (ports 553xx), replacing the demo data. The gate's
   `npx supabase db reset` + `seed:packs` + `demo:seed` rebuilt it before any test run counted above. No other database was touched.

## Concerns for later tasks

1. **The landing page explains only part of the flag.** The workflow list's banner (Task 13) names only workflows with failed runs.
   The flag also fires for guard pauses, RUNS_PER_DAY refusals, invalid needed connections, stopped schedules, stalled runs and
   set-aside events.
   - An invalid connection shows in the Needs column ("Connect …").
   - Set-aside events show in a workflow's run log ("Events that could not start this workflow").
   - Pauses, refusals, stopped schedules and stalled runs have no banner line.
   A person who lands from the flag for those sees no banner. Suggest a follow-up that gives the banner one line per kind (or
   per-workflow problem counts), or a ruling that the brief's four sources are enough.
2. **The count is a mixed tally, never shown** (the flag fires at > 0). A run failed with `CONNECTION_INVALID` and its invalid
   connection count as two.
3. **EN13:** this migration (20261011073329) joins the re-stamp list. MERGE CHECKLIST (3): `agency_hq_summary`'s newest body is now
   this engine migration. If main re-creates it again before the engine merges, re-copy from main's body and re-add the `problems` CTE
   and column.
4. **Stalled runs live** for about 6 claims (≈ 12 minutes) before they count, as the view defines.
5. **Copy:** the flag words name no AI or tool. `REASON_TEXT` (Task 14 concern 5) is unchanged.

## Fix round 1

Commit: `a7a3360 fix(hq): banner names every failing reason, trashed workflows and test runs never count, unused GIN dropped` (14 files,
staged by path; tree clean; not pushed). 9aff848 is untouched. Rulings EN61 and EN62 are applied.

### Changes

**New migration `supabase/migrations/20261011080303_hq_problems_fixes.sql`** (made with `npx supabase migration new hq_problems_fixes`):

- **EN62:** `drop index public.workflows_trigger_kinds`.
- **`public.hq_engine_problems()`** is dropped and re-created, because its return type changes. It now returns
  `(client_id bigint, workflow_id bigint, reason text, problems int)`, one row per client, workflow and reason:
  - `stalled`: reads `private.engine_stalled_runs`, joins `enrollments` for `not e.test`, and joins `workflows` for
    `deleted_at is null`. The comment says test runs are written completed by `workflow_test_log` today.
  - `set_aside`: counts once for each workflow not in the trash that the event was meant to start. The rule is
    `workflow_set_aside_events`' own: the event's kind is one of the workflow's trigger kinds, and a manual start counts only for the
    workflow it names. That workflow's run log lists the event, so the flag never fires for an event that no page shows.
  - It is still a definer filtered by `accessible_client_ids`. Grants are restated: authenticated only.
- **`public.agency_hq_summary()`** is re-created with `create or replace` from its newest body (20261011073329). The body diff has only
  these changes:
  - the run source and the RUNS_PER_DAY source each join `workflows` and add `w.deleted_at is null`;
  - comments.
  Grants are restated.
- **New `public.workflow_problems(p_client_id bigint)`** returns `(workflow_id, reason, problems, provider)`. It is security invoker
  with `search_path = ''`, executable by authenticated only.
  - Rows per workflow: `failed`, `paused`, `refused`, `schedule`, plus the helper's `stalled` and `set_aside` rows for that client.
  - Rows per provider: `connection`, with `workflow_id` null.
  - It reads the same sources and counts as the HQ CTE, so `sum(problems)` equals the client's `workflow_problems`. pgTAP checks
    that for every client.

**App and test files:**

| File | Change |
|---|---|
| `src/lib/automation/problems.ts` (new) | `problemLines(rows, workflows, clientId): ProblemLine[]` turns the rows into plain words, each with where to act (table below). |
| `src/lib/automation/needs.ts` | `PROVIDER_WORDS` exported for reuse. |
| `src/app/(app)/clients/[clientId]/workflows/page.tsx` | Loads `workflow_problems` in the same `Promise.all` and passes the lines. |
| `src/components/workflow-list.tsx` | The "Failed runs" section becomes "Workflow problems": one list item per line. |
| `src/app/(app)/clients/[clientId]/workflows/[workflowId]/runs/page.tsx` | The set-aside section gets `id="set-aside"` (and `scroll-mt-12`) for the link. |
| `src/components/hq-panels.tsx` | Comment only. |
| `src/lib/database.types.ts` | Regenerated. |

**Banner lines.** "Order" is the order the banner shows them in.

| Order | Reason | Words | Where to act |
|---|---|---|---|
| 1 | Failed runs | "N workflow(s) has/have failed runs: …. Retry, skip or remove them in the run log." | Each workflow's `runs?status=failed` |
| 2 | Guard pauses | "Runs a loop guard paused because the workflow kept starting itself or looping: …. Remove them in the run log, then change the step that loops." | `runs?status=paused` |
| 3 | Refusals | "New runs refused in the last 24 hours because one contact already started 10 that day: …. Check what starts the workflow." | The workflow |
| 4 | Broken connection (one line per provider, in provider words) | "<Twilio> stopped working, and a workflow that is on needs it: reconnect it in Connections." | Settings → Connections |
| 5 | Stopped schedule | "A schedule stopped: …. Switch the workflow off and on to start it again." | The workflow |
| 6 | Stalled runs | "Runs stuck on a step that keeps failing: …. Remove them in the run log and contact support." | `runs?status=active` |
| 7 | Set-aside events | "Events in the last 24 hours that could not start a workflow: …. The run log lists them; contact support if it keeps happening." | `runs#set-aside` |

A reason the page does not know still gets a line ("Something needs a look: …. Open the run log."), so the flag is never left
unexplained.

### Tests

- **`supabase/tests/agency_hq_summary.test.sql`, plan 36 → 48.**
  - Fixtures added:
    - X gets `x-on` and a set-aside event from an hour ago (M1).
    - C gets `c-lead` (off; a new contact or a manual start). `c-trash` now needs twilio and also starts manually, and C has an
      invalid twilio connection (M3).
    - `c-trash` gets a failed run, a stalled run, a RUNS_PER_DAY refusal and a manual set-aside event that names it.
    - `c-sched` gets a stalled test run.
    - C stays at 4.
  - Assertions:
    - M1: owner M's `hq_engine_problems()` returns exactly X's row (`results_eq`); as staff S it is empty.
    - `workflow_problems` reasons for A, T, B and C, for C as M (nothing), and for A as staff.
    - "every HQ count is the sum of the reasons the workflow list names", as M and as M2.
    - `workflow_problems` grants, invoker and `search_path`.
    - `hasnt_index` `workflows_trigger_kinds`.
  - **Latent fixture bug fixed:** `current_version_id` was "max id", and ids from one multi-row insert follow no order, so a-on's live
    version could be v1 (resend). The A count is 1 either way, so it passed. It is now "highest version".
- **`supabase/tests/hq_scale.test.sql`, plan 8 → 9.**
  - M5: `doesnt_match(pg_temp.hq_plan(), 'Seq Scan on enrollment_events_' || to_char(now(), 'YYYY_MM'), …)`.
  - The helper-plan check is narrowed to `Seq Scan on (enrollments|automation_events)`. It failed once on a seq scan of a small
    table, and the 100-row `workflows` table is not what it guards. Later runs: 4 consecutive passes, and 3 rolled-back EXPLAINs all
    index-only.
- **`tests/unit/automation/problems.test.ts` (new, 7 tests):** every reason's words and links in order, plurals, provider words, one
  line per provider, workflow order and de-duplication, an unknown reason, an unknown workflow.
- **e2e:**
  - `workflows.spec.ts`: the banner assertion moves to region "Workflow problems" with the new sentence.
  - `hq.spec.ts`: the failed-run test checks the full banner sentence. A new last test seeds an enabled workflow that needs twilio and
    an invalid twilio connection on HQ Gamma. HQ flags Gamma, and the workflow list shows two lines: the failed runs, and "Twilio stopped
    working, … reconnect it in Connections", whose link goes to `/clients/<gamma>/settings/connections`.
  - `tests/e2e/users.ts`: `seedPublishedWorkflow` takes `{ enabled, needs }`, and `seedConnection(clientId, provider, status)` is new.

### Red evidence and mutations

**Red runs:**

- pgTAP first: `function public.workflow_problems(bigint) does not exist`.
- Unit first: the module was missing.
- e2e: with the banner limited to failed runs, the new connection test failed and the other 7 passed.

**Mutants.** Each was applied to the live function, the file was run, and the original was restored; afterwards both files were re-run
green.

| Mutant | Failing tests |
|---|---|
| M1: helper answers for every client | 23, 32, 41 |
| helper: stalled test runs count | 36–37 |
| helper: stalled runs of trashed workflows count | 36–37 |
| helper: set-aside for trashed workflows counts | 36–37 |
| helper: manual start counts for every manual workflow | 36–37 |
| HQ: runs of trashed workflows count | 36, 38 |
| HQ: refusals of trashed workflows count | 36, 38 |
| M3: HQ counts connections needed by a trashed workflow | 36, 38 |
| banner only: test runs count | 26, 28 (the agreement check) |
| banner only: connections needed by trashed workflows | 37–38 |
| GIN index re-created | 48 |
| M5: history index `enrollment_events_client_id_enrollment_id_created_at_idx` dropped | scale test 7 fails; passes once re-created |

**Note on M5.** Removing only `h.enrollment_id is null` does not fail M5: with `client_id` from RLS, the planner still reads the
partition through the same index. The assertion guards the index, which is what keeps the refusal source off a scan of this month's
history.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed` | OK; 13 packs; demo 6 clients, 158 contacts, 159 deals |
| `npm run test:db` | 48 files, 3076 tests, PASS (3063 + 13) |
| `npm test` | 145 files, 3799 passed (3792 + 7) |
| `npm run test:int` | 15 files, 137 passed; then `npm run demo:reset` |
| `npm run gen:types` | additive: `hq_engine_problems` rows gain `workflow_id` and `reason`; `workflow_problems` is new |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/hq.spec.ts tests/e2e/workflows.spec.ts tests/e2e/agency-os.spec.ts` (port 3100) | 30 passed (hq 8, workflows 16, agency-os 6) |
| afterwards | `npm run demo:reset`, because the workflows spec's matcher consumes queued demo events. Ports 3100 and 4699 are free. No dev server or background process is running. |

The one measurement script this round (the helper plan) started with `begin;`, ran with `ON_ERROR_STOP`, and ended with `rollback;`. The
demo agency was checked intact afterwards.

### Notes

- **Mixed tally (concern 2, unchanged).** A set-aside event meant for two workflows now counts twice. The count is never shown; only
  > 0 fires the flag.
- **Concern 1 (EN61) is resolved:** every source HQ counts has a banner line, and pgTAP proves that the two agree for every client.
- **Dropped events.** A set-aside event that matches no workflow outside the trash no longer flags HQ. That is deliberate: no page could
  show it.
- **EN13:** 20261011080303 joins the re-stamp list. `agency_hq_summary`'s newest body is now in this migration (merge checklist 3).
