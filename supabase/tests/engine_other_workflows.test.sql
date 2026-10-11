begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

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

-- Task 76: engine_effect's run_start starts only a workflow that is on, not deleted and has a "Started from a contact" trigger (EN003);
-- runs_exit settles a send begun and never recorded on a run no executor holds as unknown INTERRUPTED (never sent again), and leaves a
-- run still held to its executor, which records its outcome without the lease (EN37); field_set with `expect` (a calculation) refuses a
-- value changed since it was read with 40001, so the step reads it again. Fixtures (superuser; rolled back at the end): agency 1, client A
-- back-dated one day in America/Chicago; contact k (email, transactional email consent) with a deal d.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone, created_at) select id, 'A', 'America/Chicago', now() - interval '1 day' from agencies;
set local engine.bulk = on;
insert into contacts (client_id, first_name, email, custom) select id, 'k', 'k@example.test', '{"balance": 12500}' from clients;
insert into consents (client_id, contact_id, channel, purpose, status) select client_id, id, 'email', 'transactional', 'granted' from contacts;
insert into pipelines (client_id, key, name) select id, 'sales', 'Deals' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'new', 'New', 0, 'open' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select s.client_id, s.pipeline_id, s.id, k.id, 'deal', '{"due": "2026-08-31"}' from pipeline_stages s, contacts k;
set local engine.bulk = off;

-- a published workflow: on unless p_enabled is false, with the trigger kinds given
create function pg_temp.wf(p_name text, p_enabled boolean default true, p_kinds text[] default '{manual}') returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'A');
  v_def jsonb := jsonb_build_object('schema', 1, 'settings', '{}'::jsonb, 'goals', '[]'::jsonb,
                                    'triggers', (select jsonb_agg(jsonb_build_object('id', 't_trig' || lpad(i::text, 4, '0'), 'kind', k, 'params', '{}'::jsonb))
                                                 from unnest(p_kinds) with ordinality as t (k, i)),
                                    'nodes', '[{"id": "n_step01", "type": "exit"}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = p_enabled, trigger_kinds = p_kinds where id = v_w;
  return v_w;
end $$;
create function pg_temp.run(p_workflow bigint, p_subject_type text, p_node text) returns bigint language sql as $$
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at)
  select w.client_id, w.id, w.current_version_id, k.id, p_subject_type, case when p_subject_type = 'contact' then k.id else o.id end, p_node, 1, now()
  from workflows w, contacts k, opportunities o where w.id = p_workflow
  returning id;
$$;
create function pg_temp.lease(p_run bigint) returns timestamptz language sql as $$
  update enrollments set locked_until = clock_timestamp() + interval '120 seconds' where id = p_run returning locked_until;
$$;
create function pg_temp.lock(p_run bigint) returns timestamptz language sql as $$ select locked_until from enrollments where id = p_run $$;
create function pg_temp.at(p_run bigint, p_node text, p_visit int) returns void language sql as $$
  update enrollments set status = 'active', node_id = p_node, visit_no = p_visit, error_code = null, ended_at = null where id = p_run;
$$;
create function pg_temp.apply(p_run bigint, p_effect jsonb) returns jsonb language plpgsql as $$
declare
  r enrollments;
begin
  select * into r from enrollments where id = p_run;
  return engine_apply(r.client_id, r.id, pg_temp.lease(r.id), r.node_id, r.visit_no, p_effect, '{"node_id": "n_next01"}');
end $$;
create temp table kept (name text primary key, v jsonb);
create function pg_temp.keep(p_name text, p_v jsonb) returns jsonb language sql as $$
  insert into kept values (p_name, p_v) on conflict (name) do update set v = excluded.v returning v;
$$;
create function pg_temp.kept(p_name text) returns jsonb language sql as $$ select v from kept where name = p_name $$;

create temp table fx as
select
  (select id from clients) as a,
  (select id from contacts) as k,
  (select id from opportunities) as d,
  pg_temp.wf('w') as w,
  pg_temp.wf('on') as won,
  pg_temp.wf('off', false) as woff,
  pg_temp.wf('deleted') as wdel,
  pg_temp.wf('tags only', true, '{contact.tag_added}') as wtag,
  pg_temp.wf('idle') as widle,
  pg_temp.wf('held') as wheld,
  pg_temp.wf('deal', true, '{opportunity.stage_entered}') as wdeal;
update workflows set deleted_at = now() where id = (select wdel from fx);
alter table fx add column r bigint, add column ri bigint, add column rh bigint, add column rd bigint;
update fx set r = pg_temp.run(w, 'contact', 'n_start01'), ri = pg_temp.run(widle, 'contact', 'n_mail01'), rh = pg_temp.run(wheld, 'contact', 'n_mail01'),
              rd = pg_temp.run(wdeal, 'opportunity', 'n_calc01');

-- ---------------------------------------------------------------- run_start: only a workflow that can be started by hand
select throws_ok($$select pg_temp.apply((select r from fx), jsonb_build_object('kind', 'run_start', 'workflow_id', (select woff from fx)))$$, 'EN003', null,
  'a workflow that is off is not started');
select throws_ok($$select pg_temp.apply((select r from fx), jsonb_build_object('kind', 'run_start', 'workflow_id', (select wdel from fx)))$$, 'EN003', null,
  'a deleted workflow is not started');
select throws_ok($$select pg_temp.apply((select r from fx), jsonb_build_object('kind', 'run_start', 'workflow_id', (select wtag from fx)))$$, 'EN003', null,
  'a workflow with no "Started from a contact" trigger is not started');
