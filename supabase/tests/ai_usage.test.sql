begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task 33: what an AI step costs on Trifecta's key, per client per calendar month (UTC). ai_usage_add (service role) adds one call's
-- cost and answers the month's total; ai_step_facts (service role) gives the engine the add-on, the pack's AI rules and the cap.
-- Members read their clients' rows and never write them. Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- M owner of agency 1 (clients A, the agency's own Own, and Med with a hipaa pack), M2 owner of agency 2 (client C).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '22222222-2222-2222-2222-222222222222')) v (n, u) on v.n = a.name;
-- S: staff of agency 1, assigned to A
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies where name = 'agency-1';
insert into packs (key, version, name, archetype, definition) values
  ('t33-visit', 1, 'T33 visit', 'visit', '{"compliance_flags": ["review_requests"], "extensions": {"ai_scripts": {"jobs": ["Draft review responses"], "never": ["Hear a card number"]}}}'),
  ('t33-med', 1, 'T33 med', 'visit', '{"compliance_flags": ["hipaa"], "extensions": {}}');
insert into clients (agency_id, name, pack_key, pack_version, created_at)
  select a.id, v.c, v.p, 1, now() - interval '1 day' from agencies a
  join (values ('agency-1', 'A', 't33-visit'), ('agency-1', 'Own', null), ('agency-1', 'Med', 't33-med'), ('agency-2', 'C', 't33-visit')) v (n, c, p)
    on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
update agencies a set alert_client_id = c.id from clients c where c.agency_id = a.id and c.name = 'Own';
insert into client_billing (client_id, ai_addon) select id, 'growth' from clients where name in ('A', 'Med');
insert into messaging_settings (client_id) select id from clients where name = 'A';
update messaging_settings set ai_monthly_cap_cents = 500 where client_id = (select id from clients where name = 'A');

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from clients where name = 'Own') as own, (select id from clients where name = 'Med') as med;
grant select on fx to authenticated, service_role;

create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;

-- ---------------------------------------------------------------- the cap column

select col_default_is('public', 'messaging_settings', 'ai_monthly_cap_cents', '2000', 'the cap starts at $20.00 a month');
select throws_ok($$update messaging_settings set ai_monthly_cap_cents = -1 where client_id = (select a from fx)$$, '23514', null, 'a cap is never below zero');

-- ---------------------------------------------------------------- adding up

set local role service_role;
select is(ai_usage_add((select a from fx), 'claude-sonnet-5-5', 1200), 1200::bigint, 'the first call of the month is its cost');
select is(ai_usage_add((select a from fx), 'claude-haiku-5-5', 300), 1500::bigint, 'the next call adds to the month');
select is((select calls from ai_usage where client_id = (select a from fx)), 2, 'calls are counted');
select is((select month from ai_usage where client_id = (select a from fx)), date_trunc('month', now() at time zone 'utc')::date, 'the row is this UTC month');
select is(ai_usage_add((select c from fx), 'claude-sonnet-5-5', 7), 7::bigint, 'each client has its own total');
select throws_ok($$select ai_usage_add((select a from fx), 'claude-sonnet-5-5', -1)$$, '22023', null, 'a cost below zero is refused');
select throws_ok($$select ai_usage_add((select a from fx), 'gpt-5', 1)$$, '22023', null, 'a model that is not Claude is refused');
reset role;
-- last month's row is kept apart from this month's
insert into ai_usage (client_id, month, cost_microcents, calls)
  select a, (date_trunc('month', now() at time zone 'utc') - interval '1 month')::date, 999999, 3 from fx;

-- ---------------------------------------------------------------- the facts the engine reads

set local role service_role;
select is(ai_step_facts((select a from fx)) - 'never' - 'jobs',
  '{"addon": true, "tier": "growth", "hipaa": false, "used_microcents": 1500, "cap_cents": 500}'::jsonb,
  'a client with the add-on: its tier, this month''s use and its cap');
select is(ai_step_facts((select a from fx)) -> 'never', '["Hear a card number"]'::jsonb, 'the pack''s never lines');
select is(ai_step_facts((select a from fx)) -> 'jobs', '["Draft review responses"]'::jsonb, 'the pack''s jobs');
select is((ai_step_facts((select c from fx)) ->> 'addon')::boolean, false, 'a client without the add-on');
select is((ai_step_facts((select c from fx)) ->> 'cap_cents')::int, 2000, 'no sending rules yet: the default cap');
select is((ai_step_facts((select own from fx)) ->> 'addon')::boolean, true, 'the agency''s own client needs no add-on');
select is((ai_step_facts((select med from fx)) ->> 'hipaa')::boolean, true, 'a pack with the hipaa flag');
reset role;

-- ---------------------------------------------------------------- members

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*) from ai_usage), 2::bigint, 'a member reads the rows of the clients they reach (both months of A)');
select throws_ok($$update ai_usage set cost_microcents = 0$$, '42501', null, 'members cannot change the use');
select throws_ok($$select ai_usage_add((select a from fx), 'claude-sonnet-5-5', 1)$$, '42501', null, 'members cannot add to it');
select throws_ok($$select ai_step_facts((select a from fx))$$, '42501', null, 'members cannot read the engine''s facts');

-- ai_status: what the builder and the sending rules show any member who reaches the client; the tier to owners and admins only
select is(ai_status((select a from fx)), '{"addon": true, "tier": "growth", "used_microcents": 1500, "cap_cents": 500}'::jsonb, 'an owner sees the add-on, its tier, the use and the cap');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(ai_status((select a from fx)), '{"addon": true, "tier": null, "used_microcents": 1500, "cap_cents": 500}'::jsonb, 'staff see the add-on, the use and the cap, not the tier');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select ai_status((select a from fx))$$, '42501', null, 'another agency cannot');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select ai_status((select a from fx))$$, '42501', null, 'a session without MFA cannot');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((ai_status((select own from fx)) ->> 'addon')::boolean, true, 'the agency''s own client shows as having it');
reset role;

select * from finish();
rollback;
