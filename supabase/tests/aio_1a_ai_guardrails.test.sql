begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions), as in demo_line.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(44);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- AIO-1 Part A (EN1000, EN1007): B3 the per-client AI switch (client_ai_off, ai_switch_set, audited), every model door's ai_run_begin refusing
-- AI001 while it is off, ai_step_facts' ai_off and timezone, the receptionist's entitlement check; B4 the run ledger (ai_runs, ai_run_begin,
-- ai_run_finish, owners and admins read it, 13 months); C609 demo_line_open, demo_prospect_live and demo_chat_begin refuse outside our agency.
-- Fixtures (superuser; rolled back): W owns 'own' (own_agency_id), M is its admin, S its staff on A; U owns 'outside'.
--   own: A (hvac, New York), O (hvac, a demo prospect); outside: B (hvac), D (hvac, a demo prospect saved before C608)
insert into auth.users (id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc'), ('dddddddd-dddd-dddd-dddd-dddddddddddd');
insert into agencies (name, is_demo) values ('own', false), ('outside', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('own', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'owner'), ('own', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'admin'),
               ('own', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'staff'), ('outside', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'owner')) v (n, u, r) on v.n = a.name;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'own');
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/New_York', 'hvac', now() - interval '400 days'
  from (values ('A', 'own'), ('O', 'own'), ('B', 'outside'), ('D', 'outside')) v (n, agency) join agencies a on a.name = v.agency;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, 'cccccccc-cccc-cccc-cccc-cccccccccccc' from clients c where c.name = 'A';
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Air', 'hvac' from clients where name in ('O', 'D');

create function pg_temp.c(p_name text) returns bigint language sql stable security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.as_member(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"aal2","role":"authenticated"}', p_user, p_user), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.owner() returns void language sql as $$ select pg_temp.as_member('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') $$;

-- ---------------------------------------------------------------- B3 the switch

select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
select throws_ok($$ select public.ai_switch_set(pg_temp.c('A'), false) $$, 'CR007', null, 'staff cannot turn AI off');
select pg_temp.as_member('dddddddd-dddd-dddd-dddd-dddddddddddd');
select throws_ok($$ select public.ai_switch_set(pg_temp.c('A'), false) $$, '42501', null, 'another agency''s owner cannot reach the client');
select pg_temp.owner();
select is(public.ai_switch_set(pg_temp.c('A'), false), true, 'the owner turns AI off with one press');
select is(public.ai_switch_set(pg_temp.c('A'), false), false, 'a second press changes nothing');
reset role;
select is((select turned_off_by::text from client_ai_off where client_id = pg_temp.c('A')), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'the row says who turned it off');
select is((select count(*)::int from audit_log where client_id = pg_temp.c('A') and action = 'ai.turned_off' and actor_user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
           and object_type = 'clients' and object_id = pg_temp.c('A')::text and after ->> 'ai' = 'off'), 1, 'turning it off is audited once, with who');
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
select is((select count(*)::int from client_ai_off), 1, 'staff on the client see that AI is off');
select throws_ok($$ insert into public.client_ai_off (client_id) values (pg_temp.c('B')) $$, '42501', null, 'no member writes the switch directly');
reset role;

select is(public.ai_step_facts(pg_temp.c('A')) ->> 'ai_off', 'true', 'ai_step_facts says AI is off');
select is(public.ai_step_facts(pg_temp.c('B')) ->> 'ai_off', 'false', 'and on for another client');
select is(public.ai_step_facts(pg_temp.c('A')) ->> 'timezone', 'America/New_York', 'ai_step_facts names the client''s time zone (B12)');
select throws_ok($$ select public.ai_run_begin(pg_temp.c('A'), 'workflow', 'workflow', 'claude-haiku-5-5') $$, 'AI001', 'AI is off for this client.', 'a model door is refused while AI is off');
select is((select count(*)::int from ai_runs), 0, 'and nothing is written');
select is(private.receptionist_blocked(pg_temp.c('A')), 'AI001', 'the receptionist is blocked while AI is off');

