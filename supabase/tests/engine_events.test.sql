begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(95);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Event capture, matching, schedules and the claim (Task 6). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1, S = staff of agency 1 assigned to A. Clients A and P (agency 1, America/Chicago, back-dated one day).
-- A has pipeline sales (stages new, won). Its enabled published workflows: wc (contact.created, filter source = Google), wt (tag vip,
-- after_end), wn (tag new, never), wq (tag queue, queue), ws (tag self), wd (daily 07:00, due), m1, m2, m3, wr (manual), wg (goal
-- payment.received, stop on reply) and wg2; off (disabled), nover (on, never published), wbadf (a filter on a field that does not
-- exist), wbadid (kind probe.bad, a trigger id the runs table refuses), wgood (probe.good), wd4 (daily 08:00, due later). w2, wwon
-- and wother are made later, so the first events cannot start them. P has wp (contact.created). Z (agency 1) has wz (daily, due later).
-- Every node list is n_first1 (add a tag) then n_second (exit).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.n, 'America/Chicago', now() - interval '1 day' from agencies a cross join (values ('A'), ('P'), ('Z')) v (n);
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

-- fixture contacts start nothing: engine.bulk is on while they are made, as an import or a bulk run sets it
set local engine.bulk = on;
insert into contacts (client_id, first_name, tags)  -- ids in this order
  select c.id, v.n, v.t::text[]
  from unnest(array['A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'P'],
              array['k', 'j', 'c1', 'c2', 'c3', 'n1', 'q1', 'x', 'x1', 'x2', 'x3', 'cl1', 'cl2', 'p1'],
              array['{old}', '{}', '{}', '{}', '{}', '{}', '{}', '{}', '{}', '{}', '{}', '{}', '{}', '{}']) with ordinality v (c, n, t, i)
  join clients c on c.name = v.c
  order by v.i;
set local engine.bulk = off;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind from pipelines p cross join (values ('new', 'New', 0, 'open'), ('won', 'Won', 1, 'won')) v (k, n, pos, kind);

create function pg_temp.def(p_triggers jsonb, p_settings jsonb default '{}', p_goals jsonb default '[]') returns jsonb
language sql as $$
  select jsonb_build_object('schema', 1, 'triggers', p_triggers, 'settings', p_settings, 'goals', p_goals,
                            'nodes', '[{"id": "n_first1", "type": "action", "kind": "add_tag", "params": {"tag": "done"}},
                                       {"id": "n_second", "type": "exit"}]'::jsonb);
$$;
-- a published workflow (version 1), on unless p_enabled is false
create function pg_temp.wf(p_client text, p_name text, p_def jsonb, p_enabled boolean default true) returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = p_client);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, p_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, p_def) returning id into v_v;
  update workflows
  set current_version_id = v_v, enabled = p_enabled, trigger_kinds = array(select t ->> 'kind' from jsonb_array_elements(p_def -> 'triggers') t)
  where id = v_w;
  return v_w;
end $$;
create function pg_temp.match() returns int language sql as $$ select count(*)::int from public.engine_match_events(100) $$;
create function pg_temp.events_from(p_sql text) returns int language plpgsql as $$
declare
  v_before bigint := (select count(*) from private.automation_events);
begin
  execute p_sql;
  return ((select count(*) from private.automation_events) - v_before)::int;
