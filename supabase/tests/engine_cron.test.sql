begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(83);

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

-- The engine's cron jobs, maintenance and retention, and the Task 10 fixes (EN39 a workflow starts only on events after it was switched
-- on, EN46 no second send through a self-trigger pause or a person's Retry, EN43 runs that keep stalling are listed). Fixtures
-- (superuser; rolled back at the end): M = owner of agency 1. Client A (no pack) and client F (funding), America/Chicago, back-dated one
-- day. Workflows of A, on: wl (tag late), wo (tag onoff), ws (tag self); each is n_mail01 (an email) then n_next01 (exit).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/Chicago', v.p, now() - interval '1 day' from agencies a cross join (values ('A', null), ('F', 'funding')) v (n, p);

-- fixture contacts start nothing: engine.bulk is on while they are made
set local engine.bulk = on;
insert into contacts (client_id, first_name, email)
  select c.id, v.n, v.n || '@example.test' from clients c
  cross join unnest(array['k', 'e1', 'e2', 'e3', 'e4', 'x0', 'x1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8', 'd9', 'd10']) v (n)
  where c.name = 'A';
set local engine.bulk = off;

create function pg_temp.def(p_tag text) returns jsonb
language sql as $$
  select jsonb_build_object(
    'schema', 1,
    'triggers', jsonb_build_array(jsonb_build_object('id', 't_' || p_tag || '01', 'kind', 'contact.tag_added', 'params', jsonb_build_object('tag', p_tag))),
    'settings', '{}'::jsonb, 'goals', '[]'::jsonb,
    'nodes', '[{"id": "n_mail01", "type": "action", "kind": "send_email", "params": {"subject": "Hi", "body": "Hi"}, "purpose": "transactional"},
               {"id": "n_next01", "type": "exit"}]'::jsonb);
$$;
-- a published workflow (version 1), switched on the way workflow_set_enabled switches it (an update of enabled)
create function pg_temp.wf(p_name text, p_tag text) returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = 'A');
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, pg_temp.def(p_tag)) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, pg_temp.def(p_tag)) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, trigger_kinds = '{contact.tag_added}' where id = v_w;
  return v_w;
end $$;
create function pg_temp.c(p_name text) returns bigint language sql as $$ select id from contacts where first_name = p_name $$;
create function pg_temp.match() returns int language sql as $$ select count(*)::int from public.engine_match_events(50) $$;
-- a tag event for a contact, made at p_at (default now), optionally caused by a run
create function pg_temp.tag_event(p_contact text, p_tag text, p_at timestamptz default now(), p_run bigint default null) returns bigint
language sql as $$
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, caused_by_enrollment_id, created_at)
  select k.client_id, 'contact.tag_added', 'db', gen_random_uuid()::text, 'contact', k.id, k.id, jsonb_build_object('match', jsonb_build_object('tag', p_tag)),
         p_run, p_at
  from contacts k where k.id = pg_temp.c(p_contact)
  returning id;
$$;
-- a run of ws for a contact at n_mail01, visit 1, due now
create function pg_temp.run(p_contact text, p_status text, p_error text default null, p_locked timestamptz default null) returns bigint
language sql as $$
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, error_code, node_id, visit_no,
                           next_run_at, locked_until, trigger_id)
  select w.client_id, w.id, w.current_version_id, pg_temp.c(p_contact), 'contact', pg_temp.c(p_contact), p_status, p_error, 'n_mail01', 1,
         now(), p_locked, 't_self01'
  from workflows w where w.name = 'ws'
  returning id;
$$;
-- the run's email at its current step, begun under its lease: the step run in p_status and its message to match
create function pg_temp.send(p_run bigint, p_status text) returns bigint
language plpgsql as $$
declare
  r enrollments;
  v_step bigint;
  v_message bigint;