select pg_temp.as_member('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select is(public.ai_switch_set(pg_temp.c('A'), true), true, 'an admin turns AI back on');
reset role;
select is((select count(*)::int from client_ai_off), 0, 'the switch row is gone');
select is((select count(*)::int from audit_log where client_id = pg_temp.c('A') and action = 'ai.turned_on' and actor_user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
           and before ->> 'ai' = 'off' and after ->> 'ai' = 'on'), 1, 'turning it on is audited, with who');
select is(public.ai_step_facts(pg_temp.c('A')) ->> 'ai_off', 'false', 'ai_step_facts says AI is on again');
select isnt(private.receptionist_blocked(pg_temp.c('A')), 'AI001', 'the receptionist is not blocked by the switch once it is on');

-- ---------------------------------------------------------------- B4 the ledger

create temp table run_ids (n text, id bigint);
insert into run_ids select 'first', public.ai_run_begin(pg_temp.c('A'), 'workflow', 'workflow', 'claude-sonnet-5-5');
select is((select status from ai_runs where id = (select id from run_ids where n = 'first')), null, 'a row before the call, with no result yet');
select is((select door || ' ' || model || ' ' || (month = date_trunc('month', now() at time zone 'America/New_York')::date)::text from ai_runs
           where id = (select id from run_ids where n = 'first')), 'workflow claude-sonnet-5-5 true', 'the client, door, model and the client''s month');
select is(public.ai_run_finish(pg_temp.c('A'), (select id from run_ids where n = 'first'), 'ok', 'claude-sonnet-5-5', 120, 40, 98765, null), true, 'the result after');
select is(public.ai_run_finish(pg_temp.c('A'), (select id from run_ids where n = 'first'), 'error', 'claude-sonnet-5-5', 1, 1, 1, 'AI_BAD_OUTPUT'), false, 'once only');
select is((select status || ' ' || input_tokens || ' ' || output_tokens || ' ' || cost_microcents || ' ' || (finished_at is not null)::text
           from ai_runs where id = (select id from run_ids where n = 'first')), 'ok 120 40 98765 true', 'status, tokens, cost and the finish time kept');
select is(public.ai_run_finish(pg_temp.c('B'), (select id from run_ids where n = 'first'), 'ok', 'claude-sonnet-5-5', 1, 1, 1, null), false, 'never another client''s run');
insert into run_ids select 'second', public.ai_run_begin(pg_temp.c('A'), 'call_summary', 'call_summary', 'claude-haiku-5-5');
select throws_ok(format($$ select public.ai_run_finish(%s, %s, 'ok', 'claude-haiku-5-5', 1, 1, 1, 'AI_REFUSED') $$, pg_temp.c('A'), (select id from run_ids where n = 'second')),
                 '22023', null, 'an ok result carries no error code');
select throws_ok(format($$ select public.ai_run_finish(%s, %s, 'error', 'claude-haiku-5-5', 1, 1, 1, null) $$, pg_temp.c('A'), (select id from run_ids where n = 'second')),
                 '22023', null, 'a failure carries its error code');
select throws_ok(format($$ select public.ai_run_finish(%s, %s, 'lost', 'claude-haiku-5-5', 1, 1, 1, 'X') $$, pg_temp.c('A'), (select id from run_ids where n = 'second')),
                 '22023', null, 'only the five statuses');
select is(public.ai_run_finish(pg_temp.c('A'), (select id from run_ids where n = 'second'), 'refused', 'claude-haiku-5-5', 30, 2, 555, 'AI_REFUSED'), true, 'a refusal with its cost');
select throws_ok($$ select public.ai_run_begin(pg_temp.c('A'), 'Workflow!', 'workflow', 'claude-haiku-5-5') $$, '22023', null, 'a door is a plain name');
select throws_ok($$ select public.ai_run_begin(pg_temp.c('A'), 'workflow', 'workflow', 'gpt-4') $$, '22023', null, 'a Claude model only');
select is((select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'ai_runs'
           and column_name ~ '(prompt|answer|text|body|input$|output$)'), 0, 'no prompt or answer text is stored');

select pg_temp.owner();
select is((select count(*)::int from ai_runs), 2, 'the owner sees the client''s runs');
select pg_temp.as_member('cccccccc-cccc-cccc-cccc-cccccccccccc');
select is((select count(*)::int from ai_runs), 0, 'staff do not');
select pg_temp.as_member('dddddddd-dddd-dddd-dddd-dddddddddddd');
select is((select count(*)::int from ai_runs), 0, 'nor another agency''s owner');
reset role;

update ai_runs set started_at = now() - interval '13 months 1 day' where id = (select id from run_ids where n = 'first');
select private.ai_runs_trim();
select is((select count(*)::int from ai_runs), 1, 'runs older than 13 months are trimmed');
select is((select count(*)::int from cron.job where jobname = 'ai-runs-trim' and command = 'select private.ai_runs_trim()'), 1, 'daily');

-- ---------------------------------------------------------------- grants

select is((select string_agg(r || '=' || has_function_privilege(r, f, 'EXECUTE')::text, ',' order by f, r)
           from unnest(array['public.ai_run_begin(bigint, text, text, text)', 'public.ai_run_finish(bigint, bigint, text, text, bigint, bigint, bigint, text)',
                             'public.ai_switch_set(bigint, boolean)', 'public.demo_line_open()', 'public.ai_step_facts(bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
          'anon=false,authenticated=false,service_role=true,anon=false,authenticated=false,service_role=true,anon=false,authenticated=false,service_role=true,'
          'anon=false,authenticated=true,service_role=false,anon=false,authenticated=true,service_role=false',
          'the ledger and the facts are the service role''s; the switch and demo_line_open the members''');
select is((select string_agg(t || ':' || has_table_privilege('authenticated', t, 'INSERT')::text || has_table_privilege('authenticated', t, 'UPDATE')::text
                             || has_table_privilege('authenticated', t, 'DELETE')::text || has_table_privilege('anon', t, 'SELECT')::text, ',' order by t)
           from unnest(array['public.ai_runs', 'public.client_ai_off']) t),
          'public.ai_runs:falsefalsefalsefalse,public.client_ai_off:falsefalsefalsefalse', 'members only read the ledger and the switch; anon nothing');

-- ---------------------------------------------------------------- C609 the demo line

select pg_temp.owner();
select is(public.demo_line_open(), true, 'our own agency''s owner has the demo line');
select pg_temp.as_member('dddddddd-dddd-dddd-dddd-dddddddddddd');
select is(public.demo_line_open(), false, 'another agency''s owner does not');
select throws_ok($$ select public.demo_prospect_live(pg_temp.c('D')) $$, 'DM005', 'The demo line is not available for this agency.', 'an outside row never goes live');
reset role;
select throws_ok($$ select public.demo_chat_begin(pg_temp.c('D'), 'Sam') $$, 'DM005', 'The demo line is not available for this agency.', 'nor starts a chat');
update private.platform_settings set own_agency_id = null;
select pg_temp.owner();
select is(public.demo_line_open(), false, 'nobody has it while own_agency_id is unset');
reset role;

select * from finish();
rollback;