end $$;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'P') as p,
  (select id from contacts where first_name = 'k') as k,
  (select id from contacts where first_name = 'j') as j,
  (select id from contacts where first_name = 'c1') as c1,
  (select id from contacts where first_name = 'c2') as c2,
  (select id from contacts where first_name = 'c3') as c3,
  (select id from contacts where first_name = 'n1') as n1,
  (select id from contacts where first_name = 'q1') as q1,
  (select id from contacts where first_name = 'x') as x,
  (select id from contacts where first_name = 'x1') as x1,
  (select id from contacts where first_name = 'x2') as x2,
  (select id from contacts where first_name = 'x3') as x3,
  (select id from contacts where first_name = 'cl1') as cl1,
  (select id from contacts where first_name = 'cl2') as cl2,
  (select id from contacts where first_name = 'p1') as p1,
  pg_temp.wf('A', 'wc', pg_temp.def('[{"id": "t_created1", "kind": "contact.created", "params": {},
                                       "filter": {"all": [{"field": "source", "op": "eq", "value": "Google"}]}}]')) as wc,
  pg_temp.wf('A', 'wt', pg_temp.def('[{"id": "t_tagvip1", "kind": "contact.tag_added", "params": {"tag": "vip"}}]', '{"reentry": "after_end"}')) as wt,
  pg_temp.wf('A', 'wn', pg_temp.def('[{"id": "t_tagnew1", "kind": "contact.tag_added", "params": {"tag": "new"}}]', '{"reentry": "never"}')) as wn,
  pg_temp.wf('A', 'wq', pg_temp.def('[{"id": "t_tagque1", "kind": "contact.tag_added", "params": {"tag": "queue"}}]', '{"reentry": "queue"}')) as wq,
  pg_temp.wf('A', 'ws', pg_temp.def('[{"id": "t_tagself", "kind": "contact.tag_added", "params": {"tag": "self"}}]')) as ws,
  pg_temp.wf('A', 'wd', pg_temp.def('[{"id": "t_daily01", "kind": "schedule", "params": {"daily_at": "07:00"}}]', '{"subject": "client"}')) as wd,
  pg_temp.wf('A', 'm1', pg_temp.def('[{"id": "t_manual01", "kind": "manual", "params": {}}]')) as m1,
  pg_temp.wf('A', 'm2', pg_temp.def('[{"id": "t_manual01", "kind": "manual", "params": {}}]')) as m2,
  pg_temp.wf('A', 'm3', pg_temp.def('[{"id": "t_manual01", "kind": "manual", "params": {}}]')) as m3,
  pg_temp.wf('A', 'wr', pg_temp.def('[{"id": "t_manual01", "kind": "manual", "params": {}}]')) as wr,
  pg_temp.wf('A', 'wg', pg_temp.def('[{"id": "t_taggoal", "kind": "contact.tag_added", "params": {"tag": "goal"}}]', '{"stop_on_reply": true}',
                                    '[{"on": "payment.received", "then": {"exit": true}}]')) as wg,
  pg_temp.wf('A', 'wg2', pg_temp.def('[{"id": "t_taggoal", "kind": "contact.tag_added", "params": {"tag": "goal"}}]')) as wg2,
  pg_temp.wf('A', 'off', pg_temp.def('[{"id": "t_created1", "kind": "contact.created", "params": {}}]'), false) as off,
  pg_temp.wf('A', 'wbadf', pg_temp.def('[{"id": "t_created1", "kind": "contact.created", "params": {},
                                          "filter": {"all": [{"field": "custom.gone", "op": "eq", "value": "x"}]}}]')) as wbadf,
  pg_temp.wf('P', 'wp', pg_temp.def('[{"id": "t_created1", "kind": "contact.created", "params": {}}]')) as wp,
  pg_temp.wf('A', 'wbadid', pg_temp.def('[{"id": "bad", "kind": "probe.bad", "params": {}}]')) as wbadid,
  pg_temp.wf('A', 'wgood', pg_temp.def('[{"id": "t_good001", "kind": "probe.good", "params": {}}]')) as wgood,
  pg_temp.wf('A', 'wd4', pg_temp.def('[{"id": "t_daily04", "kind": "schedule", "params": {"daily_at": "08:00"}}]', '{"subject": "client"}')) as wd4,
  pg_temp.wf('Z', 'wz', pg_temp.def('[{"id": "t_daily0z", "kind": "schedule", "params": {"daily_at": "08:00"}}]', '{"subject": "client"}')) as wz,
  (select id from clients where name = 'Z') as z, null::bigint as pdeal,
  null::bigint as nover, null::bigint as w2, null::bigint as wwon, null::bigint as wother,
  null::bigint as g, null::bigint as imported, null::bigint as referral, null::bigint as p2, null::bigint as d, null::bigint as d2,
  null::bigint as r, null::text as caused, null::bigint as waiting, null::bigint as goal_run, null::bigint as cond_run,
  null::bigint as calm_run, null::bigint as hook_event, null::bigint as lead_event;
grant select on fx to authenticated, service_role;
-- on, but never published (only a direct write could do this; publishing sets the version first)
insert into workflows (client_id, name, draft, enabled, trigger_kinds)
  select a, 'nover', pg_temp.def('[{"id": "t_created1", "kind": "contact.created", "params": {}}]'), true, '{contact.created}' from fx;
update fx set nover = (select id from workflows where name = 'nover');
update workflows set next_fire_at = now() - interval '1 minute' where id = (select wd from fx);

