begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(66);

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

-- The partner portal (Task 94a; EN181, EN182): programs, partners and their people (staff read, owners and admins change, audited), and the
-- partner side's sign-in by link (one use, 15 minutes, 3 live, 10 tries per address per 15 minutes) and session reads filtered by partner.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day:
-- M = owner of agency 1 (funding client A, HVAC client H)   D = admin of agency 1   S = staff of agency 1, assigned to A
-- M2 = owner of agency 2 (funding client C)
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.c, v.p, now() - interval '1 day' from agencies a
  join (values ('agency-1', 'A', 'funding'), ('agency-1', 'H', 'hvac'), ('agency-2', 'C', 'funding')) v (n, c, p) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'H') as h, (select id from clients where name = 'C') as c,
       '11111111-1111-1111-1111-111111111111'::uuid as m;
grant select on fx to authenticated, service_role;

-- h(text): the SHA-256 a token or cookie is stored as
create function pg_temp.h(p text) returns bytea language sql immutable as $$ select extensions.digest(p, 'sha256') $$;
grant execute on function pg_temp.h(text) to authenticated, service_role;

-- ---------------------------------------------------------------- staff: the program

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.partner_program_save((select a from fx), 'Trifecta Funding', 'funding')$$, 'CR007', null, 'staff cannot start the program');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select public.partner_program_save((select a from fx), 'Trifecta Funding', 'funding')$$, '42501', null, 'not without MFA');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.partner_program_save((select h from fx), 'Northside partners', 'funding')$$, 'PD005', null, 'only a funding client runs a program (EN182)');
select throws_ok($$select public.partner_add((select a from fx), 'Lakeshore', 'iso', 'Dana', 'dana@example.com')$$, 'PD001', null, 'partners need the program first');
select lives_ok($$select public.partner_program_save((select a from fx), 'Trifecta Funding', 'funding')$$, 'the owner starts it');
select throws_ok($$select public.partner_program_save((select a from fx), 'Trifecta Funding', 'credit_repair')$$, '23514', null, 'funding is the only type for now');
reset role;
select ok((select code ~ '^[a-z0-9]{12}$' from partner_programs where client_id = (select a from fx)), 'the program gets a random 12-character code');
select is((select array[action, object_type, actor_user_id::text, after::text] from audit_log order by id desc limit 1),
  array['partner.program_saved', 'partner_program', (select m from fx)::text, '{"kind": "funding", "name": "Trifecta Funding"}'], 'starting it is audited');
-- agency 2's program, for the cross-program checks
insert into partner_programs (client_id, name) select c, 'Other program' from fx;

-- ---------------------------------------------------------------- staff: partners

set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select public.partner_add((select a from fx), ' Lakeshore Capital ', 'iso', 'Dana Whitfield', ' Dana@Example.com ')$$, 'an admin adds a partner');
select lives_ok($$select public.partner_add((select a from fx), 'Meridian Books', 'accountant', 'Priya Raman', 'priya@example.com')$$, 'and another');
select throws_ok($$select public.partner_add((select a from fx), 'Copycat', 'other', 'Someone', 'DANA@example.com')$$, 'PD006', null,
  'one email signs in for one partner of the program');
reset role;
select is((select array_agg(code || ' ' || name || ' ' || status order by id) from partners where client_id = (select a from fx)),
  array['P-0001 Lakeshore Capital active', 'P-0002 Meridian Books active'], 'codes count up per client; names are trimmed; partners start active');
select is((select email from partner_users where name = 'Dana Whitfield'), 'dana@example.com', 'emails are stored trimmed and lower-case');
select is((select count(*) from partners where name = 'Copycat'), 0::bigint, 'the refused add left nothing');
select is((select array[action, after ->> 'code', after ->> 'email'] from audit_log where action = 'partner.added' order by id limit 1),
  array['partner.added', 'P-0001', 'dana@example.com'], 'adding is audited');
insert into partners (client_id, code, name, kind) select c, 'P-0001', 'Agency two partner', 'iso' from fx;
insert into partner_users (client_id, partner_id, name, email) select c, (select id from partners where name = 'Agency two partner'), 'Zed', 'dana@example.com' from fx;

create temp table px as
select (select id from partners where name = 'Lakeshore Capital') as p1, (select id from partners where name = 'Meridian Books') as p2,
       (select id from partner_users where name = 'Dana Whitfield') as u1, (select id from partner_users where name = 'Priya Raman') as u2,
       (select code from partner_programs where client_id = (select a from fx)) as code,
       (select code from partner_programs where client_id = (select c from fx)) as code2;
grant select on px to authenticated, service_role;

-- who reads what
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from partners) + (select count(*) from partner_users) + (select count(*) from partner_programs), 5::bigint,
  'assigned staff read the client''s program, partners and people');