begin
  select * into r from enrollments where id = p_run;
  insert into step_runs (client_id, enrollment_id, node_id, visit_no, status, lease_until)
  values (r.client_id, r.id, r.node_id, r.visit_no, p_status, r.locked_until) returning id into v_step;
  insert into messages (client_id, contact_id, enrollment_id, step_run_id, channel, direction, purpose, status, provider, subject, body)
  values (r.client_id, r.contact_id, r.id, v_step, 'email', 'out', 'transactional',
          case p_status when 'started' then 'sending' when 'done' then 'sent' else p_status end, 'gmail', 'Hi', 'Hi')
  returning id into v_message;
  update step_runs set message_id = v_message where id = v_step;
  return v_step;
end $$;
create function pg_temp.runs_of(p_workflow text, p_contact text) returns bigint
language sql as $$ select count(*) from enrollments e join workflows w on w.id = e.workflow_id where w.name = p_workflow and e.contact_id = pg_temp.c(p_contact) $$;
create function pg_temp.state(p_run bigint) returns text
language sql as $$ select e.status || ':' || coalesce(e.error_code, '-') || ':' || e.node_id || ':' || e.visit_no from enrollments e where e.id = p_run $$;
create function pg_temp.msgs(p_run bigint) returns text[]
language sql as $$ select array_agg(m.status || ':' || coalesce(m.error_code, '-') order by m.id) from messages m where m.enrollment_id = p_run $$;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f,
       pg_temp.wf('wl', 'late') as wl, pg_temp.wf('wo', 'onoff') as wo, pg_temp.wf('ws', 'self') as ws,
       null::bigint as r, null::bigint as r_step, null::bigint as r0, null::bigint as r2, null::bigint as r3, null::bigint as r4,
       null::bigint as r5, null::bigint as r6, null::bigint as r7, null::bigint as r8, null::bigint as r9, null::bigint as r10, null::bigint as old_msg_hvac, null::bigint as old_msg_funding;
grant select on fx to authenticated;

-- ---------------------------------------------------------------- the cron jobs
select is((select count(*) from cron.job where jobname in ('engine-tick', 'engine-maintenance')), 2::bigint, 'both engine jobs are scheduled');
select is((select command from cron.job where jobname = 'engine-tick'), 'select private.call_engine_tick()', 'the tick calls the engine');
select is((select schedule from cron.job where jobname = 'engine-tick'),
  case when (select string_to_array(extversion, '.')::int[] from pg_extension where extname = 'pg_cron') >= '{1,5}' then '30 seconds' else '* * * * *' end,
  'the tick runs every 30 seconds where pg_cron has second schedules (1.5 and later), else every minute');
select is((select schedule || ' ' || command from cron.job where jobname = 'engine-maintenance'), '17 3 * * * select private.engine_maintenance()',
  'maintenance runs nightly at 03:17 UTC');

-- With the Vault secrets missing the call does nothing. A local secret cannot break this: they are deleted in this transaction (EN6).
delete from vault.secrets where name in ('engine_url', 'worker_secret');
select is(private.call_engine_tick(), null, 'without Vault secrets the tick does nothing');
select vault.create_secret(E' http://host.docker.internal:3100/api/engine\n', 'engine_url');
select is(private.call_engine_tick(), null, 'with only engine_url nothing is called');
select vault.create_secret(E's3cret\r\n', 'worker_secret');
select isnt(private.call_engine_tick(), null, 'with both secrets a request is queued (sent only if this transaction committed)');
select is((select url || ' ' || (headers ->> 'Authorization') from net.http_request_queue order by id desc limit 1),
  'http://host.docker.internal:3100/api/engine Bearer s3cret', '... to the trimmed address, with the trimmed worker secret');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['private.call_engine_tick()', 'private.engine_maintenance()']) f, unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, false], 'no API role calls the tick or maintenance');
select ok(not has_function_privilege('service_role', 'private.engine_maintenance()', 'execute'), 'only the cron owner runs maintenance');

-- ---------------------------------------------------------------- EN39: only events after the switch-on start a run
select is((select enabled_at from workflows where id = (select wl from fx)), now(), 'switching a workflow on sets enabled_at');
select pg_temp.tag_event('e1', 'late', now() - interval '1 minute');
select pg_temp.tag_event('e2', 'late');
select pg_temp.match();
select is(pg_temp.runs_of('wl', 'e1'), 0::bigint, 'an event from before the workflow was switched on never starts a run');
select is(pg_temp.runs_of('wl', 'e2'), 1::bigint, 'one from after it does');
select is((select count(*) from private.automation_events where processed_at is null), 0::bigint, 'both events are processed');