-- ---------------------------------------------------------------- capture
insert into contacts (client_id, first_name, source) select a, 'g', 'Google' from fx;
update fx set g = (select id from contacts where first_name = 'g');
select is((select count(*) from private.automation_events where kind = 'contact.created'), 1::bigint, 'an inserted contact emits contact.created');
create temp table imported as select * from import_contacts((select a from fx), '[{"first_name": "imported", "email": "imported@example.test"}]');
set local engine.bulk = off;  -- import_contacts turned it on for the rest of this transaction
update fx set imported = (select contact_id from imported);
select is((select count(*) from private.automation_events where kind = 'contact.created' and contact_id = (select imported from fx)), 0::bigint, 'an imported contact does not');
select is(pg_temp.events_from($$select set_config('engine.bulk', 'on', true); update contacts set tags = tags || '{bulk}' where id = (select k from fx)$$), 0, 'a tag change made with engine.bulk on emits nothing');   -- GHL row A18: the parity bulk runs set it
set local engine.bulk = off;
update contacts set tags = '{bulk,vip}' where id = (select k from fx);
select is((select array_agg(kind || ':' || (payload #>> '{match,tag}') order by kind) from private.automation_events where contact_id = (select k from fx) and kind like 'contact.tag%'), array['contact.tag_added:vip', 'contact.tag_removed:old'], 'adding and removing tags emits one event per tag');
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select f.a, p.id, s.id, f.k, 'd' from fx f join pipelines p on p.client_id = f.a join pipeline_stages s on s.pipeline_id = p.id and s.key = 'new';
update fx set d = (select id from opportunities where name = 'd');
update opportunities set stage_id = (select id from pipeline_stages where key = 'won') where id = (select d from fx);
select is((select payload -> 'match' from private.automation_events where kind = 'opportunity.stage_entered' order by id desc limit 1), '{"pipeline_key": "sales", "stage_key": "won", "stage_kind": "won"}', 'a stage move emits the pipeline and stage keys and kind, not names');
insert into tasks (client_id, contact_id, opportunity_id, title) select a, k, d, 'Call back' from fx;
update tasks set done_at = now() where title = 'Call back';
update tasks set done_at = now() + interval '1 minute' where title = 'Call back';
select is((select count(*) from private.automation_events where kind = 'task.completed'), 1::bigint, 'a task marked done emits task.completed once');
select is((select subject_type || ':' || (subject_id = f.d) || ':' || (contact_id = f.k) from private.automation_events, fx f where kind = 'task.completed'),
  'opportunity:true:true', 'a task on a deal is about the deal and its contact');
-- r: a live run of ws for j; a write made while the engine runs r (engine.enrollment_id, Task 7) adds j's tag self
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id)
  select f.a, f.ws, w.current_version_id, f.j, 'contact', f.j, 'n_first1' from fx f join workflows w on w.id = f.ws;
update fx set r = (select id from enrollments where workflow_id = fx.ws);
do $$ begin perform set_config('engine.enrollment_id', (select r from fx)::text, true); end $$;
update contacts set tags = '{self}' where id = (select j from fx);
set local engine.enrollment_id = '';
update fx set caused = (select external_id from private.automation_events where contact_id = fx.j and kind = 'contact.tag_added');
select is((select caused_by_enrollment_id from private.automation_events where external_id = (select caused from fx)), (select r from fx), 'a write made inside a run carries caused_by_enrollment_id');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
insert into contacts (client_id, first_name) select a, 'member1' from fx;
reset role;  -- superuser read
select is((select count(*) from private.automation_events e join contacts c on c.id = e.contact_id where c.first_name = 'member1' and e.kind = 'contact.created'),
  1::bigint, 'a member''s write emits as well: the capture triggers are definers');
insert into contacts (client_id, first_name, source) select a, 'referral', 'Referral' from fx;
update fx set referral = (select id from contacts where first_name = 'referral');

-- ---------------------------------------------------------------- matching
select is(pg_temp.match(), 2, 'matching enabled workflows start one run each');
select is((select node_id || ':' || visit_no from enrollments where workflow_id = (select wc from fx)), 'n_first1:1', 'a run starts at its first node');
select is((select count(*) from enrollments where workflow_id = (select wt from fx)), 1::bigint, 'trigger params match by containment: the vip workflow ignores other tags');
select is((select count(*) from enrollments where contact_id = (select referral from fx)), 0::bigint, 'a filter the contact fails starts nothing');
select is((select count(*) from enrollments where workflow_id = (select off from fx)), 0::bigint, 'a disabled or unpublished workflow starts nothing');
select is((select count(*) from enrollments where workflow_id in ((select nover from fx), (select wbadf from fx))), 0::bigint,
  'nor does one on without a version, or one whose filter names a field that is gone (and matching goes on)');
select is((select count(*) from private.automation_events where processed_at is null), 0::bigint, 'every event is processed');

-- ---------------------------------------------------------------- several triggers (B1)
update fx set w2 = pg_temp.wf('A', 'w2', pg_temp.def('[{"id": "t_lead01", "kind": "lead.received", "params": {}},
                                                      {"id": "t_hot001", "kind": "contact.tag_added", "params": {"tag": "hot"}},
                                                      {"id": "t_tag001", "kind": "contact.tag_added", "params": {}}]'));
set local role service_role;
select isnt(engine_event_add((select a from fx), 'lead.received', 'webhook', 'lead-1', 'contact', (select c1 from fx), (select c1 from fx), '{"match": {"source": "web"}}'),
  null, 'an outside event is added and its id returned');
select is(engine_event_add((select a from fx), 'lead.received', 'webhook', 'lead-1', 'contact', (select c1 from fx), (select c1 from fx), '{"match": {"source": "web"}}'),
  null, 'the same event delivered again is ignored');
reset role;
update contacts set tags = '{hot}' where id = (select c2 from fx);
select pg_temp.match();
select is((select array_agg(trigger_id order by contact_id) from enrollments where workflow_id = (select w2 from fx)), array['t_lead01', 't_hot001'], 'a workflow with two triggers starts on either and records which one');
select is((select count(*) from enrollments where workflow_id = (select w2 from fx) and contact_id = (select c2 from fx)), 1::bigint, 'when two triggers of one workflow match one event, the first in order starts one run');

-- ---------------------------------------------------------------- manual starts
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select enrollment_start_manual((select m1 from fx), (select k from fx));
select enrollment_start_manual((select m3 from fx), (select k from fx));
reset role;
-- m3 is switched off after its start was queued (carry 3)
update workflows set enabled = false where id = (select m3 from fx);
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, not_before)
  select a, 'manual', 'user', 'later-1', 'contact', k, k, jsonb_build_object('match', jsonb_build_object('workflow_id', m2)), now() + interval '1 hour' from fx;
select pg_temp.match();
select is((select array_agg(workflow_id) from enrollments where workflow_id in ((select m1 from fx), (select m2 from fx))), array[(select m1 from fx)], 'a manual start starts only the workflow it names');
select is((select started_by from enrollments where workflow_id = (select m1 from fx)), '44444444-4444-4444-4444-444444444444'::uuid, 'and records who started it');
select is((select actor_user_id from enrollment_events where kind = 'started' and workflow_id = (select m1 from fx)), '44444444-4444-4444-4444-444444444444'::uuid,
  'its started event names the person too');
select is((select count(*) from enrollments where workflow_id = (select m2 from fx)), 0::bigint, 'an event whose not_before is in the future is not matched yet');
select is((select count(*) from enrollments where workflow_id = (select m3 from fx)), 0::bigint, 'a manual start queued just before a switch-off starts nothing');

-- ---------------------------------------------------------------- stage kinds (EN17)
update fx set wwon = pg_temp.wf('A', 'wwon', pg_temp.def('[{"id": "t_won0001", "kind": "opportunity.stage_entered", "params": {"stage_kind": "won"}}]', '{"subject": "opportunity"}')),
              wother = pg_temp.wf('A', 'wother', pg_temp.def('[{"id": "t_other01", "kind": "opportunity.stage_entered", "params": {"pipeline_key": "other"}}]', '{"subject": "opportunity"}'));
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select f.a, p.id, s.id, f.c3, 'd2' from fx f join pipelines p on p.client_id = f.a join pipeline_stages s on s.pipeline_id = p.id and s.key = 'new';
update fx set d2 = (select id from opportunities where name = 'd2');
update opportunities set stage_id = (select id from pipeline_stages where key = 'won') where id = (select d2 from fx);
select pg_temp.match();
select is((select subject_type || ':' || (subject_id = f.d2) || ':' || (contact_id = f.c3) || ':' || trigger_id from enrollments, fx f where workflow_id = f.wwon),
  'opportunity:true:true:t_won0001', 'a trigger naming only a kind of stage starts on any pipeline''s won stage, once, for the deal');
select is((select count(*) from enrollments where workflow_id = (select wother from fx)), 0::bigint, 'a trigger naming another pipeline does not');

-- ---------------------------------------------------------------- sensitive numbers and links (carry 5, EN14)
update fx set lead_event = engine_event_add(a, 'lead.received', 'webhook', 'lead-2', 'contact', c3, c3,
  '{"match": {}, "vars": {"note": "SSN 123-45-6789", "link": "https://x.test/d/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ", "n": 5}}');
select is((select payload -> 'vars' from private.automation_events where id = (select lead_event from fx)),
  '{"note": "SSN [number removed]", "link": "[document link]", "n": 5}', 'an event''s payload is stored with SSNs, card numbers and link tokens masked');
select pg_temp.match();
select is((select vars from enrollments where workflow_id = (select w2 from fx) and contact_id = (select c3 from fx)),
  '{"note": "SSN [number removed]", "link": "[document link]", "n": 5}', 'and the run''s vars copy the masked values');

-- ---------------------------------------------------------------- re-entry
update contacts set tags = '{new}' where id = (select n1 from fx);
update contacts set tags = '{queue}' where id = (select q1 from fx);
select pg_temp.match();
update enrollments set status = 'completed', ended_at = now() where workflow_id = (select wn from fx);
update contacts set tags = '{}' where id in ((select n1 from fx), (select q1 from fx));
update contacts set tags = '{new}' where id = (select n1 from fx);
update contacts set tags = '{queue}' where id = (select q1 from fx);
update contacts set tags = '{bulk}' where id = (select k from fx);
update contacts set tags = '{bulk,vip}' where id = (select k from fx);
update contacts set tags = '{bulk}' where id = (select k from fx);   -- refused twice: one history line per live run (m7)
update contacts set tags = '{bulk,vip}' where id = (select k from fx);
select pg_temp.match();
select is((select count(*) from enrollments where workflow_id = (select wn from fx)), 1::bigint, 'reentry never: a later event after the run ended starts nothing');
select is((select array_agg(reason_code) from enrollment_events where workflow_id = (select wn from fx) and kind = 'blocked'), array['REENTRY_NEVER'],
  'and the earlier run''s history says why');
select is((select count(*) from enrollments where workflow_id = (select wt from fx) and status = 'active'), 1::bigint, 'reentry after_end: no second live run');
select is((select array_agg(reason_code) from enrollment_events where workflow_id = (select wt from fx) and kind = 'blocked'), array['REENTRY_LIVE'],
  'and the live run''s history says why');
select is((select reentry_pending from enrollments where workflow_id = (select wq from fx)), true, 'reentry queue keeps one pending start');
-- the queuing event's vars wait with it, masked, for the run it starts ({{event.<name>}}; Task 9 carry)
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
select f.a, 'contact.tag_added', 'test', 'queue-vars', 'contact', f.q1, f.q1, '{"match": {"tag": "queue"}, "vars": {"code": "Q-7", "note": "SSN 123-45-6789"}}' from fx f;
select pg_temp.match();
select is((select reentry_vars from enrollments where workflow_id = (select wq from fx)), '{"code": "Q-7", "note": "SSN [number removed]"}'::jsonb,
  'and the vars of the event that queued it, masked');

-- ---------------------------------------------------------------- loop guards
select is((select status || ':' || error_code from enrollments where id = (select r from fx)), 'paused:SELF_TRIGGER', 'an event caused by a run of W never starts W again, and that run pauses');
select is((select kind || ':' || reason_code from enrollment_events where enrollment_id = (select r from fx)), 'paused:SELF_TRIGGER', 'with a history line');
-- ten runs of wr for x started in the last 24 hours, then an eleventh start
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, status, started_at, ended_at)
  select f.a, f.wr, w.current_version_id, f.x, 'contact', f.x, 'n_second', 'completed', now() - i * interval '1 hour', now()
  from fx f join workflows w on w.id = f.wr cross join generate_series(1, 10) i;
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  select a, 'manual', 'user', 'eleventh', 'contact', x, x, jsonb_build_object('match', jsonb_build_object('workflow_id', wr)) from fx;
select pg_temp.match();
select is((select count(*) from enrollments where workflow_id = (select wr from fx)), 10::bigint, 'no eleventh run starts');
select is((select reason_code from enrollment_events where kind = 'blocked' order by id desc limit 1), 'RUNS_PER_DAY', 'the 11th run for one contact in 24 h is refused with RUNS_PER_DAY');

-- ---------------------------------------------------------------- resume and goals
-- waiting: wg (stop on reply) waits for a reply from x1; goal_run: wg for x2 (goal payment.received); cond_run: wg2 for x3 waits on
-- conditions; calm_run: wg2 for x1, waiting for nothing. All are due later.
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, wait, next_run_at)
  select f.a, w.id, w.current_version_id, v.c, 'contact', v.c, 'n_second', v.wait::jsonb, now() + v.due
  from fx f
  cross join lateral (values (f.wg, f.x1, '{"event": "message.replied"}', interval '1 day'), (f.wg, f.x2, '{}', interval '1 day'),
                             (f.wg2, f.x3, '{"conditions": true}', interval '1 hour'), (f.wg2, f.x1, '{}', interval '1 day')) v (wid, c, wait, due)
  join workflows w on w.id = v.wid;
update fx set waiting = (select id from enrollments where workflow_id = fx.wg and contact_id = fx.x1),
              goal_run = (select id from enrollments where workflow_id = fx.wg and contact_id = fx.x2),
              cond_run = (select id from enrollments where workflow_id = fx.wg2 and contact_id = fx.x3),
              calm_run = (select id from enrollments where workflow_id = fx.wg2 and contact_id = fx.x1);
select engine_event_add(a, 'message.replied', 'twilio', 'SM1', 'contact', x1, x1, '{"match": {}}') from fx;
select engine_event_add(a, 'payment.received', 'stripe', 'pi_1', 'contact', x2, x2, '{"match": {"provider": "stripe", "kind": "invoice"}}') from fx;
select engine_event_add(a, 'note.added', 'test', 'note-1', 'contact', x3, x3, '{"match": {}}') from fx;
update fx set hook_event = engine_event_add(a, 'webhook.received', 'hook', 'h-1', null, null, null,
  '{"match": {"endpoint_id": 7}, "vars": {"order": "A-1"}, "raw": {"name": "Ann"}}');
select pg_temp.match();
select is((select wait ->> 'fired' from enrollments where id = (select waiting from fx)), 'message.replied', 'a reply event resumes a run waiting for a reply');
select is((select wait ->> 'stop' from enrollments where id = (select waiting from fx)), 'REPLIED', 'and stops it when its workflow stops on a reply');
select is((select next_run_at <= now() from enrollments where id = (select goal_run from fx)), true, 'a goal event pulls a run forward');
select is((select next_run_at <= now() from enrollments where id = (select cond_run from fx)), true, 'any event for the contact wakes a run waiting on conditions');
select is((select next_run_at > now() and wait = '{}' from enrollments where id = (select calm_run from fx)), true, 'a run that waits for none of it is left alone');
select is((select payload from private.automation_events where id = (select hook_event from fx)), '{"match": {"endpoint_id": 7}}', 'a processed event keeps only its match keys');

-- ---------------------------------------------------------------- one bad event does not stop the batch (m4); subjects of the client (m6)
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  select a, v.kind, 'test', v.ext, 'contact', x3, x3, '{"match": {}, "vars": {"note": "kept"}}' from fx cross join (values ('probe.bad', 'bad-1'), ('probe.good', 'good-1')) v (kind, ext);
-- a deal of client P named as the subject of an event of client A
set local engine.bulk = on;
insert into pipelines (client_id, key, name) select p, 'sales', 'Sales' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind) select client_id, id, 'won', 'Won', 'won' from pipelines where client_id = (select p from fx);
insert into opportunities (client_id, pipeline_id, stage_id, name)
  select s.client_id, s.pipeline_id, s.id, 'pdeal' from pipeline_stages s where s.client_id = (select p from fx);
