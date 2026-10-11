### Task 6: Event capture, matching, schedules and the claim

**Files:**
- Create: `supabase/migrations/<stamp>_engine_events.sql`, `supabase/tests/engine_events.test.sql`
- Modify: `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 3–5 (`messaging_settings.paused_reason`); `public.contacts_in_segment(bigint, jsonb)`; `public.import_contacts` as in `20261008143421_contacts_imported_at.sql`.
- Produces (SQL; service-role functions revoke from `public, anon, authenticated` and grant to `service_role`; each is `security definer` with `search_path = ''`, because it reads `private.automation_events` or calls `contacts_in_segment`, which the service role cannot, EF12):
  - `private.engine_emit(p_client_id, p_kind, p_subject_type, p_subject_id, p_contact_id, p_payload jsonb) returns void`: inserts into `private.automation_events` (source `db`, external id `gen_random_uuid()::text`, `caused_by_enrollment_id = nullif(current_setting('engine.enrollment_id', true), '')::bigint`). It does nothing when `current_setting('engine.bulk', true) = 'on'`.
  - Row triggers (after): contacts insert with `imported_at is null` → `contact.created`; contacts update of `tags` → one `contact.tag_added` / `contact.tag_removed` per tag; opportunities insert and update of `stage_id` → `opportunity.stage_entered` with `payload.match = {pipeline_key, stage_key, stage_kind}` (keys and the stage's kind, never names: a shared template can say "any won stage"); tasks update of `done_at` from null → `task.completed`. Every event carries `payload.match` (the keys a trigger's params are compared with).
  - `public.import_contacts(...)` replaced with `create or replace`: the body copied exactly from the newest definition (`20261008143421_contacts_imported_at.sql` at `1bebacf`; check again when the task runs, EF17), the only change a first statement `perform set_config('engine.bulk', 'on', true);`. A CSV or GHL import of 5,000 rows starts no runs.
  - `public.engine_event_add(p_client_id bigint, p_kind text, p_source text, p_external_id text, p_subject_type text, p_subject_id bigint, p_contact_id bigint, p_payload jsonb) returns bigint`: insert … `on conflict (client_id, source, external_id) do nothing`; returns the id, or null for a duplicate.
  - `public.engine_contact_matches(p_client_id bigint, p_contact_id bigint, p_filter jsonb) returns boolean`: `exists (select 1 from public.contacts_in_segment(p_client_id, p_filter) c where c.id = p_contact_id)`; ponytail: scans the segment; add a single-contact predicate when a client passes 10,000 contacts.
  - `public.engine_match_events(p_limit int) returns setof bigint` (new run ids). Claims unprocessed events `order by id for update skip locked limit p_limit`, and for each:
    0. Only events whose `not_before` is null or past are claimed (a bulk add's later batches wait, Task 77). ponytail: waiting batch events are skipped by the scan; give them their own index if one client queues more than 100,000.
    1. Resume: active runs of the same client and contact (or subject) whose `wait->>'event' = kind`, or whose version's `definition->'goals'` names the kind → `wait = wait || {"fired": kind, "event_id": id}`, `next_run_at = now()`. A `message.replied` event and `settings.stop_on_reply` → `wait.stop = 'REPLIED'`. Any event for a contact also sets `next_run_at = now()` on that contact's active runs whose `wait ? 'conditions'` (Task 74's condition wait re-checks at once).
    2. Start: enabled workflows of the client with `kind = any(trigger_kinds)`. Their current version's triggers of that kind are tried in order; the first whose `params <@ payload.match` (jsonb containment; empty params match any) and whose `filter` (if any) passes `engine_contact_matches` starts one run, so one event starts at most one run per workflow. A `manual` event starts only the workflow its `payload.match.workflow_id` names (manual triggers have empty params, so containment alone would start every manual workflow of the client). Then the guards, each writing an event with `reason_code` when it refuses:
       - self-trigger: the event's `caused_by_enrollment_id` is a run of this workflow → no start, and that run becomes `paused` with `SELF_TRIGGER` (spec §4.6).
       - runs per (workflow, contact): ≥ 10 started in 24 h [A] → no start, workflow-level event `blocked` / `RUNS_PER_DAY` (enrollment id null).
       - re-entry: `never` → any earlier run of (workflow, subject) refuses; `after_end` → a live run refuses (the unique index); `queue` → a live run gets `reentry_pending = true` (one pending start).
       - Insert the run at `firstNodeId` (`definition #>> '{nodes,0,id}'`), `visit_no 1`, `next_run_at now()`, `caused_by_event_id`, `trigger_id` (the trigger that matched), `started_by = (payload ->> 'actor')::uuid`, `job_id = (payload ->> 'job_id')::bigint`, `vars = coalesce(payload->'vars', '{}')` (ids and short values an event carries for `{{event.<name>}}`), event `started`.
    3. `processed_at = now()`, `payload = jsonb_build_object('match', payload->'match')` (spec §4.7: payloads cleared once processed).
  - `public.engine_fire_schedules(p_limit int) returns setof bigint`: enabled workflows with `'schedule' = any(trigger_kinds)` and `next_fire_at <= now()` (`for update skip locked`); start a `client`-subject run (with the schedule trigger's `trigger_id`) unless one is live; set `next_fire_at = private.next_fire(...)`.
  - `public.engine_claim(p_limit int) returns setof public.enrollments`: candidates `status = 'active' and next_run_at <= now() and (locked_until is null or locked_until < now())` whose client is not paused (no `messaging_settings` row, or `paused_reason is null`; GHL row O16: events still start runs and schedules still fire while paused, and nothing runs until the pause is lifted, so every run resumes at the node it reached, with its gates checked again) ordered by `next_run_at`, `for update skip locked limit p_limit * 4`; then, in a loop, at most one per `coalesce(contact_id, -id)` up to `p_limit`, each set `locked_until = now() + interval '120 seconds'` [A]; returns the claimed rows (`DISTINCT ON` cannot be combined with `FOR UPDATE`).

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/engine_events.test.sql` (guard block; client A Chicago; pipeline `sales` with stages `new`, `won`; enabled published workflows: `wc` on `contact.created`, `wt` on `contact.tag_added` `{tag: "vip"}` with reentry `after_end`, `wn` on tag `new` with reentry `never`, `wd` (daily 07:00), `w2` with triggers `t_lead01` `lead.received`, `t_hot001` tag `{tag: "hot"}` and `t_tag001` tag `{}` (in that order), `m1` and `m2` each with a `manual` trigger; `fx` holds ids; `pg_temp.match()` runs `engine_match_events(100)` and returns the count; `pg_temp.events_from(sql)` runs the statement and returns how many `automation_events` rows it added).

```sql
select is((select count(*) from private.automation_events where kind = 'contact.created'), 1::bigint, 'an inserted contact emits contact.created');
select is((select count(*) from private.automation_events where kind = 'contact.created' and contact_id = (select imported from fx)), 0::bigint, 'an imported contact does not');
select is(pg_temp.events_from($$select set_config('engine.bulk', 'on', true); update contacts set tags = tags || '{bulk}' where id = (select k from fx)$$), 0, 'a tag change made with engine.bulk on emits nothing');   -- GHL row A18: the parity bulk runs set it
select is((select array_agg(kind || ':' || (payload #>> '{match,tag}') order by kind) from private.automation_events where contact_id = (select k from fx) and kind like 'contact.tag%'), array['contact.tag_added:vip', 'contact.tag_removed:old'], 'adding and removing tags emits one event per tag');
select is((select payload -> 'match' from private.automation_events where kind = 'opportunity.stage_entered' order by id desc limit 1), '{"pipeline_key": "sales", "stage_key": "won", "stage_kind": "won"}', 'a stage move emits the pipeline and stage keys and kind, not names');
select is((select count(*) from private.automation_events where kind = 'task.completed'), 1::bigint, 'a task marked done emits task.completed once');
select is((select caused_by_enrollment_id from private.automation_events where external_id = (select caused from fx)), (select r from fx), 'a write made inside a run carries caused_by_enrollment_id');
select is(pg_temp.match(), 2, 'matching enabled workflows start one run each');
select is((select node_id || ':' || visit_no from enrollments where workflow_id = (select wc from fx)), 'n_first1:1', 'a run starts at its first node');
select is((select count(*) from enrollments where workflow_id = (select wt from fx)), 1::bigint, 'trigger params match by containment: the vip workflow ignores other tags');
-- filter {all:[{field:"source",op:"eq",value:"Google"}]} on wc; a contact with source Referral
select is((select count(*) from enrollments where contact_id = (select referral from fx)), 0::bigint, 'a filter the contact fails starts nothing');
select is((select count(*) from enrollments where workflow_id = (select off from fx)), 0::bigint, 'a disabled or unpublished workflow starts nothing');
-- several triggers (B1), after the checks above: a lead.received event for contact c1, contact c2 tagged hot, then pg_temp.match()
select is((select array_agg(trigger_id order by contact_id) from enrollments where workflow_id = (select w2 from fx)), array['t_lead01', 't_hot001'], 'a workflow with two triggers starts on either and records which one');
select is((select count(*) from enrollments where workflow_id = (select w2 from fx) and contact_id = (select c2 from fx)), 1::bigint, 'when two triggers of one workflow match one event, the first in order starts one run');
-- enrollment_start_manual(m1, k) as S
select is((select array_agg(workflow_id) from enrollments where workflow_id in ((select m1 from fx), (select m2 from fx))), array[(select m1 from fx)], 'a manual start starts only the workflow it names');
select is((select started_by from enrollments where workflow_id = (select m1 from fx)), '44444444-4444-4444-4444-444444444444'::uuid, 'and records who started it');
-- a manual event for m2 with not_before = now() + 1 hour
select is((select count(*) from enrollments where workflow_id = (select m2 from fx)), 0::bigint, 'an event whose not_before is in the future is not matched yet');
-- reentry cases
select is((select count(*) from enrollments where workflow_id = (select wn from fx)), 1::bigint, 'reentry never: a later event after the run ended starts nothing');
select is((select count(*) from enrollments where workflow_id = (select wt from fx) and status = 'active'), 1::bigint, 'reentry after_end: no second live run');
select is((select reentry_pending from enrollments where workflow_id = (select wq from fx)), true, 'reentry queue keeps one pending start');
-- loop guards
select is((select status || ':' || error_code from enrollments where id = (select r from fx)), 'paused:SELF_TRIGGER', 'an event caused by a run of W never starts W again, and that run pauses');
select is((select reason_code from enrollment_events where kind = 'blocked' order by id desc limit 1), 'RUNS_PER_DAY', 'the 11th run for one contact in 24 h is refused with RUNS_PER_DAY');
-- resume and goals
select is((select wait ->> 'fired' from enrollments where id = (select waiting from fx)), 'message.replied', 'a reply event resumes a run waiting for a reply');
select is((select next_run_at <= now() from enrollments where id = (select goal_run from fx)), true, 'a goal event pulls a run forward');
select is((select next_run_at <= now() from enrollments where id = (select cond_run from fx)), true, 'any event for the contact wakes a run waiting on conditions');   -- cond_run: wait {"conditions": true}, next_run_at in an hour
select is((select payload from private.automation_events where id = (select hook_event from fx)), '{"match": {"endpoint_id": 7}}', 'a processed event keeps only its match keys');
-- schedules
select is((select next_fire_at from workflows where id = (select wd from fx)), ('2026-10-15'::date + time '07:00') at time zone 'America/Chicago', 'a daily schedule fires once and sets next_fire_at to tomorrow 07:00 local');
select is(private.next_fire('{"daily_at": "07:00"}', 'America/Chicago', '2026-10-31 13:00Z'), '2026-11-01 13:00:00+00', 'across fall-back, 07:00 local is still 07:00');
-- claim
select is((select count(*) from engine_claim(25)), 2::bigint, 'engine_claim takes one run per contact');
select is((select count(*) from engine_claim(25)), 0::bigint, 'a leased run is not claimed again');
select ok((select locked_until between now() + interval '119 seconds' and now() + interval '121 seconds' from enrollments where locked_until is not null limit 1), 'the lease is 120 seconds');
-- client P: messaging_settings.paused_reason = 'Owner on holiday'; one due run, one new contact.created event
select is((select count(*) from engine_claim(25) where client_id = (select p from fx)), 0::bigint, 'a paused client''s due runs are not claimed');
select is((select count(*) from enrollments where client_id = (select p from fx) and status = 'active'), 2::bigint, 'events still start runs while paused, and nothing runs until resume');
-- paused_reason = null
select is((select count(*) from engine_claim(25) where client_id = (select p from fx)), 2::bigint, 'after resume both runs are claimed');
select is((select count(*) from pg_proc where proname in ('engine_event_add','engine_match_events','engine_fire_schedules','engine_claim','engine_contact_matches') and has_function_privilege('authenticated', oid, 'execute')), 0::bigint, 'engine functions are for the service role only');
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration.
- [ ] **Step 4: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck && npm run test:int -- tests/integration/worker.test.ts`. Expected: PASS (the import change keeps the GHL import green).
- [ ] **Step 5: Commit** `git add supabase/migrations/*_engine_events.sql supabase/tests/engine_events.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): event capture, trigger matching, loop guards on start, schedules and the claim"`.

---