-- wo was switched on an hour ago; an event while on starts a run; one made while it was off does not once it is back on
update workflows set enabled_at = now() - interval '1 hour' where id = (select wo from fx);
select pg_temp.tag_event('e3', 'onoff', now() - interval '30 minutes');
select pg_temp.match();
select is(pg_temp.runs_of('wo', 'e3'), 1::bigint, 'an event made while the workflow was on starts a run');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select workflow_set_enabled((select wo from fx), false);
reset role;
select is((select enabled_at from workflows where id = (select wo from fx)), now() - interval '1 hour', 'switching off keeps the last switch-on time');
select pg_temp.tag_event('e4', 'onoff', now() - interval '10 minutes');
set local role authenticated;
select workflow_set_enabled((select wo from fx), true);
reset role;
select is((select enabled_at from workflows where id = (select wo from fx)), now(), 'switching it back on moves enabled_at');
select pg_temp.match();
select is(pg_temp.runs_of('wo', 'e4'), 0::bigint, 'a re-enabled workflow ignores events from while it was off');
select pg_temp.tag_event('e4', 'onoff');
select pg_temp.match();
select is(pg_temp.runs_of('wo', 'e4'), 1::bigint, '... and starts on the next one');
select is((select count(*) from workflows where enabled and enabled_at is null), 0::bigint, 'every workflow that is on has its switch-on time');
select throws_ok($$update workflows set enabled_at = null where id = (select ws from fx)$$, '23514', null, 'a workflow that is on cannot lose it');
insert into workflows (client_id, name, draft, enabled) select a, 'direct', '{}', true from fx;
select is((select enabled_at from workflows where name = 'direct'), now(), 'a workflow inserted on gets it too');

-- ---------------------------------------------------------------- speed to lead: the tick keeps matching while a call reads a full batch
insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  select a, 'probe.none', 'db', 'none-' || i, 'contact', pg_temp.c('k'), pg_temp.c('k'), '{"match": {}}' from fx, generate_series(1, 60) i;
select is(engine_match_round(50) ->> 'read', '50', 'a round reports a full batch read');
select is(engine_match_round(50), '{"read": 10, "started": []}'::jsonb, '... then the rest, which start nothing');
select is(engine_match_round(50), '{"read": 0, "started": []}'::jsonb, 'an empty queue reads none');
select pg_temp.tag_event('e1', 'late');
create temp table round as select engine_match_round(50) as r;  -- the next statement sees the run it started
select is((select r -> 'started' from round), jsonb_build_array((select id from enrollments where contact_id = pg_temp.c('e1'))),
  'a round returns the runs it started');
