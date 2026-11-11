begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(42);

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

-- The AI usage meter and client_entitlements (plans plan Task 3, spec §7, §9.1): usage_counters, private.usage_month, private.usage_take,
-- public.usage_take and public.client_entitlements. Fixtures (superuser; rolled back at the end; clients back-dated so the settings audit
-- sees them as existing). Agency 1: M owner, D admin, S staff assigned to A. Its saved offer: Growth with only the calendar and no AI
-- tier, and AI Plus (`growth`) capped at 10 messages (its minutes keep the default 300). Clients: A (1 location) on Growth with its own AI
-- tier `growth`, A2 (2 locations) the same, N on Growth with no tier of its own (so no AI at all), F an own account (funding pack), Z in
-- Pacific/Kiritimati (UTC+14) with no plan row. Agency 2: M2 owner, client C.
-- The private schema is closed to API roles, so private.* calls run as superuser (`reset role` after pg_temp.as).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.n, v.p, v.tz, now() - interval '1 day'
  from agencies a
  join (values ('agency-1', 'A', null, 'UTC'), ('agency-1', 'A2', null, 'UTC'), ('agency-1', 'N', null, 'UTC'),
               ('agency-1', 'F', 'funding', 'UTC'), ('agency-1', 'Z', null, 'Pacific/Kiritimati'),
               ('agency-2', 'C', null, 'UTC')) v (an, n, p, tz) on v.an = a.name;
insert into locations (client_id, name)
  select c.id, v.l from clients c join (values ('A', 'loc-1'), ('A2', 'loc-1'), ('A2', 'loc-2')) v (n, l) on v.n = c.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into agency_offer (agency_id, plans, addons)
  select id,
    '{"growth": {"monthly_cents": 29700, "includes": ["calendar"], "ai_tier": null}}',
    '{"ai": {"growth": {"caps": {"ai_messages": 10}}}}'
  from agencies where name = 'agency-1';
-- plans: written by superuser, because these clients are made after the migration's launch backfill
insert into client_plans (client_id, plan_key, ai_tier, internal)
  select c.id, v.p, v.t, v.i
  from clients c
  join (values ('A', 'growth', 'growth', false), ('A2', 'growth', 'growth', false), ('N', 'growth', null, false), ('F', null, null, true)) v (n, p, t, i)
    on v.n = c.name;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'A2') as a2,
  (select id from clients where name = 'N') as n,
  (select id from clients where name = 'F') as f,
  (select id from clients where name = 'Z') as z,
  (select id from clients where name = 'C') as c;
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- the counter and the cap (superuser, as a definer would call it)
select is(private.usage_take((select a from fx), 'ai_messages', 9, false), 'ok', 'within the cap is ok');
select is(private.usage_take((select a from fx), 'ai_messages', 1, false), 'ok', 'exactly at the cap is ok');
select is(private.usage_take((select a from fx), 'ai_messages', 1, false), 'limit', 'beyond the cap is the limit');
select is((select used from usage_counters where client_id = (select a from fx) and metric = 'ai_messages'), 10::bigint, 'a refused request is not counted');
select is(private.usage_take((select a from fx), 'ai_voice_minutes', 400, true), 'limit', 'minutes beyond the cap answer limit');
select is((select used from usage_counters where client_id = (select a from fx) and metric = 'ai_voice_minutes'), 400::bigint, 'minutes are counted anyway, because a call already happened');
select is(private.usage_take((select a2 from fx), 'ai_messages', 20, false), 'ok', 'the cap is per location: 2 locations allow 2 x 10');
select is(private.usage_take((select a2 from fx), 'ai_messages', 1, false), 'limit', 'and no more than 2 x 10');
select is(private.usage_take((select n from fx), 'ai_messages', 1, false), 'limit', 'a client without an AI tier gets no AI use');
select is(private.usage_take((select z from fx), 'ai_messages', 1, false), 'limit', 'a client with no plan row gets no AI use');
select is(private.usage_take((select f from fx), 'ai_messages', 100000, false), 'ok', 'an own account is counted and never capped');
select is(private.usage_take((select a from fx), 'texts', 1, false), 'limit', 'an unregistered metric has no cap to use');
select throws_ok($$select private.usage_take((select a from fx), 'ai_messages', 0, false)$$, '22023', null, 'a quantity of 0 is refused');
select throws_ok($$select private.usage_take((select a from fx), 'ai_messages', 100001, false)$$, '22023', null, 'a quantity above 100,000 is refused');
select throws_ok($$select private.usage_take((select a from fx), 'AI messages', 1, false)$$, '22023', null, 'a metric that breaks the key pattern is refused');
select throws_ok($$select private.usage_take(-1, 'ai_messages', 1, false)$$, '42501', null, 'an unknown client is refused');
select is(private.usage_month((select z from fx), '2026-10-31 23:30:00+00'), '2026-11-01'::date, 'the month follows the client''s time zone, not UTC');
select is(private.usage_month((select a from fx), '2026-10-31 23:30:00+00'), '2026-10-01'::date, 'a UTC client is still in October');
select throws_ok($$insert into usage_counters (client_id, metric, month) select a, 'ai_messages', '2026-10-15' from fx$$, '23514', null, 'a counter''s month is the 1st');
select throws_ok($$insert into usage_counters (client_id, metric, month) select a, 'Ai messages', '2026-09-01' from fx$$, '23514', null, 'a counter''s metric follows the key pattern');
select throws_ok($$insert into usage_counters (client_id, metric, month, used) select a, 'ai_messages', '2026-09-01', -1 from fx$$, '23514', null, 'a counter never goes below 0');

