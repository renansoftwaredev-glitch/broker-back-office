begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions), as in demo_line.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(49);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- AIO-1 Part A fix round 1 (EN1009) and item 12 (a switch per AI job): client_ai_jobs_off and ai_job_set (owners and admins, audited per flip),
-- ai_run_begin with the door's job (AI002 while it is off, AI001 still first, an unknown job refused), Auto-pilot's job its own switch,
-- ai_step_facts' jobs_off, the receptionist's check and its tools (receptionist_live), message_begin and ai_suggestion_store refusing an
-- Auto-pilot send or an auto-suggestion in flight, the sweep of runs with no result, the ledger's indexes and the grants.
-- Fixtures (superuser; rolled back): W owns 'own' (own_agency_id), M is its admin, S its staff on A; U owns 'outside'.
--   own: A (hvac, Ana with a text in), O (hvac, a demo prospect); outside: B (hvac)
insert into auth.users (id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc'), ('dddddddd-dddd-dddd-dddd-dddddddddddd');
insert into agencies (name, is_demo) values ('own', false), ('outside', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('own', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'owner'), ('own', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'admin'),
               ('own', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'staff'), ('outside', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'owner')) v (n, u, r) on v.n = a.name;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'own');
insert into clients (agency_id, name, timezone, pack_key)
  select a.id, v.n, 'America/New_York', 'hvac' from (values ('A', 'own'), ('O', 'own'), ('B', 'outside')) v (n, agency) join agencies a on a.name = v.agency;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, 'cccccccc-cccc-cccc-cccc-cccccccccccc' from clients c where c.name = 'A';
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Air', 'hvac' from clients where name = 'O';
insert into contacts (client_id, first_name, phone) select id, 'Ana', '+12125550142' from clients where name = 'A';
insert into messages (client_id, contact_id, channel, direction, status, body)
  select k.client_id, k.id, 'sms', 'in', 'received', 'Is Thursday still on?' from contacts k;

create function pg_temp.c(p_name text) returns bigint language sql stable security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.as_member(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"aal2","role":"authenticated"}', p_user, p_user), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.owner() returns void language sql as $$ select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') $$;
-- Auto-pilot's own send as autopilot.ts makes it (sendOneOff: no member, what it used, the text it answers)
create function pg_temp.auto_send() returns jsonb language sql stable as $$
  select jsonb_build_object('channel', 'sms', 'purpose', 'transactional', 'body', 'Yes, Thursday at 10.', 'request_id', gen_random_uuid(),
                            'ai_assist', 'auto', 'ai_sources', '{"keys": []}'::jsonb, 'reply_to', (select max(id) from public.messages)::text)
$$;
create function pg_temp.ana() returns bigint language sql stable security definer as $$ select id from public.contacts where first_name = 'Ana' $$;

-- ---------------------------------------------------------------- 12 the switches: owners and admins only, audited per flip