select is((select array_agg(has_function_privilege(r, 'public.engine_match_round(integer)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'only the service role matches');

-- ---------------------------------------------------------------- EN46 (a): a self-trigger never pauses a run mid-send
update fx set r = pg_temp.run('k', 'active', null, now() + interval '2 minutes');
update fx set r_step = pg_temp.send(r, 'started');
select pg_temp.tag_event('k', 'self', now(), (select r from fx));
select pg_temp.match();
select is(pg_temp.state((select r from fx)), 'active:-:n_mail01:1', 'a run whose lease is live is not paused by its own event');
select is((select pause_pending from enrollments where id = (select r from fx)), 'SELF_TRIGGER', 'it is marked to pause');
select is(pg_temp.runs_of('ws', 'k'), 1::bigint, 'and its event starts no second run');
select is((select array_agg(kind || ':' || reason_code) from enrollment_events where enrollment_id = (select r from fx)), array['blocked:SELF_TRIGGER'],
  'the refused start is in its history');
select ok(engine_finish((select a from fx), (select r from fx), now() + interval '2 minutes', (select r_step from fx), 'done', 'gm-1', null, '{"node_id": "n_next01"}'),
  'the send in flight records its outcome and moves the run on');
select is((select count(*) from engine_claim(50) c where c.id = (select r from fx)), 0::bigint, 'the next claim does not hand the marked run out');
select is(pg_temp.state((select r from fx)), 'paused:SELF_TRIGGER:n_next01:2', '... it pauses at its next step boundary');
select is((select pause_pending from enrollments where id = (select r from fx)), null, '... the mark is gone');
select is((select count(*) from enrollment_events where enrollment_id = (select r from fx) and kind = 'paused' and reason_code = 'SELF_TRIGGER'), 1::bigint,
  '... with a paused line');
select is(pg_temp.msgs((select r from fx)), array['sent:-'], 'one message, sent');
-- a run whose lease has run out pauses at once, as before
update fx set r0 = pg_temp.run('x0', 'active', null, now() - interval '1 second');
select pg_temp.tag_event('x0', 'self', now(), (select r0 from fx));
select pg_temp.match();
select is(pg_temp.state((select r0 from fx)), 'paused:SELF_TRIGGER:n_mail01:1', 'a run whose lease ran out is paused by its own event at once');
-- a marked run whose lease ran out (its executor died mid-step) is paused by the next claim, never handed out
update fx set r8 = pg_temp.run('d8', 'active', null, now() - interval '1 second');
update enrollments set pause_pending = 'SELF_TRIGGER' where id = (select r8 from fx);
select is((select count(*) from engine_claim(50) c where c.id = (select r8 from fx)), 0::bigint, 'a marked run whose lease ran out is not handed out');
select is(pg_temp.state((select r8 from fx)) || ':' || coalesce((select pause_pending from enrollments where id = (select r8 from fx)), '-'),
  'paused:SELF_TRIGGER:n_mail01:1:-', '... the claim pauses it');
-- a marked run that ends in its own step keeps no mark
update fx set r9 = pg_temp.run('d9', 'active', null, now() + interval '2 minutes'), r10 = pg_temp.run('d10', 'active', null, now() + interval '2 minutes');
update enrollments set pause_pending = 'SELF_TRIGGER' where id in ((select r9 from fx), (select r10 from fx));
select ok(engine_stop((select a from fx), (select r9 from fx), now() + interval '2 minutes', 'exited', 'GOAL', '{}'), 'a marked run exits in its own step');
select ok((engine_apply((select a from fx), (select r10 from fx), now() + interval '2 minutes', 'n_mail01', 1, '{"kind": "none"}', '{"node_id": null}') ->> 'applied')::boolean,
  'another completes in its own step');
select is((select array_agg(e.status || ':' || coalesce(e.pause_pending, '-') order by e.id) from enrollments e where e.id in ((select r9 from fx), (select r10 from fx))),
  array['exited:-', 'completed:-'], 'a run that ends keeps no pause mark');

-- ---------------------------------------------------------------- EN46 (b): Retry and Skip never run a step again that may have happened
update fx set r2 = pg_temp.run('d2', 'paused', 'SELF_TRIGGER'), r3 = pg_temp.run('d3', 'paused', 'SELF_TRIGGER'),
              r4 = pg_temp.run('d4', 'failed', 'GMAIL_REFUSED'), r5 = pg_temp.run('d5', 'failed', 'DB_XX000');
select pg_temp.send(r2, 'done'), pg_temp.send(r3, 'started'), pg_temp.send(r4, 'failed'), pg_temp.send(r5, 'started') from fx;
-- leases their executors left behind
update enrollments set locked_until = now() + interval '1 minute' where id in ((select r2 from fx), (select r3 from fx), (select r4 from fx));
set local role authenticated;
select is(enrollment_retry(array[(select r from fx), (select r2 from fx), (select r4 from fx), (select r5 from fx)]), 4, 'the owner retries four runs');
select is(enrollment_skip(array[(select r3 from fx)]), 1, 'and skips one');
reset role;
select is((select wait from enrollments where id = (select r from fx)), '{}'::jsonb, 'Retry runs a step that never ran');
select is(pg_temp.state((select r2 from fx)) || ' ' || (select wait::text from enrollments where id = (select r2 from fx)), 'active:-:n_mail01:2 {"skip": true}',
  'Retry of a send that went out moves past it');
select is(pg_temp.msgs((select r2 from fx)), array['sent:-'], '... no second message');
select is((select wait from enrollments where id = (select r4 from fx)), '{}'::jsonb, 'Retry of a send that failed sends again');
select is((select status || ':' || error_code from step_runs where enrollment_id = (select r5 from fx)), 'unknown:INTERRUPTED',
  'Retry of a send begun and never recorded first records it as unknown');
select is(pg_temp.msgs((select r5 from fx)), array['unknown:INTERRUPTED'], '... its message too');
select is((select wait from enrollments where id = (select r5 from fx)), '{"skip": true}'::jsonb, '... then moves past it');
select is((select status || ':' || error_code from step_runs where enrollment_id = (select r3 from fx)), 'unknown:INTERRUPTED',
  'Skip records an interrupted send as unknown too');
select is(pg_temp.msgs((select r3 from fx)), array['unknown:INTERRUPTED'], '... with its message');
select is((select array_agg(kind || ':' || coalesce(reason_code, '-') || ':' || actor_user_id order by id) from enrollment_events where enrollment_id = (select r3 from fx)),
  array['step_unknown:INTERRUPTED:11111111-1111-1111-1111-111111111111', 'skipped:-:11111111-1111-1111-1111-111111111111'],
  '... and its history says so, with the person');
select is((select count(*) from enrollments where id in ((select r from fx), (select r2 from fx), (select r3 from fx), (select r4 from fx), (select r5 from fx))
             and locked_until is not null), 0::bigint, 'Retry and Skip clear an old lease');
select is(engine_apply((select a from fx), (select r4 from fx), now() + interval '1 minute', 'n_mail01', 2, '{"kind": "none"}', '{"node_id": "n_next01"}') ->> 'reason',
  'STALE', '... so an executor that outlived it cannot hold the run a person moved on');
select is(array[engine_finish((select a from fx), (select r3 from fx), now(), (select id from step_runs where enrollment_id = (select r3 from fx)), 'done', 'gm-late', null,
                              '{"node_id": "n_next01"}'),
                engine_finish((select a from fx), (select r5 from fx), now(), (select id from step_runs where enrollment_id = (select r5 from fx)), 'done', 'gm-late', null,
                              '{"node_id": "n_next01"}')],
  array[false, false], 'a send that Retry or Skip recorded as unknown cannot be finished later');
select is((select array_agg(s.status || ':' || s.error_code || ':' || m.status || ':' || m.error_code || ':' || coalesce(m.provider_id, '-') order by s.id)
           from step_runs s join messages m on m.id = s.message_id where s.enrollment_id in ((select r3 from fx), (select r5 from fx))),
  array['unknown:INTERRUPTED:unknown:INTERRUPTED:-', 'unknown:INTERRUPTED:unknown:INTERRUPTED:-'], '... its step run and message stay unknown');

-- ---------------------------------------------------------------- EN43: runs that keep stalling are listed
update fx set r6 = pg_temp.run('d6', 'active', null, now() - interval '1 second'), r7 = pg_temp.run('d7', 'active');
update enrollments set expired_leases = 5 where id = (select r6 from fx);
update enrollments set expired_leases = 9 where id = (select r7 from fx);
select is((select count(*) from engine_claim(50) c where c.id in ((select r6 from fx), (select r7 from fx))), 2::bigint, 'both runs are claimed');
select is((select array_agg(expired_leases order by id) from enrollments where id in ((select r6 from fx), (select r7 from fx))), array[6, 0],
  'a claim counts a lease that ran out, and starts again after a step that ended');
select is((select array_agg(enrollment_id) from private.engine_stalled_runs), array[(select r6 from fx)], 'a run whose lease ran out 6 times in a row is listed');
select is(
  (select bool_or(has_table_privilege(r, 'private.engine_stalled_runs', 'select')) from unnest(array['anon', 'authenticated', 'service_role']) r),
  false, 'no API role reads the list');

-- ---------------------------------------------------------------- maintenance and retention
do $$
declare
  v_month timestamp;
begin
  foreach v_month in array array[date_trunc('month', (now() - interval '14 months') at time zone 'UTC'),
                                 date_trunc('month', (now() - interval '12 months') at time zone 'UTC')] loop
    execute format('create table private.%I partition of public.enrollment_events for values from (%L) to (%L)',
                   'enrollment_events_' || to_char(v_month, 'YYYY_MM'), v_month at time zone 'UTC', (v_month + interval '1 month') at time zone 'UTC');
  end loop;
end $$;
insert into enrollment_events (client_id, kind, reason_code, created_at)
  select a, 'started', v.r, now() - v.age from fx cross join (values ('OLD14', interval '14 months'), ('OLD12', interval '12 months'),
                                                                     ('DEF15', interval '15 months'), ('DEF11', interval '11 months')) v (r, age);
select is((select count(*) from private.enrollment_events_default where reason_code in ('DEF15', 'DEF11')), 2::bigint, 'two history rows sit in the default partition');
-- the queue: processed and set aside 8 days ago, set aside 6 days ago, still waiting after 8 days
insert into private.automation_events (client_id, kind, source, external_id, payload, created_at, processed_at, error_code, not_before)
  select a, 'probe', 'db', v.x, '{"match": {"k": 1}, "vars": {"note": "kept"}}', now() - v.age, now() - v.done, v.err, v.nb
  from fx cross join (values ('done-8', interval '8 days', interval '8 days', null, null::timestamptz),
                             ('aside-8', interval '8 days', interval '8 days', '23514', null),
                             ('aside-6', interval '6 days', interval '6 days', '23514', null),
                             ('waiting-8', interval '8 days', null, null, now() + interval '1 day')) v (x, age, done, err, nb);
insert into cron.job_run_details (runid, jobid, username, command, status, start_time, end_time)  -- runids no real run takes
values (-1, 1, 'postgres', 'select 1', 'succeeded', now() - interval '8 days', now() - interval '8 days'),
       (-2, 1, 'postgres', 'select 1', 'succeeded', now() - interval '1 day', now() - interval '1 day');
insert into messages (client_id, channel, direction, purpose, status, body, created_at)
  select c, 'sms', 'out', 'transactional', 'sent', v.b, now() - v.age
  from fx cross join lateral (values (a, 'hvac-14', interval '14 months'), (a, 'hvac-12', interval '12 months'), (f, 'funding-14', interval '14 months'),
                             (f, 'funding-61', interval '61 months')) v (c, b, age);
update fx set old_msg_hvac = (select id from messages where body = 'hvac-14'), old_msg_funding = (select id from messages where body = 'funding-14');
insert into consents (client_id, contact_id, channel, purpose, status, captured_at, created_at)
  select a, pg_temp.c('k'), 'sms', 'transactional', 'granted', now() - interval '6 years', now() - interval '6 years' from fx;
insert into private.sms_suppressions (client_id, phone_sha256, source, created_at)
  select a, sha256('+12125550123'), 'stop', now() - interval '6 years' from fx;

-- A test event trigger stands in for a busy night: with test.drop = busy, the partition drop fails as lock_timeout makes it fail
-- (lock_not_available); with test.drop = observe, it records what the rest of maintenance had done when the drop began.
create function private.t10_drop_probe() returns event_trigger
language plpgsql as $$
begin
  if current_setting('test.drop', true) = 'busy' then
    raise exception 'enrollment_events is busy' using errcode = '55P03';
  end if;
  if current_setting('test.drop', true) = 'deadlock' then
    raise exception 'deadlock while dropping' using errcode = '40P01';
  end if;
  perform set_config('test.at_drop', (select count(*) from public.messages where body like 'hvac-14%') || ' '
                                     || (select count(*) from cron.job_run_details where end_time < now() - interval '7 days') || ' '
                                     || (select count(*) from private.automation_events where processed_at < now() - interval '7 days'), true);
end $$;
create event trigger t10_drop_probe on ddl_command_start when tag in ('DROP TABLE') execute function private.t10_drop_probe();

set local test.drop = busy;
select lives_ok($$select private.engine_maintenance()$$, 'maintenance completes when run history is too busy to drop a partition');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '14 months', 'YYYY_MM')), 1::bigint,
  '... the old partition waits for another night');
select is((select array_agg(reason_code order by reason_code) from enrollment_events where reason_code in ('OLD14', 'OLD12', 'DEF15', 'DEF11')),
  array['DEF11', 'OLD12', 'OLD14'], '... old history in the default partition goes anyway');
select is((select count(*) from pg_class where relname in (select 'enrollment_events_' || to_char(now() + make_interval(months => i), 'YYYY_MM') from generate_series(0, 2) i)),
  3::bigint, 'this month and the next two have partitions');
select is((select count(*) from private.automation_events where processed_at < now() - interval '7 days'), 0::bigint, 'processed events leave after 7 days');
select is((select array_agg(external_id || ' ' || payload::text order by external_id) from private.automation_events where source = 'db' and kind = 'probe'),
  array['aside-6 {"vars": {"note": "kept"}, "match": {"k": 1}}', 'waiting-8 {"match": {"k": 1}}'],
  'events set aside go after 7 days too, keeping their payload until then; a waiting event keeps only its match keys after 7 days');
select is((select count(*) from messages where id in ((select old_msg_hvac from fx), (select old_msg_funding from fx))), 1::bigint,
  'a 14-month-old message is deleted, except a funding client''s, kept 5 years');
select is((select array_agg(body order by body) from messages where body in ('hvac-14', 'hvac-12', 'funding-14', 'funding-61')),
  array['funding-14', 'hvac-12'], 'a funding client''s message older than 5 years goes too');
select is((select count(*) from cron.job_run_details where end_time < now() - interval '7 days'), 0::bigint, 'cron history is trimmed');
select is((select count(*) from cron.job_run_details where end_time = now() - interval '1 day'), 1::bigint, '... to 7 days');
select is((select count(*) from consents where captured_at = now() - interval '6 years') + (select count(*) from private.sms_suppressions where created_at = now() - interval '6 years'),
  2::bigint, 'consents and suppressions are never removed');

-- a deadlock while dropping is a busy night too (Task 10 re-review nit, Task 11 carry 11)
set local test.drop = deadlock;
select lives_ok($$select private.engine_maintenance()$$, 'maintenance completes when dropping a partition meets a deadlock');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '14 months', 'YYYY_MM')), 1::bigint,
  '... and the old partition waits for another night');