set local engine.bulk = off;
update fx set pdeal = (select id from opportunities where name = 'pdeal');
select engine_event_add(a, 'opportunity.stage_entered', 'test', 'cross-1', 'opportunity', pdeal, null, '{"match": {"pipeline_key": "sales", "stage_key": "won", "stage_kind": "won"}}') from fx;
select is(pg_temp.match(), 1, 'one bad event does not stop the batch');
select is((select error_code || ':' || (processed_at is not null) from private.automation_events where external_id = 'bad-1'), '23514:true',
  'an event no run can be made from is marked processed with the reason');
select is((select payload from private.automation_events where external_id = 'bad-1'), '{"match": {}, "vars": {"note": "kept"}}',
  'an event set aside keeps its payload (masked already) for a person to look at');
select is((select count(*) from enrollments where workflow_id in ((select wbadid from fx), (select wgood from fx))), 1::bigint, 'and the next event starts its run');
select is((select count(*) from enrollments where workflow_id = (select wwon from fx) and subject_id = (select pdeal from fx)), 0::bigint,
  'an event naming another client''s deal starts nothing');

-- ---------------------------------------------------------------- schedules
select is((select count(*) from engine_fire_schedules(10)), 1::bigint, 'a due schedule starts one run');
select is((select next_fire_at from workflows where id = (select wd from fx)),
  (select min(t) from (select ((now() at time zone 'America/Chicago')::date + d + time '07:00') at time zone 'America/Chicago' as t
                       from generate_series(0, 1) d) s where t > now()),
  'a daily schedule fires once and sets next_fire_at to tomorrow 07:00 local');
