### Task 4: Workflow and run functions for people

**Files:**
- Create: `supabase/migrations/<stamp>_workflow_functions.sql`, `supabase/tests/workflow_functions.test.sql`
- Modify: `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 tables.
- Produces (SQL, each `security definer set search_path = ''`, revoke from `public, anon`, grant to `authenticated`; the first statement is Team & roles' `private.require_client_admin(client)` for owner-or-admin functions and `private.require_client_access(client)` for the others, then aal2 (the bulk `enrollment_retry`, `enrollment_skip` and `enrollment_remove` take ids of many runs and filter by `admin_client_ids()` instead, as below); so staff get `CR007` (`ADMIN_ONLY`; EF1) and a member without access `42501`; error codes `WF001`–`WF004`; audit rows through `private.audit(...)`, ids and counts only: `workflow.published` (after `{"version": n}`), `workflow.enabled`, `workflow.disabled`, `workflow.runs_moved` (`{"runs": n}`), `runs.retried`, `runs.skipped`, `runs.removed` (`{"runs": n}`, one row per call)):
  - `private.next_fire(p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz` (stable): the next local `daily_at`, the next local `monthly_day` at `at`, the next of `weekdays` (0 = Sunday … 6) at `at`, or the next of `month_days` (1–28) at `at` (the last two are Task 74's recurring wait), strictly after `p_after`, built as `(local_date + time) at time zone p_tz` so DST is right. `public.engine_next_fire(p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz` wraps it for the service role (revoke from `public, anon, authenticated`).
  - `public.workflow_publish(p_workflow_id bigint, p_expected_updated_at timestamptz, p_needs text[]) returns int`: owner or admin of the workflow's client. Locks the workflow `for update`; `updated_at <> p_expected_updated_at` → `WF001` ("the draft changed after it was checked"). Inserts version n+1 with `definition = draft` and `needs`, then sets `current_version_id`, `trigger_kinds = array(select t ->> 'kind' from jsonb_array_elements(draft -> 'triggers') t)`, `next_fire_at = private.next_fire(<the schedule trigger's params>, ...)` when one trigger is `schedule`, else null. Returns n+1. The server action validates the draft first (Task 13); the executor re-validates every version and fails closed (Task 9), so an owner who calls the RPC directly with a bad draft only fails their own runs.
  - `public.workflow_set_enabled(p_workflow_id bigint, p_enabled boolean) returns void`: owner or admin. No current version → `WF003`; switching on a workflow with `deleted_at` set → `WF007` (restore it first, Task 78). Off: every `active` run of the workflow becomes `paused` with `error_code 'WORKFLOW_OFF'` and an event. On: those runs return to `active` with `next_run_at = now()`.
  - `public.workflow_restore_version(p_workflow_id bigint, p_version int) returns void`: any member with access; copies that version's definition into `draft`.
  - `public.workflow_move_runs(p_workflow_id bigint, p_apply boolean) returns int`: owner or admin. Counts runs (`active`, `paused`, `failed`) on older versions whose `node_id` exists in the current version (`jsonb_path_exists(definition, '$.**.id ? (@ == $n)', jsonb_build_object('n', node_id))`); with `p_apply` moves them and writes a `moved` event each.
  - `public.enrollment_retry(p_ids bigint[]) returns int`, `public.enrollment_skip(p_ids bigint[]) returns int`, `public.enrollment_remove(p_ids bigint[]) returns int`: each acts only on runs of clients in `admin_client_ids()` (others are ignored, so staff get 0). Retry: `failed` or `paused` (not `WORKFLOW_OFF`) → `active`, `attempt 0`, `first_failed_at null`, `error_code null`, `visit_no + 1` (a new step key: "Send again" is a deliberate new visit, spec §4.5), `next_run_at now()`, event `retried`. Skip: same, plus `wait = '{"skip": true}'`; the executor then advances past the node with event `skipped`. Remove: `exited`, `error_code 'REMOVED'`, `ended_at now()`, event `removed`; history stays. All events carry `actor_user_id = auth.uid()`.
  - `public.enrollment_start_manual(p_workflow_id bigint, p_contact_id bigint) returns bigint`: any member with access (an owner already switched the workflow on); the workflow must be on with `'manual' = any(trigger_kinds)`, else `WF004`. Inserts a `manual` automation event (source `user`, external id `gen_random_uuid()`, payload `{"match": {"workflow_id": <id>}, "actor": auth.uid()}`) for the contact and returns its id; the tick starts the run in that workflow only and records the actor as `started_by` (Task 6).

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/workflow_functions.test.sql` (guard block; agency 1 with M, D, S assigned to A, S0 with no assignment; client A in Chicago; workflow `w` with a valid draft; runs `r1` active at node `n_keep01` and `r2` active at `n_gone01`, both on version 1).

```sql
-- S, aal2
select throws_ok($$select workflow_publish((select w from fx), (select updated_at from workflows where id = (select w from fx)), '{}')$$, 'CR007', null, 'staff cannot publish');
select throws_ok($$select workflow_set_enabled((select w from fx), true)$$, 'CR007', null, 'staff cannot switch a workflow on');
-- S0, aal2
select throws_ok($$select workflow_restore_version((select w from fx), 1)$$, '42501', null, 'staff not assigned to the client reach nothing');
select is(enrollment_retry(array[(select r1 from fx)]), 0, 'staff retry changes nothing');
-- S, aal2 (assigned to A; EF26)
select lives_ok($$select workflow_restore_version((select w from fx), 1)$$, 'staff can restore a version into the draft');
-- D, aal2
select throws_ok($$select workflow_set_enabled((select w from fx), true)$$, 'WF003', null, 'a workflow with no version cannot be switched on');
select is(workflow_publish((select w from fx), (select updated_at from workflows where id = (select w from fx)), array['email_provider']), 1, 'the first publish makes version 1');
select throws_ok($$select workflow_publish((select w from fx), '2000-01-01', '{}')$$, 'WF001', null, 'a draft changed since it was checked is not published');
select is((select definition from workflow_versions where workflow_id = (select w from fx) and version = 1), (select draft from workflows where id = (select w from fx)), 'the version is the draft as it was');
select throws_ok($$update workflow_versions set definition = '{}'$$, '42501', null, 'versions are immutable');
select lives_ok($$select workflow_set_enabled((select w from fx), true)$$, 'an admin switches it on');
select is((select action || ':' || object_id from audit_log order by id desc limit 1), 'workflow.enabled:' || (select w from fx), 'switching on is audited');   -- superuser read
select lives_ok($$select workflow_set_enabled((select w from fx), false)$$, 'and off');
select is((select array_agg(distinct status || ':' || error_code) from enrollments where workflow_id = (select w from fx)), array['paused:WORKFLOW_OFF'], 'switching off pauses its active runs');
-- (switch on again)
select is((select array_agg(distinct status) from enrollments where workflow_id = (select w from fx)), array['active'], 'switching on resumes them');
-- (a version 2 without n_gone01 is published)
select is(workflow_move_runs((select w from fx), false), 1, 'the preview counts only runs at a step that still exists');
select is(workflow_move_runs((select w from fx), true), 1, 'moving applies to the same runs');
select is((select count(*) from enrollment_events where kind = 'moved'), 1::bigint, 'each moved run gets an event');
-- (r1 failed with error_code 'WEBHOOK_HTTP_500', visit_no 4)
select is(enrollment_retry(array[(select r1 from fx)]), 1, 'an admin retries a failed run');
select is((select row(status, visit_no, error_code, attempt)::text from enrollments where id = (select r1 from fx)), '(active,5,,0)', 'a retry is a new visit with the error cleared');
select is(enrollment_remove(array[(select r2 from fx)]), 1, 'an admin removes a run');
select is((select status || ':' || error_code from enrollments where id = (select r2 from fx)), 'exited:REMOVED', 'a removed run ends as exited');
select isnt_empty($$select 1 from enrollment_events where enrollment_id = (select r2 from fx)$$, 'its history stays');
-- S again: manual start
select throws_ok($$select enrollment_start_manual((select w from fx), (select k from fx))$$, 'WF004', null, 'a manual start needs a workflow that is on with a manual trigger');
-- (superuser sets deleted_at on workflow wdel, which has a version) D:
select throws_ok($$select workflow_set_enabled((select wdel from fx), true)$$, 'WF007', null, 'a deleted workflow cannot be switched on');
-- recurring times (Task 74)
select is(private.next_fire('{"weekdays": [2], "at": "09:00"}', 'America/Chicago', '2026-10-14 15:00Z'), '2026-10-20 14:00:00+00', 'weekdays: from a Wednesday, the next Tuesday 09:00 local');
select is(private.next_fire('{"month_days": [15], "at": "09:00"}', 'America/Chicago', '2026-10-15 15:00Z'), '2026-11-15 15:00:00+00', 'month days: after 09:00 on the 15th, the 15th of next month (CST)');
select is(private.next_fire('{"weekdays": [1], "at": "09:00"}', 'America/Chicago', '2026-03-07 15:00Z'), '2026-03-09 14:00:00+00', 'weekdays across spring-forward keep 09:00 local');
select ok(not has_function_privilege('authenticated', 'public.engine_next_fire(jsonb,text,timestamptz)', 'execute'), 'engine_next_fire is for the service role only');
-- catalog
select is((select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('workflow_publish','workflow_set_enabled','workflow_restore_version','workflow_move_runs','enrollment_retry','enrollment_skip','enrollment_remove','enrollment_start_manual') and prosecdef and proconfig @> array['search_path=""'] and has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')), 8::bigint, 'the eight functions are definers callable by authenticated only');
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL (functions missing).
- [ ] **Step 3: Implement** the migration.
- [ ] **Step 4: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_workflow_functions.sql supabase/tests/workflow_functions.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): publish, switch, restore, move runs, retry, skip, remove and manual start"`.

---