-- a quiet night: the drop runs, and last
set local test.drop = observe;
insert into messages (client_id, channel, direction, purpose, status, body, created_at)
  select a, 'sms', 'out', 'transactional', 'sent', 'hvac-14b', now() - interval '14 months' from fx;
insert into cron.job_run_details (runid, jobid, username, command, status, start_time, end_time)
values (-3, 1, 'postgres', 'select 1', 'succeeded', now() - interval '8 days', now() - interval '8 days');
insert into private.automation_events (client_id, kind, source, external_id, payload, created_at, processed_at)
  select a, 'probe', 'db', 'done-8b', '{}', now() - interval '8 days', now() - interval '8 days' from fx;
select lives_ok($$select private.engine_maintenance()$$, 'maintenance runs');
select is(current_setting('test.at_drop', true), '0 0 0', 'the partition drop runs last: old messages, cron history and events were already gone');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '14 months', 'YYYY_MM')), 0::bigint,
  'a partition older than 13 months is dropped');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '12 months', 'YYYY_MM')), 1::bigint,
  'a 12-month-old partition is kept');
select is((select array_agg(reason_code order by reason_code) from enrollment_events where reason_code in ('OLD14', 'OLD12', 'DEF15', 'DEF11')),
  array['DEF11', 'OLD12'], 'history older than 13 months is gone, from the default partition too; newer history stays');
select is(current_setting('lock_timeout'), '0', 'maintenance puts the lock timeout back');
drop event trigger t10_drop_probe;

select * from finish();
rollback;