select is((select subject_type || ':' || (subject_id = f.a) || ':' || (contact_id is null) || ':' || trigger_id || ':' || node_id from enrollments, fx f where workflow_id = f.wd),
  'client:true:true:t_daily01:n_first1', 'the run is about the whole business and records its schedule trigger');
select is((select count(*) from engine_fire_schedules(10)), 0::bigint, 'a schedule not due yet starts nothing');
update workflows set next_fire_at = now() - interval '1 minute' where id = (select wd from fx);
select is((select count(*) from engine_fire_schedules(10)), 0::bigint, 'a schedule due while its run is live starts no second run');
select is((select next_fire_at > now() from workflows where id = (select wd from fx)), true, 'and moves on to its next time');
-- a fire keeps updated_at (Task 13's builder compares it); so do a person's switch and publish, which leave the draft as it is (EN36,
-- narrowed by Task 13's fix round to the draft and the name)
update workflows set updated_at = '2000-01-01', next_fire_at = now() - interval '1 minute' where id = (select wd from fx);
select engine_fire_schedules(10);
select is((select updated_at from workflows where id = (select wd from fx)), '2000-01-01'::timestamptz, 'a schedule fire keeps the workflow''s updated_at');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select workflow_set_enabled((select wd from fx), false);
reset role;
select is((select updated_at from workflows where id = (select wd from fx)), '2000-01-01'::timestamptz, 'switching it off keeps it');
set local role authenticated;
select workflow_set_enabled((select wd from fx), true);
reset role;
update workflows set updated_at = '2000-01-01' where id = (select wd from fx);
set local role authenticated;
select workflow_publish((select wd from fx), '2000-01-01', '{}');
reset role;
select is((select updated_at from workflows where id = (select wd from fx)), '2000-01-01'::timestamptz, 'and so does publishing');
-- one schedule whose client zone cannot be read (a row from before the zone check) does not stop the others (m4)
alter table clients disable trigger clients_timezone_check;
update clients set timezone = 'Mars/Base' where id = (select z from fx);
alter table clients enable trigger clients_timezone_check;
update workflows set next_fire_at = now() - interval '1 minute' where id in ((select wd4 from fx), (select wz from fx));
select is((select count(*) from engine_fire_schedules(10)), 1::bigint, 'a schedule that cannot be computed does not stop the others');
select is((select array_agg(w.name || ':' || (w.next_fire_at is null) || ':' || (select count(*) from enrollments e where e.workflow_id = w.id) order by w.name)
           from workflows w where w.id in ((select wd4 from fx), (select wz from fx))),
  array['wd4:false:1', 'wz:true:0'], 'it starts nothing and stops firing until it is published or switched on again');
alter table clients disable trigger clients_timezone_check;
update clients set timezone = 'America/Chicago' where id = (select z from fx);
alter table clients enable trigger clients_timezone_check;
select is(private.next_fire('{"daily_at": "07:00"}', 'America/Chicago', '2026-10-31 13:00Z'), '2026-11-01 13:00:00+00', 'across fall-back, 07:00 local is still 07:00');

-- ---------------------------------------------------------------- claim
-- every run so far waits a day; then cl1 has two due runs (wc, wt) and cl2 one (wc)
update enrollments set next_run_at = now() + interval '1 day' where status = 'active';
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, next_run_at)
  select f.a, w.id, w.current_version_id, v.c, 'contact', v.c, 'n_first1', now() - v.ago
  from fx f
  cross join lateral (values (f.wc, f.cl1, interval '3 minutes'), (f.wt, f.cl1, interval '2 minutes'), (f.wc, f.cl2, interval '1 minute')) v (wid, c, ago)
  join workflows w on w.id = v.wid;
select is((select count(*) from engine_claim(25)), 2::bigint, 'engine_claim takes one run per contact');
select is((select count(*) from engine_claim(25)), 0::bigint, 'a leased run is not claimed again');
select ok((select locked_until between now() + interval '119 seconds' and now() + interval '121 seconds' from enrollments where locked_until is not null limit 1), 'the lease is 120 seconds');
select is((select array_agg(contact_id order by contact_id) from enrollments where locked_until is not null), array[(select cl1 from fx), (select cl2 from fx)],
  'one run of each contact was leased');
-- the engine finishes both steps (Task 7 clears the lease)
update enrollments set locked_until = null, next_run_at = now() + interval '1 hour' where locked_until is not null;
select is((select array_agg(contact_id) from engine_claim(25)), array[(select cl1 from fx)], 'then the contact''s other due run is claimed');

-- ---------------------------------------------------------------- a paused client (GHL row O16)
-- client P: messaging_settings.paused_reason = 'Owner on holiday'; one due run, one new contact.created event
insert into messaging_settings (client_id, paused_reason) select p, 'Owner on holiday' from fx;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, next_run_at)
  select f.p, f.wp, w.current_version_id, f.p1, 'contact', f.p1, 'n_second', now() - interval '1 minute' from fx f join workflows w on w.id = f.wp;