select throws_ok($$select public.partner_set_status((select a from fx), (select p1 from px), 'paused')$$, 'CR007', null, 'but change nothing');
select throws_ok($$insert into partners (client_id, code, name, kind) values ((select a from fx), 'P-9', 'x', 'iso')$$, '42501', null, 'nor write a row directly');
select throws_ok($$select count(*) from partner_login_links$$, '42501', null, 'members have no privilege on sign-in links');
select throws_ok($$select count(*) from partner_sessions$$, '42501', null, 'nor on sessions');
select throws_ok($$select count(*) from partner_sign_in_tries$$, '42501', null, 'nor on the sign-in tries');
select throws_ok($$select public.partner_session_read((select code from px), '\x00')$$, '42501', null, 'nor run the partner side''s functions');
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from partners where client_id = (select a from fx)) + (select count(*) from partner_users where client_id = (select a from fx))
          + (select count(*) from partner_programs where client_id = (select a from fx)), 0::bigint, 'another agency''s owner reads none of them');
select throws_ok($$select public.partner_update((select a from fx), (select p1 from px), 'Mine now', 'iso')$$, '42501', null, 'nor changes them');
reset role;
set local role anon;
select throws_ok($$select count(*) from partners$$, '42501', null, 'anon reads nothing');
select throws_ok($$select public.partner_sign_in_request((select code from px), 'dana@example.com', '1.2.3.4', '\x00')$$, '42501', null, 'and runs nothing');
reset role;

-- edits
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select public.partner_update((select a from fx), (select p1 from px), 'Lakeshore Capital Advisors', 'agency')$$, 'the owner renames a partner');
reset role;
select is((select array[action, before ->> 'name', after ->> 'name', after ->> 'kind'] from audit_log order by id desc limit 1),
  array['partner.updated', 'Lakeshore Capital', 'Lakeshore Capital Advisors', 'agency'], 'with before and after in the audit');

-- ---------------------------------------------------------------- the partner side: sign-in

set local role service_role;
create temp table r1 as select public.partner_sign_in_request((select code from px), ' DANA@example.com ', '10.0.0.1', pg_temp.h('t1')) as r;
select is((select r ->> 'result' from r1), 'sent', 'a real email gets a link');
select is((select array[r ->> 'to', r ->> 'name', r ->> 'program', r ->> 'client_id'] from r1),
  array['dana@example.com', 'Dana Whitfield', 'Trifecta Funding', (select a from fx)::text], 'with the address and names for the email');
select is(public.partner_sign_in_request((select code from px), 'nobody@example.com', '10.0.0.1', pg_temp.h('t-x')) ->> 'result', 'none', 'an unknown email gets none');
select is(public.partner_sign_in_request('nosuchprogram', 'dana@example.com', '10.0.0.1', pg_temp.h('t-y')) ->> 'result', 'none', 'so does an unknown program');
select is((select count(*) from partner_login_links), 1::bigint, 'and neither stores a link');
select is((select round(extract(epoch from expires_at - created_at))::int from partner_login_links), 900, 'a link lasts 15 minutes');
select is((select token_hash from partner_login_links), pg_temp.h('t1'), 'only the token''s hash is stored');

-- one use
select ok(not public.partner_sign_in_confirm((select code2 from px), pg_temp.h('t1'), pg_temp.h('s0')), 'another program''s page cannot use the link');
select ok(public.partner_sign_in_confirm((select code from px), pg_temp.h('t1'), pg_temp.h('s1')), 'the button uses the link');
select ok(not public.partner_sign_in_confirm((select code from px), pg_temp.h('t1'), pg_temp.h('s2')), 'once');
select is((select count(*) from partner_sessions), 1::bigint, 'one session started, stored by hash');
select is((select round(extract(epoch from expires_at - created_at) / 86400)::int from partner_sessions), 7, 'for 7 days');
reset role;
select ok((select last_sign_in_at is not null from partner_users where id = (select u1 from px)), 'staff see when the person last signed in');

-- the session reads only its own partner
set local role service_role;
select is(public.partner_session_read((select code from px), pg_temp.h('s1')),
  '{"email": "dana@example.com", "person": "Dana Whitfield", "partner": "Lakeshore Capital Advisors", "program": "Trifecta Funding", "partner_code": "P-0001",
    "earns": false}'::jsonb,
  'the session reads its own person, partner and program, and (Task 94d) whether the partner earns commission');
select is(public.partner_session_read((select code2 from px), pg_temp.h('s1')), null, 'never on another program''s address');
select is(public.partner_session_read((select code from px), pg_temp.h('s-unknown')), null, 'an unknown cookie reads nothing');

-- 15 minutes
select is(public.partner_sign_in_request((select code from px), 'dana@example.com', '10.0.0.2', pg_temp.h('t2')) ->> 'result', 'sent', 'a second link');
reset role;
update partner_login_links set expires_at = now() - interval '1 second' where token_hash = pg_temp.h('t2');
set local role service_role;
select ok(not public.partner_sign_in_confirm((select code from px), pg_temp.h('t2'), pg_temp.h('s3')), 'a link past its 15 minutes does not sign in');