select is((select count(*) from step_runs where enrollment_id = (select r from fx)), 0::bigint, 'and a refused start leaves no step behind');
select pg_temp.apply((select r from fx), jsonb_build_object('kind', 'run_start', 'workflow_id', (select won from fx)));
select is((select count(*) from private.automation_events where kind = 'manual' and source = 'engine' and caused_by_enrollment_id = (select r from fx)), 1::bigint,
  'a workflow that is on with that trigger gets one manual start');
select ok((select created_at > now() from private.automation_events where source = 'engine' and caused_by_enrollment_id = (select r from fx)),
  'stamped with the time of the step, not of its transaction: never older than a switch-on it saw (EN39)');

-- ---------------------------------------------------------------- runs_exit and a send in flight
-- ri: a send begun, then its executor died (the lease ran out). rh: a send begun whose executor still holds the run.
select is(pg_temp.keep('ri', engine_begin((select a from fx), (select ri from fx), pg_temp.lease((select ri from fx)), 'n_mail01', 1, 'gmail',
                                          '{"channel":"email","purpose":"transactional","body":"Hi"}')) ->> 'go', 'true', 'a send begins on ri');
update enrollments set locked_until = now() - interval '1 minute' where id = (select ri from fx);
select is(pg_temp.keep('rh', engine_begin((select a from fx), (select rh from fx), pg_temp.lease((select rh from fx)), 'n_mail01', 1, 'gmail',
                                          '{"channel":"email","purpose":"transactional","body":"Hi"}')) ->> 'go', 'true', 'a send begins on rh');
select pg_temp.at((select r from fx), 'n_remove01', 1);
select pg_temp.apply((select r from fx), jsonb_build_object('kind', 'runs_exit', 'workflow_ids', jsonb_build_array((select widle from fx), (select wheld from fx))));
select is((select array_agg(status || ':' || error_code || ':' || (locked_until is null) order by id) from enrollments where id in ((select ri from fx), (select rh from fx))),
  array['exited:REMOVED_BY_WORKFLOW:true', 'exited:REMOVED_BY_WORKFLOW:true'], 'both runs end, their leases cleared');
select is((select status || ':' || error_code from step_runs where id = (pg_temp.kept('ri') ->> 'step_run_id')::bigint), 'unknown:INTERRUPTED',
  'a send no executor holds is recorded as unknown: it may have gone out, and it is never sent again');
select is((select status || ':' || error_code from messages where id = (pg_temp.kept('ri') ->> 'message_id')::bigint), 'unknown:INTERRUPTED',
  'and its message says so instead of staying "sending"');
select is((select array_agg(kind || ':' || coalesce(reason_code, '') order by id) from enrollment_events where enrollment_id = (select ri from fx)),
  array['step_unknown:INTERRUPTED', 'removed:REMOVED_BY_WORKFLOW'], 'its history says the step was cut off, then which workflow removed it');
select is((select detail from enrollment_events where enrollment_id = (select ri from fx) and kind = 'removed'), jsonb_build_object('by_workflow', (select w from fx)),
  'by the workflow''s id, joined to its name when the log is shown');
select is((select status from step_runs where id = (pg_temp.kept('rh') ->> 'step_run_id')::bigint), 'started',
  'a send its executor still holds is left to that executor');
select is(engine_finish((select a from fx), (select rh from fx), (select now() + interval '1 minute'), (pg_temp.kept('rh') ->> 'step_run_id')::bigint, 'done', 'gm-1', null,
                        '{"node_id":"n_next01"}'), false, 'which records it without the lease, and moves nothing');
select is((select status || ':' || provider_id from messages where id = (pg_temp.kept('rh') ->> 'message_id')::bigint), 'sent:gm-1',
  'so a message that went out is shown as sent, with its provider id');
select is((select count(*) from enrollment_events where enrollment_id = (select rh from fx) and kind = 'step_unknown'), 0::bigint, 'and no unknown line was written for it');

-- ---------------------------------------------------------------- field_set with the value it read (a calculation)
select pg_temp.at((select r from fx), 'n_calc01', 1);
select throws_ok($$select pg_temp.apply((select r from fx), '{"kind":"field_set","object":"contact","key":"balance","value":17500,"expect":10000}')$$, '40001', null,
  'a value changed since it was read is not overwritten: the step is tried again');
select is((select custom from contacts), '{"balance": 12500}'::jsonb, 'and the field keeps the value a person gave it');
select is((select count(*) from step_runs where enrollment_id = (select r from fx) and node_id = 'n_calc01'), 0::bigint, 'and nothing of the step is written');
select is(pg_temp.apply((select r from fx), '{"kind":"field_set","object":"contact","key":"balance","value":17500,"expect":12500}') ->> 'applied', 'true',
  'the value it read is still there: the result is written');
select is((select custom from contacts), '{"balance": 17500}'::jsonb, 'Balance + $50.00');
select throws_ok($$select pg_temp.apply((select rd from fx), '{"kind":"field_set","object":"opportunity","key":"due","value":"2027-02-28","expect":"2026-09-01"}')$$, '40001', null,
  'a deal''s field is checked the same way');
select is(pg_temp.apply((select rd from fx), '{"kind":"field_set","object":"opportunity","key":"due","value":"2027-02-28","expect":"2026-08-31"}') ->> 'applied', 'true',
  'and written when it still holds what was read');

select * from finish();
rollback;
