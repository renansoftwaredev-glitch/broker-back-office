### Task 7: Step functions: apply, hold, stop, begin, finish

**Files:**
- Create: `supabase/migrations/<stamp>_engine_steps.sql`, `supabase/tests/engine_steps.test.sql`
- Modify: `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 3, 5, 6; `public.move_opportunity` semantics (ruling 20); `tasks_checklist_once` and `CHECKLIST_CONFLICT`.
- Produces (SQL, service_role only; every function takes `p_client_id` first so `scopedDb.rpc` can call it, and refuses a run of another client; each is `security definer`, EF12):
  - Common lease check: the run row `for update`, `client_id = p_client_id`, `status = 'active'`, `locked_until = p_lock`, and for step calls `node_id = p_node_id and visit_no = p_visit_no`; otherwise return `{"applied": false, "reason": "STALE"}` and change nothing (spec §4.2: every write is guarded by the claimed lease).
  - Visit guard: `visit_no >= 500` [A] → the run becomes `paused` with `LOOP_NODE_VISITS`, event `paused`, return `{"applied": false, "reason": "LOOP_NODE_VISITS"}`.
  - `public.engine_apply(p_client_id, p_enrollment_id, p_lock timestamptz, p_node_id text, p_visit_no int, p_effect jsonb, p_next jsonb) returns jsonb`. In one transaction: lease and visit checks; `insert into step_runs (… status 'done') on conflict (enrollment_id, node_id, visit_no) do nothing` (a conflict means the step already happened: skip the effect, still advance); `set_config('engine.enrollment_id', id, true)`; apply **one** effect from the fixed list, always inside `p_client_id`:

    | `p_effect.kind` | fields | does |
    |---|---|---|
    | `none` | | control nodes, skips |
    | `tag_add`, `tag_remove` | `tag` | on the run's contact (array union / remove; ≤ 50 tags) |
    | `field_set` | `object` (`contact`/`opportunity`), `key`, `value` | `custom = custom || {key: value}` on the run's record |
    | `task_create` | `title`, `due_at`, `assignee_user_id?`, `engine_key?`, `opportunity_id?` | insert task (on conflict of `engine_key` do nothing) |
    | `note_add` | `text` | activity `note` |
    | `checklist_add` | `rows` (from `checklistTasks`) | insert `on conflict (opportunity_id, checklist_stage_id, checklist_item) do nothing`; a stage with no checklist sends no rows and adds nothing |
    | `stage_move` | `pipeline_key`, `stage_key` | resolve the stage in the deal's pipeline by keys; the `move_opportunity` updates (stage, status, `closed_at`, `stage_change` activity); F's `funding_won_guard` refuses a move to a won stage of a `business_funding` or `personal_funding` pipeline with `CR024` (Mark funded closes those deals); the pipelines upgrade later reroutes automated moves through its move function and skips archived pipelines (EN8), and this task builds against today's stage update |
    | `deal_create` | `pipeline_key?`, `stage_key?`, `name`, `value_cents` | insert opportunity on the run's contact; without keys, the client's first pipeline (lowest position) and its first open stage |
    | `owner_assign` | `user_id` | the run's contact (or deal, for a deal subject); only a member who reaches the client: an owner or admin of its agency, or staff with a `client_assignments` row for it (else `EN001`); the check is `p_client_id in (select private.client_ids_of(<user_id>))`, the function Team & roles already uses (EF6) |
    | `run_start` | `workflow_id` | a `manual` automation event for the run's contact naming that workflow of the client (`payload.match.workflow_id`), source `engine`, external id = the step key, `caused_by_enrollment_id` = this run; matching then applies the target's re-entry rule and the loop guards (Tasks 6, 76) |
    | `runs_exit` | `workflow_ids` (bigint[]) or `all_others: true` | the contact's live runs (`active`, `paused`, `failed`; not test) in those workflows of the client, or in every other workflow, become `exited` with `REMOVED_BY_WORKFLOW`, `ended_at`, and a `removed` event with detail `{"by_workflow": <this run's workflow id>}` (Task 76) |

    An effect the database refuses (`23503`, `23514`, `EN001`, or F's `CR020` sensitive number, `CR021` attested figures, `CR024` funding deal to won, `CR033` funded figures) raises out of `engine_apply`, so nothing of the step is written, and the executor fails the step with that code (Task 9; EF6). Otherwise it writes event `step_done` (`detail` = effect kind and ids only), and advances by `p_next`: `{ "node_id": string | null, "next_run_at"?: ts, "wait"?: jsonb, "goto"?: { "node": id, "count": int }, "vars"?: jsonb }`. `node_id null` → `completed`, `ended_at`, event `completed`, and when `reentry_pending` a new run for the same subject starts now. Otherwise `node_id`, `visit_no + 1`, `attempt 0`, `first_failed_at null`, `locked_until null`, `next_run_at` (default now), `wait` (default `{}`), `goto_counts` and `vars` merged.
  - `public.engine_hold(p_client_id, p_enrollment_id, p_lock, p_until timestamptz, p_reason text, p_detail jsonb, p_attempt int, p_quiet boolean default false) returns boolean`: same node and visit; `next_run_at = p_until`, `attempt = p_attempt`, `first_failed_at = coalesce(first_failed_at, now())` for failure reasons (`TRANSIENT`, `CONNECTION_INVALID`, `GATE_ERROR`), `locked_until null`, event `held` with the reason, except when `p_quiet` (Task 74's hourly condition re-checks write no history row).
  - `public.engine_stop(p_client_id, p_enrollment_id, p_lock, p_status text, p_reason text, p_detail jsonb) returns boolean`: `p_status in ('failed','paused','exited','completed')`; `ended_at` for `exited` and `completed` (and the queued re-entry start); event of the same kind.
  - `public.engine_begin(p_client_id, p_enrollment_id, p_lock, p_node_id, p_visit_no, p_provider text, p_send jsonb) returns jsonb`. Lease and visit checks. If a step run exists for the key: return `{"existing": status, "step_run_id", "message_id"}` (the executor applies the lost-outcome table; it never makes a second message). For a customer message (`p_send = { channel, purpose, kind?, content_class?, send_anyway?, subject?, body }`): take `pg_advisory_xact_lock(hashtextextended('send:' || contact_id, 0))`, call `private.send_gate` (with `content_class`, null when absent); not `send` → return `{"go": false, …decision}` with no step run and no message. Otherwise insert the step run `started` (and for a send the `messages` row `sending` with the rendered body) and return `{"go": true, "step_run_id", "message_id", "first_sms"}`.
  - `public.engine_finish(p_client_id, p_enrollment_id, p_lock, p_step_run_id bigint, p_status text, p_provider_ref text, p_error_code text, p_next jsonb) returns boolean`: `p_status in ('done','failed','unknown')`. Updates the step run; for a message sets `sent` / `failed` / `unknown` / `demo` (`p_provider_ref = 'demo'`), `provider_id`, `sent_at`, and on `sent`/`demo` inserts an `activities` row (type `sms` or `email`, body `{"message_id": id}`: the timeline joins the message, the body is not copied). Event `step_done` / `step_failed` / `step_unknown`; then advances by `p_next` as `engine_apply` does (`unknown` advances: the run continues, spec §4.3).
  - `public.engine_connection_restored(p_client_id bigint, p_provider text) returns int`: runs `active` held with `CONNECTION_INVALID` whose `wait->>'provider' = p_provider` get `next_run_at = now()`.

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/engine_steps.test.sql` (guard block; clients A and C; contact `k` of A with email consent; deal `d` of A at `sales/new`; deal `dc` of C; run `r` of A at `n_step01` visit 3, leased by `pg_temp.lease(r)` which returns the lock).

```sql
select is((engine_apply((select a from fx), (select r from fx), '2000-01-01', 'n_step01', 3, '{"kind":"tag_add","tag":"vip"}', '{"node_id":"n_step02"}') ->> 'reason'), 'STALE', 'engine_apply with a stale lock changes nothing');
select is((engine_apply((select a from fx), (select r from fx), pg_temp.lease((select r from fx)), 'n_step01', 3, '{"kind":"tag_add","tag":"vip"}', '{"node_id":"n_step02"}') ->> 'applied'), 'true', 'the first apply adds the tag');
-- the same key again (lease re-taken, run reset to n_step01 visit 3 by superuser)
select is((select array_length(tags, 1) from contacts where id = (select k from fx)), 1, 'a second engine_apply of the same visit changes nothing');
select is((select row(node_id, visit_no)::text from enrollments where id = (select r from fx)), '(n_step02,4)', 'apply advances to the next node and visit');
select lives_ok($$select engine_apply(... '{"kind":"stage_move","pipeline_key":"sales","stage_key":"won"}' ...)$$, 'a stage move by keys');
select is((select status from opportunities where id = (select d from fx)), 'won', 'moving to the won stage closes the deal as move_opportunity does');
select throws_ok($$select engine_apply(... '{"kind":"task_create","title":"x","opportunity_id":' || (select dc from fx) || '}' ...)$$, '23503', null, 'an effect naming another client''s record is refused (23503)');
select throws_ok($$select engine_apply(... '{"kind":"owner_assign","user_id":"33333333-3333-3333-3333-333333333333"}' ...)$$, 'EN001', null, 'an owner who is not a member is refused');
select throws_ok($$select engine_apply(... '{"kind":"owner_assign","user_id":"<S0>"}' ...)$$, 'EN001', null, 'staff not assigned to the client cannot become the owner');
select throws_ok($$select engine_apply(... '{"kind":"stage_move","pipeline_key":"business_funding","stage_key":"funded"}' ...)$$, 'CR024', null, 'a stage move to won on a funding pipeline is refused with CR024 and changes nothing');   -- client FD on pack funding, its deal in business_funding (EF6)
select is((select caused_by_enrollment_id from private.automation_events where kind = 'contact.tag_added' order by id desc limit 1), (select r from fx), 'a step''s own writes carry its run id');
-- visit_no set to 500
select is((engine_apply(... visit 500 ...) ->> 'reason'), 'LOOP_NODE_VISITS', 'the 501st node visit pauses the run');
select is((select enabled from workflows where id = (select w from fx)), true, 'the workflow stays on');
select is((select goto_counts from enrollments where id = (select r2 from fx)), '{"n_goto01": 2}', 'go_to counts are kept per node');
select is((select count(*) from enrollments where workflow_id = (select wq from fx) and status = 'active'), 1::bigint, 'completing a run with a queued re-entry starts the next run');
-- sends
select is((engine_begin((select a from fx), (select s from fx), pg_temp.lease((select s from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"marketing","body":"Hi"}') ->> 'reason'), 'NO_CONSENT', 'engine_begin for a send runs the gate');
select is((select count(*) from messages) + (select count(*) from step_runs where enrollment_id = (select s from fx)), 0::bigint, 'a blocked send inserts no step run and no message');
select is((engine_begin(... transactional ...) ->> 'go'), 'true', 'a send that passes the gate begins');
select is((engine_begin(... same key ...) ->> 'existing'), 'started', 'engine_begin of a started visit reports it, never a second message');
select is((select count(*) from messages where enrollment_id = (select s from fx)), 1::bigint, 'still one message');
select lives_ok($$select engine_finish(... 'unknown', null, 'GMAIL_TIMEOUT', '{"node_id":"n_next01"}')$$, 'a lost outcome is finished as unknown');
select is((select status from messages where enrollment_id = (select s from fx)), 'unknown', 'the message is unknown and the run moved on');
select is((select count(*) from enrollment_events where detail ?| array['body', 'subject', 'text', 'phone', 'email']), 0::bigint, 'run history holds no message body or contact data');
select is((engine_hold(... 'RATE_LIMIT', '{}', 2) and (select attempt from enrollments where id = (select s2 from fx)) = 2), true, 'a rate-limit hold keeps the attempt the caller passes');
select is((select count(*) from enrollment_events where enrollment_id = (select s3 from fx) and kind = 'held'), 0::bigint, 'a quiet hold writes no history row');   -- engine_hold(... 'CONDITION_WAIT', '{}', 0, true)
-- run_start and runs_exit (Task 76): run r3 of workflow w for contact k; k also has a live run ro in workflow wo
select is((select count(*) from private.automation_events where kind = 'manual' and source = 'engine' and (payload #>> '{match,workflow_id}')::bigint = (select wo from fx)), 1::bigint, 'run_start queues one manual start for the named workflow, once per step key');   -- applied twice with the same key
select is((select status || ':' || error_code from enrollments where id = (select ro from fx)), 'exited:REMOVED_BY_WORKFLOW', 'runs_exit ends the contact''s run in the other workflow');
select is((select detail ->> 'by_workflow' from enrollment_events where enrollment_id = (select ro from fx) and kind = 'removed'), (select w from fx)::text, 'and its history says which workflow removed it');
select is(engine_connection_restored((select a from fx), 'google'), 1, 'reconnecting wakes runs held for that connection');
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration.
- [ ] **Step 4: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_engine_steps.sql supabase/tests/engine_steps.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): idempotent step functions with lease guard, send gate on begin, loop guard on visits"`.

---