-- 3 live per person
select is(array[public.partner_sign_in_request((select code from px), 'priya@example.com', '10.0.0.3', pg_temp.h('p1')) ->> 'result',
                public.partner_sign_in_request((select code from px), 'priya@example.com', '10.0.0.3', pg_temp.h('p2')) ->> 'result',
                public.partner_sign_in_request((select code from px), 'priya@example.com', '10.0.0.3', pg_temp.h('p3')) ->> 'result',
                public.partner_sign_in_request((select code from px), 'priya@example.com', '10.0.0.3', pg_temp.h('p4')) ->> 'result'],
  array['sent', 'sent', 'sent', 'none'], 'at most 3 live links per person; the fourth request makes none');
select is((select count(*) from partner_login_links where partner_user_id = (select u2 from px)), 3::bigint, 'three stored');
select throws_ok($$select public.partner_link_issue((select a from fx), (select u2 from px), pg_temp.h('p5'), (select m from fx))$$, 'PD007', null,
  'staff cannot send a fourth either');

-- 10 tries per address per 15 minutes
select is((select array_agg(public.partner_sign_in_request((select code from px), 'nobody@example.com', '10.9.9.9', pg_temp.h('z' || i)) ->> 'result')
           from generate_series(1, 11) i),
  array['none', 'none', 'none', 'none', 'none', 'none', 'none', 'none', 'none', 'none', 'limited'], 'the 11th request from one address in 15 minutes is refused');
select is(public.partner_sign_in_request((select code from px), 'nobody@example.com', '10.9.9.8', pg_temp.h('z12')) ->> 'result', 'none', 'another address still gets through');
reset role;
select ok((select bool_and(octet_length(ip_hash) = 32) from partner_sign_in_tries) and not exists (select 1 from partner_sign_in_tries where ip_hash = convert_to('10.9.9.9', 'UTF8')),
  'addresses are stored only as hashes');
update partner_sign_in_tries set at = now() - interval '16 minutes';
set local role service_role;
select is(public.partner_sign_in_request((select code from px), 'nobody@example.com', '10.9.9.9', pg_temp.h('z13')) ->> 'result', 'none', 'after 15 minutes it is allowed again');

-- staff send a link (service role, after the TypeScript admin check)
select is(public.partner_link_issue((select a from fx), (select u1 from px), pg_temp.h('st1'), (select m from fx)) ->> 'to', 'dana@example.com', 'staff send a sign-in link');
reset role;
select is((select array[action, object_id, actor_user_id::text] from audit_log order by id desc limit 1),
  array['partner.link_sent', (select p1 from px)::text, (select m from fx)::text], 'audited with the member');

-- ---------------------------------------------------------------- pause and email change end sessions and links

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select public.partner_set_status((select a from fx), (select p1 from px), 'paused')$$, 'the owner pauses a partner');
reset role;
select is((select count(*) from partner_sessions where partner_user_id = (select u1 from px)) + (select count(*) from partner_login_links where partner_user_id = (select u1 from px)),
  0::bigint, 'pausing ends its sessions and voids its links');
select is((select action from audit_log order by id desc limit 1), 'partner.paused', 'audited');
set local role service_role;
select is(public.partner_sign_in_request((select code from px), 'dana@example.com', '10.0.0.4', pg_temp.h('t4')) ->> 'result', 'none', 'a paused partner''s email gets none');
select throws_ok($$select public.partner_link_issue((select a from fx), (select u1 from px), pg_temp.h('t5'), (select m from fx))$$, 'PD002', null, 'and staff cannot send one');
reset role;

-- Priya signs in, then her email changes
set local role service_role;
select ok(public.partner_sign_in_confirm((select code from px), pg_temp.h('p1'), pg_temp.h('sp')), 'another person signs in');
select ok(public.partner_sign_in_confirm((select code from px), pg_temp.h('p2'), pg_temp.h('sp2')), 'and signs in again on another device');
select is(array[public.partner_session_read((select code from px), pg_temp.h('sp')) is null, public.partner_session_read((select code from px), pg_temp.h('sp2')) is null],
  array[true, false], 'signing in again ends the older session (one live session per person)');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select public.partner_user_update((select a from fx), (select u2 from px), 'Priya Raman', 'priya@meridian.example.com')$$, 'the owner changes her email');
reset role;
select is((select count(*) from partner_sessions where partner_user_id = (select u2 from px)) + (select count(*) from partner_login_links where partner_user_id = (select u2 from px)),
  0::bigint, 'a new email signs the person out and voids their links');
select is((select array[action, before ->> 'email', after ->> 'email'] from audit_log order by id desc limit 1),
  array['partner.user_updated', 'priya@example.com', 'priya@meridian.example.com'], 'audited with the old and new email');

select * from finish();
rollback;