select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
select throws_ok($$ select public.ai_job_set(pg_temp.c('A'), 'call_summary', false) $$, 'CR007', null, 'a staff member cannot flip a job');
select pg_temp.as_member('dddddddd-dddd-dddd-dddd-dddddddddddd');
select throws_ok($$ select public.ai_job_set(pg_temp.c('A'), 'call_summary', false) $$, '42501', null, 'another agency''s owner cannot reach the client');
select pg_temp.owner();
select is(public.ai_job_set(pg_temp.c('A'), 'call_summary', false), true, 'the owner turns call summaries off');
select is(public.ai_job_set(pg_temp.c('A'), 'call_summary', false), false, 'a second press changes nothing');
select throws_ok($$ select public.ai_job_set(pg_temp.c('A'), 'autopilot', false) $$, '22023', null, 'Auto-pilot is its own switch (ai_replies_set), never a second one');
select throws_ok($$ select public.ai_job_set(pg_temp.c('A'), 'mind_reading', false) $$, '22023', null, 'only the AI jobs');
select throws_ok($$ select public.ai_job_set(pg_temp.c('A'), 'workflow', null) $$, '22023', null, 'on or off, said');
select is((select count(*)::int from client_ai_jobs_off), 1, 'the owner sees the job that is off');
reset role;
select is((select turned_off_by::text from client_ai_jobs_off where client_id = pg_temp.c('A') and job = 'call_summary'),
          'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'the row says who turned it off');
select is((select count(*)::int from audit_log where client_id = pg_temp.c('A') and action = 'ai.job_turned_off' and actor_user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
           and object_type = 'clients' and object_id = pg_temp.c('A')::text and after ->> 'job' = 'call_summary' and after ->> 'on' = 'false'), 1,
          'the flip is audited once, with who and which job');
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
select is((select count(*)::int from client_ai_jobs_off), 0, 'staff read no job switch');
select throws_ok($$ insert into public.client_ai_jobs_off (client_id, job) values (pg_temp.c('A'), 'workflow') $$, '42501', null, 'no member writes a switch directly');
reset role;

-- ---------------------------------------------------------------- 12 each job off stops that job only

select is(public.ai_step_facts(pg_temp.c('A')) -> 'jobs_off', '["call_summary"]'::jsonb, 'ai_step_facts names the jobs that are off');
select is(public.ai_step_facts(pg_temp.c('B')) -> 'jobs_off', '[]'::jsonb, 'none for another client');
select throws_ok($$ select public.ai_run_begin(pg_temp.c('A'), 'call_summary', 'call_summary', 'claude-haiku-5-5') $$, 'AI002', 'This AI job is off for this client.',
                 'a door of the job that is off is refused');
create temp table run_ids (n text, id bigint);
insert into run_ids select 'workflow', public.ai_run_begin(pg_temp.c('A'), 'workflow', 'workflow', 'claude-sonnet-5-5');
select isnt((select id from run_ids where n = 'workflow'), null, 'another job still runs');
select throws_ok($$ select public.ai_run_begin(pg_temp.c('A'), 'workflow', null, 'claude-haiku-5-5') $$, '22023', null, 'a door that names no job is refused (fail closed)');
select throws_ok($$ select public.ai_run_begin(pg_temp.c('A'), 'workflow', 'mind_reading', 'claude-haiku-5-5') $$, '22023', null, 'and one that names no known job');
select is((select count(*)::int from ai_runs where client_id = pg_temp.c('A')), 1, 'the refusals wrote nothing');
select is(to_regprocedure('public.ai_run_begin(bigint, text, text)'), null, 'the door without a job is gone');

-- the all-off switch still wins
select pg_temp.owner();
select ai_switch_set(pg_temp.c('A'), false);
reset role;
select throws_ok($$ select public.ai_run_begin(pg_temp.c('A'), 'call_summary', 'call_summary', 'claude-haiku-5-5') $$, 'AI001', 'AI is off for this client.',
                 'with all AI off, AI001 first');
select throws_ok($$ select public.ai_run_begin(pg_temp.c('A'), 'workflow', 'workflow', 'claude-haiku-5-5') $$, 'AI001', null, 'and every job stops');
select pg_temp.owner();
select ai_switch_set(pg_temp.c('A'), true);

-- back on: an admin
select pg_temp.as_member('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select is(public.ai_job_set(pg_temp.c('A'), 'call_summary', true), true, 'an admin turns call summaries back on');
reset role;
select is((select count(*)::int from client_ai_jobs_off), 0, 'the row is gone');
select is((select count(*)::int from audit_log where client_id = pg_temp.c('A') and action = 'ai.job_turned_on' and actor_user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
           and before ->> 'on' = 'false' and after ->> 'job' = 'call_summary' and after ->> 'on' = 'true'), 1, 'turning it on is audited, with who');
insert into run_ids select 'summary', public.ai_run_begin(pg_temp.c('A'), 'call_summary', 'call_summary', 'claude-haiku-5-5');
select isnt((select id from run_ids where n = 'summary'), null, 'the job runs again');

-- Auto-pilot's job is client_ai_replies.auto_pilot: off unless turned on (its default), as ever
select throws_ok($$ select public.ai_run_begin(pg_temp.c('A'), 'autopilot', 'autopilot', 'claude-haiku-5-5') $$, 'AI002', null, 'Auto-pilot off is its job off');
insert into client_ai_replies (client_id, auto_pilot, auto_suggest) values (pg_temp.c('A'), true, false);
insert into run_ids select 'autopilot', public.ai_run_begin(pg_temp.c('A'), 'autopilot', 'autopilot', 'claude-haiku-5-5');
select isnt((select id from run_ids where n = 'autopilot'), null, 'Auto-pilot on, its door runs');
select is(public.ai_step_facts(pg_temp.c('A')) -> 'jobs_off', '[]'::jsonb, 'jobs_off holds only the switches of this list (Auto-pilot''s is its own)');

-- ---------------------------------------------------------------- L1 Auto-pilot and the auto-suggestion in flight

select pg_temp.owner();
select ai_switch_set(pg_temp.c('A'), false);
reset role;
select throws_ok($$ select public.message_begin(pg_temp.c('A'), pg_temp.ana(), pg_temp.auto_send()) $$, 'AI001', null, 'Auto-pilot''s send is refused once AI is off');
select lives_ok($$ select public.message_begin(pg_temp.c('A'), pg_temp.ana(), pg_temp.auto_send() - 'ai_assist' - 'ai_sources' - 'reply_to') $$,
                'a send that is not Auto-pilot''s is not');
select throws_ok(format($$ select public.ai_suggestion_store(%s, (select id from public.conversations where client_id = %s), 'See you Thursday.', gen_random_uuid()) $$,
                        pg_temp.c('A'), pg_temp.c('A')), 'AI001', null, 'an auto-suggestion is not stored once AI is off');
select pg_temp.owner();
select ai_switch_set(pg_temp.c('A'), true);
select ai_job_set(pg_temp.c('A'), 'suggest', false);
select ai_replies_set(pg_temp.c('A'), false, false);
reset role;
select throws_ok($$ select public.message_begin(pg_temp.c('A'), pg_temp.ana(), pg_temp.auto_send()) $$, 'AI002', null, 'nor once Auto-pilot is off');
select throws_ok(format($$ select public.ai_suggestion_store(%s, (select id from public.conversations where client_id = %s), 'See you Thursday.', gen_random_uuid()) $$,
                        pg_temp.c('A'), pg_temp.c('A')), 'AI002', null, 'nor once Suggested replies is off');
select pg_temp.owner();
select ai_job_set(pg_temp.c('A'), 'suggest', true);
reset role;
select lives_ok(format($$ select public.ai_suggestion_store(%s, (select id from public.conversations where client_id = %s), 'See you Thursday.', gen_random_uuid()) $$,
                       pg_temp.c('A'), pg_temp.c('A')), 'back on, it is stored');

-- ---------------------------------------------------------------- L7 the receptionist and its tools

select pg_temp.owner();
select ai_job_set(pg_temp.c('A'), 'receptionist', false);
reset role;
select is(private.receptionist_blocked(pg_temp.c('A')), 'AI002', 'the receptionist off: a call takes the number''s own way');
create temp table chat as select public.demo_chat_begin(pg_temp.c('O'), 'Sam') as b;
select is((private.receptionist_live(pg_temp.c('O'), (select (b ->> 'session')::uuid from chat), 1)).id, (select (b ->> 'session')::uuid from chat),
          'a typed demo''s turn is live');
select pg_temp.owner();
select ai_job_set(pg_temp.c('O'), 'receptionist', false);
reset role;
select is((private.receptionist_live(pg_temp.c('O'), (select (b ->> 'session')::uuid from chat), 1)).id, (select (b ->> 'session')::uuid from chat),
          'a typed demo is the Demo line''s job, not the receptionist''s');
select pg_temp.owner();
select ai_job_set(pg_temp.c('O'), 'demo_line', false);
reset role;
select throws_ok(format($$ select private.receptionist_live(%s, %L, 1) $$, pg_temp.c('O'), (select b ->> 'session' from chat)), 'AI002', null,
                 'with its job off, a tool asked for in the running turn does not run');
select pg_temp.owner();
select ai_job_set(pg_temp.c('O'), 'demo_line', true);
select ai_switch_set(pg_temp.c('O'), false);
reset role;
select throws_ok(format($$ select private.receptionist_live(%s, %L, 1) $$, pg_temp.c('O'), (select b ->> 'session' from chat)), 'AI001', null,
                 'nor once AI is off');
-- only the tools stop: the call's lines are still saved and the call still closed (20261123092447)
select lives_ok(format($$ select public.receptionist_text_save(%s, %L, 1, '[]'::jsonb, '{}'::jsonb) $$, pg_temp.c('O'), (select b ->> 'session' from chat)),
                'a line is still saved once AI is off');
select is(public.receptionist_session_end(pg_temp.c('O'), (select (b ->> 'session')::uuid from chat), 1, '{"outcome": "answered"}'::jsonb), (select (b ->> 'call')::bigint from chat),
          'and the call is still closed');

-- ---------------------------------------------------------------- correctness L1, L2: stuck runs and the indexes

update ai_runs set started_at = now() - interval '31 minutes' where id = (select id from run_ids where n = 'workflow');
update ai_runs set started_at = now() - interval '10 minutes' where id = (select id from run_ids where n = 'summary');
select private.ai_runs_sweep();
select is((select status || ' ' || error_code || ' ' || (finished_at is not null)::text from ai_runs where id = (select id from run_ids where n = 'workflow')),
          'timeout NO_RESULT true', 'a run with no result after 30 minutes is closed as a timeout, NO_RESULT');
select is((select status from ai_runs where id = (select id from run_ids where n = 'summary')), null, 'a newer one is left running');
select is((select count(*)::int from cron.job where jobname = 'ai-runs-sweep' and schedule = '*/15 * * * *' and command = 'select private.ai_runs_sweep()'), 1,
          'every 15 minutes');
select is((select array_agg(indexname::text order by indexname) from pg_indexes where schemaname = 'public' and tablename = 'ai_runs'
           and indexname in ('ai_runs_client_month', 'ai_runs_client_door_started', 'ai_runs_open')),
          array['ai_runs_client_door_started', 'ai_runs_client_month', 'ai_runs_open'], 'the month count, the What filter and the sweep have their indexes');

-- ---------------------------------------------------------------- grants

select is((select string_agg(r || '=' || has_function_privilege(r, f, 'EXECUTE')::text, ',' order by f, r)
           from unnest(array['public.ai_job_set(bigint, text, boolean)', 'public.ai_run_begin(bigint, text, text, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
          'anon=false,authenticated=true,service_role=false,anon=false,authenticated=false,service_role=true',
          'members flip the switches; only the service role begins a run');
select is((select has_table_privilege('authenticated', 'public.client_ai_jobs_off', 'INSERT')::text || has_table_privilege('authenticated', 'public.client_ai_jobs_off', 'UPDATE')::text
                  || has_table_privilege('authenticated', 'public.client_ai_jobs_off', 'DELETE')::text || has_table_privilege('anon', 'public.client_ai_jobs_off', 'SELECT')::text),
          'falsefalsefalsefalse', 'members only read the switches; anon nothing');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('ai_job_known', 'ai_job_off', 'ai_runs_sweep')
             and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'))), 0,
          'the private helpers are no member''s');

select * from finish();
rollback;