-- ---------------------------------------------------------------- admin D (MFA done) gives A a bigger AI tier mid-month
do $$ begin perform pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2'); end $$;
select is(client_plan_set((select a from fx), 'growth', '{}', 'unlimited', false), false, 'an admin gives A AI Pro (5,000 messages, 1,500 minutes)');
reset role;
select is(private.usage_take((select a from fx), 'ai_messages', 1, false), 'ok', 'a bigger AI tier mid-month raises the cap for the month so far');
-- last month's use is its own row and is not counted this month
insert into usage_counters (client_id, metric, month, used) select a, 'ai_voice_minutes', '2000-01-01', 5 from fx;

-- ---------------------------------------------------------------- staff S (assigned to A, MFA done)
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2'); end $$;
select is((select usage -> 'ai_messages' from client_entitlements(array[(select a from fx)])), '{"used": 11, "included": 5000}'::jsonb, 'staff see usage and the cap, not prices');
select is((select usage -> 'ai_voice_minutes' from client_entitlements(array[(select a from fx)])), '{"used": 400, "included": 1500}'::jsonb,
  'a month''s use is this month''s counter only');
select is((select count(*) from client_entitlements(array[(select a from fx), (select c from fx)])), 1::bigint, 'only clients the caller reaches are returned');
select is((select count(*) from usage_counters), 0::bigint, 'staff read no counter');
select throws_ok($$select usage_take((select a from fx), 'ai_messages', 1)$$, '42501', null, 'a member cannot take usage through the API');
do $$ begin perform pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal1'); end $$;
select is((select count(*) from client_entitlements(array[(select a from fx)])), 0::bigint, 'no client without MFA');

-- ---------------------------------------------------------------- owner M
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select row(all_modules, usage -> 'ai_messages' ->> 'included')::text from client_entitlements(array[(select f from fx)])), '(t,)', 'an own account has everything and no cap');
select is((select usage -> 'ai_messages' ->> 'used' from client_entitlements(array[(select f from fx)])), '100000', 'an own account''s use is counted');
select is((select modules from client_entitlements(array[(select n from fx)])), '{automations,calendar,crm,inbox}'::text[], 'the modules are the core (the inbox too, Ruling EN260) and the plan''s, sorted');
select is((select usage from client_entitlements(array[(select n from fx)])), '{"ai_messages": {"used": 0, "included": 0}, "ai_voice_minutes": {"used": 0, "included": 0}}'::jsonb,
  'a client with no AI tier shows a cap of 0 on every metric');
select is((select count(*) from client_entitlements(array[(select a from fx), (select a from fx)])), 1::bigint, 'a listed client is returned once');
select is((select used from usage_counters where client_id = (select a from fx) and metric = 'ai_messages'), 11::bigint, 'an owner reads the counters');

-- ---------------------------------------------------------------- another agency's owner M2
do $$ begin perform pg_temp.as('22222222-2222-2222-2222-222222222222', 'aal2'); end $$;
select is((select array_agg(client_id) from client_entitlements(array[(select a from fx), (select c from fx)])), array[(select c from fx)], 'another agency reads only its own client');

-- ---------------------------------------------------------------- the service role (the engine)
reset role;
set local role service_role;
set local request.jwt.claims = '{"role": "service_role"}';
select is((select count(*) from client_entitlements(array[(select a from fx), (select c from fx)])), 2::bigint, 'the service role reads any listed client');
select is((select count(*) from client_entitlements(array[(select a from fx), -1])), 1::bigint, 'a listed id that is no client is dropped');
select is(usage_take((select a from fx), 'ai_messages', 1), 'ok', 'the service role takes usage');
reset role;

-- ---------------------------------------------------------------- catalog
select is((select array_agg(has_function_privilege(r, 'public.usage_take(bigint,text,integer,boolean)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, false, true], 'usage_take is for the service role only');
select is((select array_agg(has_function_privilege(r, 'public.client_entitlements(bigint[])', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, true, true], 'client_entitlements is for members and the service role');
select is((select count(*)
           from unnest(array['private.usage_take(bigint,text,integer,boolean)', 'private.usage_month(bigint,timestamptz)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  0::bigint, 'the private usage functions are not executable by API roles');

select * from finish();
rollback;