insert into contacts (client_id, first_name) select p, 'p2' from fx;
update fx set p2 = (select id from contacts where first_name = 'p2');
select pg_temp.match();
select is((select count(*) from engine_claim(25) where client_id = (select p from fx)), 0::bigint, 'a paused client''s due runs are not claimed');
select is((select count(*) from enrollments where client_id = (select p from fx) and status = 'active'), 2::bigint, 'events still start runs while paused, and nothing runs until resume');
-- paused_reason = null
update messaging_settings set paused_reason = null where client_id = (select p from fx);
select is((select count(*) from engine_claim(25) where client_id = (select p from fx)), 2::bigint, 'after resume both runs are claimed');
-- a run of a workflow that is off (a race with the switch) is not claimed; a test run of it is (Task 14 runs drafts)
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, next_run_at, test)
  select f.a, w.id, w.current_version_id, v.c, 'contact', v.c, 'n_first1', now() - interval '1 minute', v.test
  from fx f cross join lateral (values (f.cl2, false), (f.k, true)) v (c, test) join workflows w on w.id = f.off;
select is((select array_agg(test) from engine_claim(25)), array[true], 'a run of a workflow that is off is not claimed; a test run is');

-- ---------------------------------------------------------------- GHL import writes (EN35)
select is(pg_temp.events_from($$
  select sync_import_opportunity(f.a, jsonb_build_object('pipeline_id', s.pipeline_id, 'stage_id', s.id, 'contact_id', f.k, 'name', 'GHL deal', 'value_cents', 100,
                                                         'status', 'won', 'closed_at', '2026-09-01T10:00:00Z'))
  from fx f join pipeline_stages s on s.client_id = f.a and s.key = 'won';
  select set_config('engine.bulk', 'off', true);  -- each function must turn it on itself
  select sync_import_task(a, jsonb_build_object('contact_id', k, 'title', 'GHL task', 'done_at', '2026-09-01T10:00:00Z')) from fx;
  select set_config('engine.bulk', 'off', true);
  select sync_update_contact(a, k, '{"tags": ["bulk", "vip", "ghl"], "first_name": "Kay"}') from fx$$), 0,
  'a GHL import''s deals, tasks and contact changes start no automations');
