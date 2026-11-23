begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(24);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration runs, manual use).
-- Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back. The delete sits in a guard
-- block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task DS-9 (C541, Ruling EN843): a typed demo client reaches no one.
--  * client_is_demo: true for a demo prospect's client to every member who reaches it (owner, admin, assigned staff) and the service role;
--    false for staff not assigned to it, an outsider, and any client with no prospect.
--  * send_gate: a demo client's text, email, outreach email and call are blocked first (DEMO_CLIENT, no fallback); a plain client's are not.
--  * call_start: a member's call on a demo client is refused (DEMO_CLIENT) and records no call; on a plain client it starts as before.
-- Fixtures (superuser; rolled back):
-- M = owner of agency 1   A = admin of agency 1   S = staff of agency 1, assigned to D   S0 = staff of agency 1, assigned to P   O = owner of agency 2
-- Agency 1: D (a demo prospect) and P (plain), each with one contact (a phone, an email, text consent) and a Twilio number, texts approved.
-- M has a cell for calls.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'), ('33333333-3333-3333-3333-333333333333');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone) select a.id, v.c, 'America/New_York' from agencies a join (values ('D'), ('P')) v (c) on a.name = 'agency-1';
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('D', '44444444-4444-4444-4444-444444444444'), ('P', '55555555-5555-5555-5555-555555555555')) v (n, u) on v.n = c.name;
insert into demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Comfort Air', 'hvac' from clients where name = 'D';
insert into contacts (client_id, first_name, phone, email, timezone)
  select id, 'k' || name, case name when 'D' then '+16105550100' else '+16105550142' end, lower(name) || '@example.com', 'America/New_York' from clients;
insert into consents (client_id, contact_id, channel, purpose, status)
  select k.client_id, k.id, 'sms', 'transactional', 'granted' from contacts k;
insert into messaging_settings (client_id, sms_provider, a2p_status, a2p_provider) select id, 'twilio', 'approved', 'twilio' from clients;
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', case name when 'D' then '+16105550900' else '+16105550901' end, 'PN' || md5(name) from clients;
insert into user_call_settings (user_id, mode, cell_e164) values ('11111111-1111-1111-1111-111111111111', 'phone', '+13125550190');

create temp table fx as
select (select id from clients where name = 'D') as d, (select id from clients where name = 'P') as p,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'D') as dk,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'P') as pk,
       (select n.id from phone_numbers n join clients c on c.id = n.client_id where c.name = 'D') as dn,
       (select n.id from phone_numbers n join clients c on c.id = n.client_id where c.name = 'P') as pn;
grant select on fx to authenticated, service_role;

create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"aal2","role":"authenticated"}', p_user, p_user), true);
  select set_config('role', 'authenticated', true);
$$;
-- the gate as message_begin and call_start call it (superuser: it is private); noon on a weekday, outside quiet hours
create function pg_temp.gate(p_client bigint, p_contact bigint, p_channel text, p_purpose text default 'transactional', p_outreach jsonb default null) returns jsonb language sql as $$
  select private.send_gate(p_client, p_contact, p_channel, p_purpose, null, null, null, true, '2026-11-16 17:00Z', p_outreach);
$$;
create function pg_temp.call(p_client bigint, p_contact bigint, p_number bigint) returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  return public.call_start(p_client, p_contact, p_number, repeat('ab', 32), true, 'phone');
end;
$$;
create function pg_temp.grants(p_fn text) returns text language sql as $$
  select (p.prosecdef, coalesce(p.proconfig @> array['search_path=""'], false), has_function_privilege('anon', p.oid, 'execute'),
          has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute'))::text
  from pg_proc p where p.oid = to_regprocedure(p_fn);
$$;

-- ---------------------------------------------------------------- client_is_demo

select is(pg_temp.grants('public.client_is_demo(bigint)'), '(t,t,f,t,t)', 'client_is_demo: members and the service role, definer, empty search path');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(client_is_demo((select d from fx)), true, 'the owner: the demo prospect''s client is a demo');
select is(client_is_demo((select p from fx)), false, 'the owner: a client with no prospect is not');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(client_is_demo((select d from fx)), true, 'an admin, who cannot read demo_prospects, is told too');
select is((select count(*) from demo_prospects), 0::bigint, '... (demo_prospects stays owner-read)');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(client_is_demo((select d from fx)), true, 'staff assigned to the demo client are told');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(client_is_demo((select d from fx)), false, 'staff not assigned to it are not');
select is(client_is_demo((select p from fx)), false, '... nor about their own plain client');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(client_is_demo((select d from fx)), false, 'an outsider is not');
reset role;
set local role service_role;
select is(client_is_demo((select d from fx)), true, 'the service role is told');
reset role;

-- ---------------------------------------------------------------- send_gate

select is(pg_temp.gate((select d from fx), (select dk from fx), 'sms') ->> 'reason', 'DEMO_CLIENT', 'a demo client''s text is blocked as a demo''s');
select is(pg_temp.gate((select d from fx), (select dk from fx), 'sms') - 'first_sms', '{"decision": "block", "reason": "DEMO_CLIENT", "fallback": "none"}'::jsonb,
          '... blocked, with no email offer and no task');
select is(pg_temp.gate((select d from fx), (select dk from fx), 'email') ->> 'reason', 'DEMO_CLIENT', 'its email is blocked');
select is(pg_temp.gate((select d from fx), (select dk from fx), 'email', 'marketing') ->> 'reason', 'DEMO_CLIENT', 'its marketing email is blocked');
select is(pg_temp.gate((select d from fx), (select dk from fx), 'voice') ->> 'reason', 'DEMO_CLIENT', 'its call is blocked');
select is(pg_temp.gate((select d from fx), (select dk from fx), 'email', 'outreach', '{}') ->> 'reason', 'DEMO_CLIENT', 'its outreach email is blocked first');
select is(pg_temp.gate((select p from fx), (select pk from fx), 'sms') ->> 'decision', 'send', 'a plain client''s text goes as before');
select is(pg_temp.gate((select p from fx), (select pk from fx), 'email') ->> 'decision', 'send', '... and its email');
select is(pg_temp.gate((select p from fx), (select pk from fx), 'voice') ->> 'decision', 'send', '... and its call');
select isnt(pg_temp.gate((select p from fx), (select pk from fx), 'email', 'outreach', '{}') ->> 'reason', 'DEMO_CLIENT', '... and its outreach email meets its own checks');

-- ---------------------------------------------------------------- call_start

select is(pg_temp.call((select d from fx), (select dk from fx), (select dn from fx)), '{"refused": "DEMO_CLIENT"}'::jsonb, 'the owner''s Call on a demo contact is refused');
reset role;
select is((select count(*) from calls where client_id = (select d from fx)), 0::bigint, '... and records no call');
select ok(pg_temp.call((select p from fx), (select pk from fx), (select pn from fx)) ? 'call_id', 'a plain client''s Call starts as before');
reset role;
select is((select count(*) from calls where client_id = (select p from fx)), 1::bigint, '... and records its call');

select * from finish();
rollback;
