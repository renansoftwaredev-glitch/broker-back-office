# Task 4 report: workflow and run functions for people

Status: DONE_WITH_CONCERNS
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 639d28d.
Commit: `198a902 feat(db): publish, switch, restore, move runs, retry, skip, remove and manual start` (3 files, staged by path; tree clean afterwards; not pushed).
Read first: task-4-brief.md, task-4-carries.md, dispatch-common.md, preflight.md (T4 rows, EF1, EF5, EF6, EF26), progress.md (EN13, EN18, EN25), task-1/2/3-report.md, the plan's Global Constraints, amendment index, Tasks 4, 6, 74, 78 (consumers), and the shipped code (`catalog.ts` schedule/manual triggers, `definition.ts`, the Task 3 migrations, `require_client_*`, `private.audit`).

## Built

- `supabase/migrations/20261010173449_workflow_functions.sql` (made with `npx supabase migration new workflow_functions`; EN13 re-stamps it before merge, nothing depends on the stamp):
  - `private.next_fire(p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz` (plpgsql, stable, invoker, `search_path = ''`): `{"daily_at"}`, `{"monthly_day", "at"}`, `{"weekdays", "at"}` (0 = Sunday … 6), `{"month_days", "at"}` (1–28). Exactly those key sets, `HH:MM`, whole numbers in range, non-empty lists; anything else is `22023`. Candidates are `(local date + i + time) at time zone p_tz` for i = 0..31, the smallest one strictly after `p_after` (days 1–28 exist every month, so 32 days always hold the next one). Execute revoked from public, anon, authenticated, service_role.
  - `private.workflow_next_fire(p_definition jsonb, p_client_id bigint, p_after timestamptz)` (sql, stable): the definition's schedule trigger's next fire in `clients.timezone`, or null without one. Used by publish and switch-on; Task 6's `engine_fire_schedules` can reuse it. Revoked from all API roles.
  - `public.engine_next_fire(...)`: **security definer** wrapper (the service role has no usage on schema `private`), revoked from public, anon, authenticated, granted to service_role.
  - `private.enrollment_events_add(p_ids bigint[], p_kind text)`: one run-history row per run after the run row changed: its version number, step, `error_code` as `reason_code`, `actor_user_id = auth.uid()`, `test`. Revoked from all API roles.
  - `public.workflow_publish(p_workflow_id, p_expected_updated_at, p_needs) returns int`: `require_client_admin`; lock `for update`; `updated_at is distinct from p_expected_updated_at` → `WF001`; SQL re-checks (carry 2, below) → `WF002`; inserts version n+1 (`definition = draft`, `needs = coalesce(p_needs, '{}')`, `published_by = auth.uid()`); sets `current_version_id`, `trigger_kinds` (the brief's expression verbatim), `next_fire_at`; audit `workflow.published` after `{"version": n}`.
  - `public.workflow_set_enabled(p_workflow_id, p_enabled) returns void`: `require_client_admin`; null → `22023`; lock. On: no version → `WF003`, `deleted_at` set → `WF007`; `enabled = true`, `next_fire_at` from now; runs `paused`/`WORKFLOW_OFF` → `active`, error cleared, `next_run_at = greatest(coalesce(next_run_at, now()), now())`, event `resumed`. Off: `enabled = false`; `active` runs (not test runs) → `paused`/`WORKFLOW_OFF`, event `paused` (reason `WORKFLOW_OFF`). Audit `workflow.enabled` / `workflow.disabled`.
  - `public.workflow_restore_version(p_workflow_id, p_version) returns void`: `require_client_access`; copies the version's definition into `draft`; a version that does not exist → `23503` (dbFailure: "A linked record does not exist for this client.").
  - `public.workflow_move_runs(p_workflow_id, p_apply) returns int`: `require_client_admin`; lock; candidates = runs `active`/`paused`/`failed`, not test, `version_id <> current`, not held by the engine (`locked_until` null or past), `jsonb_path_exists(definition, '$.**.id ? (@ == $n)', jsonb_build_object('n', node_id))` (verbatim), `for update`; one statement counts them and (only with `p_apply`) moves them; event `moved` each (version = the new one); audit `workflow.runs_moved` `{"runs": n}` when something moved.
  - `private.enrollments_act(p_ids, p_act)` + `public.enrollment_retry` / `enrollment_skip` / `enrollment_remove(p_ids bigint[]) returns int` (sql definers calling it): only runs of clients in `admin_client_ids()` (aal2), others ignored, so staff get 0. Retry/skip: `failed`, or `paused` with any code but `WORKFLOW_OFF` → `active`, `attempt 0`, `first_failed_at null`, `error_code null`, `visit_no + 1`, `next_run_at now()`; skip also `wait = '{"skip": true}'`. Remove: live runs → `exited`, `REMOVED`, `ended_at now()`. Events `retried` / `skipped` / `removed` with the actor; audit `runs.retried|skipped|removed` `{"runs": n}`, object type `enrollment`, one row per client per call.
  - `public.enrollment_start_manual(p_workflow_id, p_contact_id) returns bigint`: `require_client_access`; not (`enabled` and `'manual' = any(trigger_kinds)`) → `WF004`; a contact not of the workflow's client → `23503`; inserts the `manual` automation event (source `user`, external id `gen_random_uuid()`, subject `contact`, payload `{"match": {"workflow_id": id}, "actor": auth.uid()}`), returns its id; audit `runs.started` `{"contact_id": id}` (carry 6).
  - Every public function: `security definer`, `search_path = ''`, revoke from public, anon, grant to authenticated. aal2 is checked inside `require_client_*` / `admin_client_ids()` (both read `accessible_client_ids`/`admin_agency_ids`, which require `aal2`), the established pattern of the funding definers.
- `supabase/tests/workflow_functions.test.sql` (new, 78 tests).
- `src/lib/database.types.ts`: regenerated (additive: the nine public functions).

## Carries

| Carry | Result |
|---|---|
| 1 Shipped shapes | Schedule params match `catalog.ts` (`daily_at` / `monthly_day` + `at`, `HH:MM` regex identical); the trigger id check matches `enrollments.trigger_id` and `definition.ts` `triggerId`; subjects = `SUBJECT_TYPES`. No `engine_key` written (EN25). |
| 2 Publish = Task 2 checks + SQL | The app path is safe by construction: the action (Task 13) runs `parseDefinition(strict)` + `publishErrors`, then passes the `updated_at` it read; any save after that → `WF001`, so the stored version is the draft that passed. The RPC re-checks only what SQL relies on, raising `WF002`: draft is an object with `schema = 1`, `nodes` an array, `triggers` an array of 1–10 objects each with a text `kind` and a unique id matching `^t_[a-z0-9]{6,16}$`, at most one `schedule`, its params readable by `next_fire`, `settings.subject` (default contact) in the five subject types. Size (512 KB) and CR020 are the Task 3 checks on `workflow_versions`. Not re-checked in SQL: registered kinds and their params, limits (steps, depth, goals), placeholders, approvals, go_to targets: an owner calling the RPC directly with such a draft fails only their own runs (Task 9 parses every version strictly, fails closed), as the brief says. |
| 3 EN18 | This task schedules no wait. Switching a workflow back on keeps a run's later wake-up time (`greatest(next_run_at, now())`), so a wait or an event wait's `timeout_minutes` is not cut short by an off/on (tested). Wait scheduling itself is Task 9's. |
| 4 Funding guards | No function here writes deals, stages, tasks, notes or money, so CR020/CR024/CR033 cannot fire inside them. Nothing to map. |
| 5 Staff and roles | Staff refusals CR007 (publish, switch, move); unassigned staff and an owner without MFA 42501; bulk actions give staff 0. All definers with `search_path=''`, revoked from public/anon. |
| 6 Audit | Publish, on, off, move, retry, skip, remove and manual start are audited through these postgres-owned definers; every name matches the action rule. |
| 7 Hygiene | `migration new`; no existing function re-created; fixture clients back-dated one day; nothing depends on the stamp. |

## TDD evidence

- Red: the test file run before the migration had a body: 78/78 failed, first error `42883: function workflow_set_enabled(bigint, boolean) does not exist` (the run stops at test 6).
- Green first run of the file after `db reset`: 78/78.
- Mutations (each applied alone with `create or replace` in this worktree's DB, the file run, the original body restored; then a fresh reset before the gate):
  - resume sets `next_run_at = now()` (the brief's literal wording) → test 25 fails (EN18 wake-up time).
  - move ignores the engine lock → tests 27, 29–31 fail.
  - retry ignores a workflow that is off → test 55 fails.
  - publish without the WF002 guard → tests 66–67 fail.
  - skip without `wait.skip` → test 47 fails.
  - manual start without the contact's client check → test 62 fails.
  - One mutant was equivalent: replacing only the trigger count check (`count(*) between 1 and 10` → `true`) still refuses an empty list, because `bool_and` over no rows is null → WF002.

## Counts (each run once, in this worktree, after the final reset)

| Check | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs seeded |
| `npm run test:db` | 34 files, 2255 tests, PASS (2177 + 78) |
| `npm run gen:types` | additive diff: 9 functions |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` (unit) | 121 files, 3169 passed (3168 + 1: the pgTAP guard's case for the new file) |
| `npm run test:int` | 9 files, 58 passed |
| `npm run demo:seed` | run after the reset: 5 demo clients reseeded |
| e2e | not run: no page, route, action, layout or shared helper changed; the only `src/` change is generated types |

## Deviations and choices where the brief was silent

1. **Test order.** The brief puts S's `lives_ok … restore version 1` before D's first publish, but `w` has no version then (D's `WF003` test needs that). The line runs as S after the publish, unchanged. The S0 `staff retry changes nothing` line runs after `r1` is failed (it was a no-op on a null id before), with an extra line for assigned staff. Every brief assertion (30) is present with its exact text; 48 tests are added.
2. **WF002** (in the brief's WF001–WF004 range, unused elsewhere) is the publish refusal for a draft SQL cannot store (carry 2). Task 13's `CODE_MESSAGES` lists WF001, 003, 004, 007 only.
3. **Resume keeps a later wake-up time** (`greatest(next_run_at, now())`) instead of the brief's `next_run_at = now()`, which would end a running wait or an event wait's timeout at once (Task 7/9 move a waiting run to the next node with `next_run_at` = wake-up time). Carry 3.
4. **Switch-on recomputes `next_fire_at` from now**, so a schedule published while off and switched on later does not fire at once for a past time.
5. **Switch-off leaves test runs alone** (they run drafts, Task 14); `WF003` is raised only when switching on (switching off a never-published workflow changes nothing); null `p_enabled` → `22023`.
6. **Move leaves runs the engine holds** (`locked_until` ahead), in the preview too: Task 7's lease check does not compare `version_id`, so a run moved mid-step would save its step against the new version's tree.
7. **Retry or skip while the workflow is off** puts the run in `paused`/`WORKFLOW_OFF` (switching on resumes it) instead of running it in a workflow that is off.
8. **Skip writes `skipped`** with the person at call time (retry writes `retried`). See concern 1.
9. **Switch-on writes `resumed`** events (the brief names an event only for off).
10. **Manual start is audited** (`runs.started`, carry 6) and refuses a contact of another client (`23503`): `automation_events.contact_id` has no foreign key, so without it a member could queue an event with a contact id of a client they do not reach.
11. Bulk audit rows are one per client per call (`audit_log.client_id` is per client), object type `enrollment`, no object id; nothing is audited when no run changed.
12. Restore of a missing version → `23503`; brief silent.

## Concerns for later tasks

1. **Task 9, skip events.** The brief has the executor write `skipped` when it steps past a `wait.skip` node; this task already writes `skipped` (with the actor) when the person clicks Skip. Either the executor writes no second `skipped` (e.g. advances with `step_done` or nothing), or one skip shows twice in the run log. Needs a ruling before Task 9.
2. **Task 13, `updated_at`.** Publish, switch on/off and restore all move `workflows.updated_at` (`set_updated_at`). A builder that keeps the `updated_at` it loaded must re-read it after any of them, or its next publish gets a false `WF001` ("Someone else changed this workflow").
3. **Task 13, `CODE_MESSAGES.WF002`**: add a plain message, e.g. "This workflow cannot be published as it is. Check its triggers." (the action's own checks normally catch these first).
4. **Task 6** can use `private.workflow_next_fire(definition, client_id, now())` in `engine_fire_schedules` (definers only; it reads `clients.timezone`).
5. **Task 9**: the executor should treat `wait = {"skip": true}` before anything else at the node and clear it; after a retry `visit_no` is +1, so the step key is new by design ("Send again").
6. A run paused for any code other than `WORKFLOW_OFF` (e.g. a guard pause, Task 7) stays paused when the workflow is switched on; only Retry or Skip resumes it. Matches "only that run pauses" (§4.6).

## Fix round 1

Commit: `37b4ee2 fix(db): retry and skip wait for a switch, move clears the lease, isolation tests` (2 files, staged by path; tree clean; not pushed). `198a902` and its migration are untouched.

### Changes

| Item | Where | Change |
|---|---|---|
| I1 | `supabase/migrations/20261010175504_workflow_functions_locks.sql:10-69` (lock at `:26-31`) | `private.enrollments_act` re-created from its newest body (`20261010173449_workflow_functions.sql`) with one new first statement: `perform 1 from public.workflows w where w.id in (select e.workflow_id from public.enrollments e where e.id = any (p_ids) and e.client_id = any (array(select private.admin_client_ids()))) order by w.id for key share;`. The reasoning is in the SQL comment (`:16-25`): FOR KEY SHARE conflicts with the FOR UPDATE that switch, move and publish take first, not with a draft save (FOR NO KEY UPDATE); under READ COMMITTED the following update is a new statement with a new snapshot, so it reads the committed `enabled`; a later switch waits for this transaction and then sees these runs. Filtered by `admin_client_ids()` so a caller never locks another client's workflows. Applies to remove too (one place, harmless). |
| m1 | `supabase/tests/workflow_functions.test.sql:198-218` | M2 (owner of agency 2, aal2): retry, skip, remove of A's runs → 0; publish, switch, move, restore, start → 42501. M (owner of agency 1) at aal1: retry, skip, remove → 0. Run while `r1` is failed and `r2` active, so an admin's call would have changed both. |
| m2 | (no code) | Confirmed: I1 removes the move/bulk deadlock. The bulk takes every workflow lock it needs (in id order) in its first statement, before any run lock; switch and move lock their one workflow (FOR UPDATE) before any of its runs. So a bulk call holds no run lock while it waits for a workflow, and a move never waits for a lock the bulk holds while holding runs the bulk wants. No `order by e.id` added. Two bulk calls take compatible KEY SHARE locks and then update runs through the same `id = any(...)` index scan. |
| m3 | migration `:99` | `workflow_move_runs` re-created from its newest body: the move sets `locked_until = null` with the new `version_id`. Only runs whose lease is null or past are moved, so this clears an expired lease, and Task 7's `locked_until = p_lock` check then refuses a late save from before the move as STALE. Test at `workflow_functions.test.sql:172-173` (`r1` now starts with an expired lease, `:124`). |
| m4 | migration `:86`, `:95` | The current version's ids are read once: `v_node_ids := array(select jsonb_path_query(v.definition, '$.**.id') #>> '{}' from public.workflow_versions v where v.id = v_version_id)`; candidates test `e.node_id = any (v_node_ids)`. No version → empty list → nothing moves (as before). |

### Tests (12 new; workflow_functions now 90)

- Red first: with the new tests and no migration, 1 of 90 failed (32, the cleared lease). The 11 isolation tests passed at once: they pin behaviour that already held.
- Green after the migration: 90/90.

### Mutations (each applied alone in this worktree's DB, the file run, the fixed body restored)

- m3: `locked_until = null` → `locked_until = e.locked_until` → test 32 fails.
- m4: the id list made unmatchable (`#>> '{}' || 'x'`) → tests 27, 29–34 fail.
- I1 cannot fail in one pgTAP session (it is a race). Proven with the two-session probe below instead.

### Two-session probe (I1)

Committed probe data in this worktree's DB only (agency `probe-t4`, an owner `aaaaaaaa-…`, client in America/Chicago, one published workflow on, one failed run), deleted afterwards (`delete from agencies where name = 'probe-t4'` and the auth user), then a fresh reset before the gate. Two `docker exec … psql` sessions as the owner (aal2):

| Order | Body | Timing | Result |
|---|---|---|---|
| A: `workflow_set_enabled(w, false)`, holds 4 s; B: `enrollment_retry([r])` 1 s later | fixed (`20261010175504`) | B started 13:56:38.037, A committed 13:56:41.239, B returned 13:56:41.240 (B waited for A) | `enabled=false, run paused:WORKFLOW_OFF` |
| same | without the lock (the `198a902` body) | B started 13:56:43.111, B returned 13:56:43.307, A committed 13:56:46.260 | `enabled=false, run active:-` (the race: an active run in a workflow that is off) |
| same, fix restored | fixed | B returned 3.2 s later, after A | `paused:WORKFLOW_OFF` |
| B: `enrollment_retry([r])`, holds 3 s; A: switch-off 1 s later | fixed | switch-off started 13:57:04.553, returned 13:57:06.712 (after the retry committed) | `enabled=false, run paused:WORKFLOW_OFF` |
| same | without the lock | switch-off returned in 0.2 s, retry committed after it | `enabled=false, run active:-` |

### Commands and outputs (in the worktree, after a final reset)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs |
| `npm run test:db` | 34 files, 2267 tests, PASS (2255 + 12) |
| `npm run gen:types` | no change (no signature changed) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` | 121 files, 3169 passed |
| `npm run test:int` | 9 files, 58 passed |
| `npm run demo:seed` | OK, 5 demo clients |

### Notes

- The move query no longer uses the brief's `jsonb_path_exists(...)` expression (m4); same meaning for string ids.
- Concerns 1–6 above still stand.