set local engine.bulk = off;  -- each sync function turns it on for the rest of its transaction (one request each)
select is((select array[(select row(o.value_cents, o.status, o.closed_at is not null)::text from opportunities o where o.name = 'GHL deal'),
                        (select (done_at is not null)::text from tasks where title = 'GHL task'),
                        (select row(c.first_name, c.tags)::text from contacts c, fx f where c.id = f.k)]),
  array['(100,won,t)', 'true', '(Kay,"{bulk,vip,ghl}")'], 'and they write what they are given');
select throws_ok($$select sync_import_task((select a from fx), '{"title": "SSN 123-45-6789"}')$$, 'CR020', null,
  'a sensitive number is still refused (the import strips it first)');
set local engine.bulk = off;
select is((select array_agg(has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute')
                            and not has_function_privilege('anon', oid, 'execute') and proconfig = array['search_path=""'] order by proname)
           from pg_proc where pronamespace = 'public'::regnamespace and proname in ('sync_import_opportunity', 'sync_import_task', 'sync_update_contact')),
  array[true, true, true], 'the import''s write functions are for the service role only, with an empty search_path');

-- ---------------------------------------------------------------- who may call what
select is((select count(*) from pg_proc where proname in ('engine_event_add','engine_match_events','engine_fire_schedules','engine_claim','engine_contact_matches') and has_function_privilege('authenticated', oid, 'execute')), 0::bigint, 'engine functions are for the service role only');
select is((select array_agg(has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('anon', oid, 'execute') and prosecdef
                            and proconfig = array['search_path=""'] order by proname)
           from pg_proc where pronamespace = 'public'::regnamespace
             and proname in ('engine_event_add','engine_match_events','engine_fire_schedules','engine_claim','engine_contact_matches')),
  array[true, true, true, true, true], 'the service role calls them, as definers with an empty search_path');
set local role service_role;
select lives_ok($$select engine_match_events(10); select engine_fire_schedules(10); select engine_claim(10)$$, 'the engine role runs the match, the schedules and the claim');
select is(array[engine_contact_matches((select a from fx), (select g from fx), '{"all": [{"field": "source", "op": "eq", "value": "Google"}]}'),
                engine_contact_matches((select a from fx), (select referral from fx), '{"all": [{"field": "source", "op": "eq", "value": "Google"}]}')],
  array[true, false], 'engine_contact_matches tells whether one contact is in a filter');
select throws_ok($$select engine_claim(0)$$, '22023', null, 'a claim of nothing is refused');
reset role;
-- refactor audit E1: the one-contact check answers exactly what the client's whole list does, for every contact and filter kind
select is((select count(*) from contacts k
           cross join (values ('{"all": [{"field": "source", "op": "eq", "value": "Google"}]}'::jsonb), ('{"all": [{"field": "source", "op": "neq", "value": "Google"}]}'),
                              ('{"all": [{"field": "source", "op": "is_empty"}]}'), ('{"all": []}'),
                              ('{"all": [{"field": "tags", "op": "contains", "value": "vip"}]}'), ('{"all": [{"field": "created_at", "op": "newer_than_days", "value": 1}]}')) f (filter)
           where k.client_id = (select a from fx)
             and engine_contact_matches(k.client_id, k.id, f.filter) is distinct from (k.id in (select s.id from contacts_in_segment(k.client_id, f.filter) s))),
  0::bigint, 'the one-contact check agrees with the whole list for every contact of the client');
select throws_ok($$select engine_contact_matches((select a from fx), (select referral from fx), '{"all": [{"field": "custom.gone", "op": "eq", "value": "x"}]}')$$,
  '22023', null, 'a filter that does not read is refused even for a contact it would not match');
select is(engine_contact_matches((select a from fx), (select p2 from fx), '{"all": []}'), false, 'another client''s contact is never in this client''s filter');
-- refactor audit E2, E3: only a person's action sets these, so their indexes keep only the rows that have one (the FK lookup still uses them)
select is((select array_agg(i.indexrelid::regclass::text || ' ' || pg_get_expr(i.indpred, i.indrelid) order by i.indexrelid::regclass::text) from pg_index i
           where i.indexrelid in ('public.enrollment_events_actor_user_id_idx'::regclass, 'public.enrollments_started_by_idx'::regclass)),
  array['enrollment_events_actor_user_id_idx (actor_user_id IS NOT NULL)', 'enrollments_started_by_idx (started_by IS NOT NULL)'],
  'the history actor and run starter indexes are partial');
select is((select array_agg(p.proname::text || ':' || (p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig = array['search_path=""']
                            and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                            and not has_function_privilege('service_role', p.oid, 'execute')) order by p.proname)
           from pg_proc p where p.pronamespace = 'private'::regnamespace
             and p.proname in ('engine_contact_events', 'engine_opportunity_events', 'engine_task_events', 'redact_engine_json')),
  array['engine_contact_events:true', 'engine_opportunity_events:true', 'engine_task_events:true', 'redact_engine_json:true'],
  'the capture and masking triggers are postgres-owned definers no API role calls');

-- one claimer and one matcher at a time (m1, m2): this transaction has claimed and matched, so it holds both keys
select ok(array[hashtext('engine_claim')::bigint, hashtext('engine_match')::bigint]
          <@ array(select (classid::bigint << 32) | objid::bigint from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and objsubid = 1),
  'the claim and the match each hold their own lock to the end of the transaction');

-- ---------------------------------------------------------------- one tick's limits, and errors a migration causes (Task 7 carries)
select pg_temp.match();
select pg_temp.match();
-- a queued re-entry whose live run ends between the insert and the lookup (its own step completing it, in another session; here a
-- statement trigger ends it right after the insert that met it): the start is tried again, not lost (Task 7 fix round, M1)
alter table fx add column wrq bigint;
update fx set wrq = pg_temp.wf('A', 'wrq', pg_temp.def('[{"id": "t_tagreq1", "kind": "contact.tag_added", "params": {"tag": "requeue"}}]', '{"reentry": "queue"}'));
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, next_run_at)
  select f.a, w.id, w.current_version_id, f.j, 'contact', f.j, 'n_first1', now() + interval '1 day' from fx f join workflows w on w.id = f.wrq;
create function public.test_end_live() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from ins) then  -- an insert that met a live run (other events' inserts add rows)
    update public.enrollments set status = 'completed', ended_at = now()
    where id = nullif(current_setting('test.end_run', true), '')::bigint and status = 'active';
    perform set_config('test.end_run', '', true);
  end if;
  return null;
end $$;
create trigger test_end_live after insert on public.enrollments referencing new table as ins for each statement
  execute function public.test_end_live();
select set_config('test.end_run', (select id from enrollments where workflow_id = f.wrq)::text, true) from fx f;
update contacts set tags = tags || '{requeue}' where id = (select j from fx);
select pg_temp.match();
drop trigger test_end_live on public.enrollments;
drop function public.test_end_live();
select is((select array_agg(status || ':' || reentry_pending order by id) from enrollments where workflow_id = (select wrq from fx)),
  array['completed:false', 'active:false'], 'a queued start whose live run ended meanwhile starts a new run');
insert into private.automation_events (client_id, kind, source, external_id, payload)
  select a, 'probe.none', 'test', 'cap-' || i, '{"match": {}}' from fx, generate_series(1, 51) i;
select pg_temp.match();
select is((select count(*) from private.automation_events where external_id like 'cap-%' and processed_at is null), 1::bigint,
  'one tick matches at most 50 events');
select pg_temp.wf('A', 'cap' || i, pg_temp.def('[{"id": "t_capsch1", "kind": "schedule", "params": {"daily_at": "07:00"}}]', '{"subject": "client"}'))
  from generate_series(1, 51) i;
update workflows set next_fire_at = now() - interval '1 minute' where name like 'cap%';
select count(*) from engine_fire_schedules(100);
select is((select count(*) from workflows where name like 'cap%' and next_fire_at <= now()), 1::bigint, 'one tick fires at most 50 schedules');
-- a column a migration dropped: the tick stops loudly, never sets every event aside or switches every schedule off
select engine_event_add(a, 'probe.good', 'test', 'good-42', 'contact', x2, x2, '{"match": {}}') from fx;
alter table public.enrollments rename column trigger_id to trigger_id_gone;
select throws_ok($$select engine_match_events(10)$$, '42703', null, 'an error a migration caused stops the matcher instead of setting events aside');
select throws_ok($$select engine_fire_schedules(10)$$, '42703', null, 'and stops the schedule tick instead of switching schedules off');
alter table public.enrollments rename column trigger_id_gone to trigger_id;
-- internal errors (XX) and unsupported features (0A) stop the tick the same way
create function public.test_raise() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('test.raise', true), '') <> '' then
    raise exception 'probe' using errcode = current_setting('test.raise');
  end if;
  return new;
end $$;
create trigger test_raise before insert on public.enrollments for each row execute function public.test_raise();
set local test.raise = 'XX000';
select throws_ok($$select engine_match_events(10)$$, 'XX000', null, 'an internal error stops the matcher');
select throws_ok($$select engine_fire_schedules(10)$$, 'XX000', null, 'and the schedule tick');
set local test.raise = '0A000';
select throws_ok($$select engine_match_events(10)$$, '0A000', null, 'so does a feature the database does not support, in the matcher');
select throws_ok($$select engine_fire_schedules(10)$$, '0A000', null, 'and in the schedule tick');
set local test.raise = '';
drop trigger test_raise on public.enrollments;
drop function public.test_raise();

select * from finish();
rollback;
