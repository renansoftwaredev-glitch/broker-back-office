begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(36);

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

-- The client's own Twilio account (engine Task 27), its numbers, and the generic disconnect (Task 26's interface, built here, EN99).
-- Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2
-- Clients A, A2 and B (agency 1), C (agency 2), back-dated one day (EF10). A and A2 have a twilio connection with its Auth Token in
-- Vault and one number each; A and B share one Twilio account (EN28 6), each with its own Messaging Service. B registered A2P through
-- GoHighLevel and also has a twilio connection; A registered through Twilio.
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
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'A2'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'A2') as a2,
       (select id from clients where name = 'B') as b, (select id from clients where name = 'C') as c, null::bigint as bought;
grant select, update on fx to authenticated, service_role;

insert into messaging_settings (client_id, twilio_account_sid, messaging_service_sid, a2p_status, a2p_provider)
select a, 'AC' || repeat('a', 32), 'MG' || repeat('1', 32), 'approved', 'twilio' from fx
union all select a2, 'AC' || repeat('b', 32), 'MG' || repeat('3', 32), 'approved', 'twilio' from fx
union all select b, 'AC' || repeat('a', 32), 'MG' || repeat('2', 32), 'approved', 'ghl' from fx;
insert into connections (client_id, provider, status, account_ref, vault_secret_name)
select a, 'twilio', 'connected', 'AC' || repeat('a', 32), 'conn_twilio_' || a from fx
union all select a2, 'twilio', 'connected', 'AC' || repeat('b', 32), 'conn_twilio_' || a2 from fx
union all select b, 'twilio', 'connected', 'AC' || repeat('a', 32), 'conn_twilio_' || b from fx
union all select b, 'google', 'connected', null, null from fx;
select connection_secret_store(x.id, 'conn_twilio_' || x.id, repeat('f', 32)) from fx, lateral (values (fx.a), (fx.a2), (fx.b)) x (id);
insert into phone_numbers (client_id, provider, e164, provider_ref)
select a, 'twilio', '+13125550100', 'PN' || repeat('1', 32) from fx
union all select a2, 'twilio', '+13125550101', 'PN' || repeat('2', 32) from fx
union all select b, 'twilio', '+13125550102', 'PN' || repeat('3', 32) from fx;

-- ---------------------------------------------------------------- the account columns (superuser)

select has_column('public', 'messaging_settings', 'twilio_account_sid', 'the client''s own account SID replaces the subaccount column');
select hasnt_column('public', 'messaging_settings', 'twilio_subaccount_sid', 'no subaccount column is left');
select throws_ok($$update messaging_settings set messaging_service_sid = 'MG' || repeat('0', 32) where client_id in ((select a from fx), (select b from fx))$$,
  '23505', null, 'one Messaging Service belongs to one client');
select throws_ok($$update messaging_settings set twilio_account_sid = 'AC123' where client_id = (select a from fx)$$, '23514', null,
  'an account SID has Twilio''s shape');
select ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'messaging_settings' and indexdef like '%(twilio_account_sid)%'),
  'the account SID is indexed (the status route and two clients on one account look it up)');
select is((select count(*) from information_schema.column_privileges
           where table_schema = 'public' and table_name = 'messaging_settings' and grantee = 'authenticated'
             and column_name in ('twilio_account_sid', 'messaging_service_sid') and privilege_type in ('INSERT', 'UPDATE')),
  0::bigint, 'members cannot write the account or its service (the engine writes them after the admin check)');

-- ---------------------------------------------------------------- phone_numbers

select throws_ok($$insert into phone_numbers (client_id, provider, e164, provider_ref) select b, 'twilio', '+13125550199', 'PN' || repeat('1', 32) from fx$$,
  '23505', null, 'a number belongs to one client');
select throws_ok($$insert into phone_numbers (client_id, provider, e164, provider_ref) select a, 'twilio', '3125550199', 'PN' || repeat('9', 32) from fx$$,
  '23514', null, 'a number is stored in E.164');
select throws_ok($$insert into phone_numbers (client_id, provider, e164, provider_ref) select a, 'telnyx', '+13125550199', 'PN' || repeat('9', 32) from fx$$,
  '23514', null, 'only Twilio numbers for now');
select is((select bought_in_app from phone_numbers where provider_ref = 'PN' || repeat('1', 32)), false, 'a number is not bought in the app unless said');

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select is((select count(*) from phone_numbers), 1::bigint, 'staff read their client''s numbers');
select throws_ok($$insert into phone_numbers (client_id, provider, e164, provider_ref) select a, 'twilio', '+13125550199', 'PN' || repeat('1', 32) from fx$$,
  '42501', null, 'members cannot add a number');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select count(*) from phone_numbers), 0::bigint, 'another agency reads none');
reset role;

-- ---------------------------------------------------------------- deleting the connection (superuser): the token, the numbers, the account

delete from connections where client_id = (select a from fx) and provider = 'twilio';
select is((select count(*) from vault.secrets where name = 'conn_twilio_' || (select a from fx)), 0::bigint, 'disconnecting deletes the Auth Token');
select is((select count(*) from phone_numbers where client_id = (select a from fx)), 0::bigint, 'and the client''s numbers in Trifecta');
select is((select row(twilio_account_sid, messaging_service_sid, a2p_status)::text from messaging_settings where client_id = (select a from fx)), '(,,not_started)',
  'and its account, its service and its Twilio A2P state');
select is((select row(twilio_account_sid, messaging_service_sid, a2p_status)::text from messaging_settings where client_id = (select b from fx)),
  '(AC' || repeat('a', 32) || ',MG' || repeat('2', 32) || ',approved)', 'another client on the same Twilio account keeps its own');
select is((select count(*) from phone_numbers where client_id = (select b from fx)), 1::bigint, 'and its numbers');

delete from connections where client_id = (select b from fx) and provider = 'google';
select is((select count(*) from phone_numbers where client_id = (select b from fx)), 1::bigint, 'disconnecting another provider leaves the numbers');
delete from connections where client_id = (select b from fx) and provider = 'twilio';
select is((select row(twilio_account_sid, messaging_service_sid, a2p_status)::text from messaging_settings where client_id = (select b from fx)),
  '(,,approved)', 'an A2P registration made through another provider stays');

-- ---------------------------------------------------------------- connection_disconnect (Task 26's interface): owners and admins, after MFA

insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A2';
set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select connection_disconnect((select a2 from fx), 'twilio')$$, 'CR007', null, 'staff cannot disconnect');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select throws_ok($$select connection_disconnect((select a2 from fx), 'twilio')$$, '42501', null, 'another agency cannot disconnect');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal1"}';
select throws_ok($$select connection_disconnect((select a2 from fx), 'twilio')$$, '42501', null, 'an admin without MFA cannot disconnect');
reset role;
select is((select count(*) from connections where client_id = (select a2 from fx)), 1::bigint, 'a refused disconnect deletes nothing');

set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select ok(connection_disconnect((select a2 from fx), 'twilio'), 'an admin disconnects');
reset role;
select is((select count(*) from vault.secrets where name = 'conn_twilio_' || (select a2 from fx)), 0::bigint, 'the Vault secret is deleted in the same transaction');
select is((select count(*) from phone_numbers where client_id = (select a2 from fx)), 0::bigint, 'and the numbers, through the Twilio trigger');
select is((select array[action, actor_user_id::text, object_type, after::text, client_id::text] from audit_log order by id desc limit 1),
  array['connection.disconnected', '55555555-5555-5555-5555-555555555555', 'connection', '{"provider": "twilio"}', (select a2 from fx)::text],
  'the disconnect is audited, with the provider only');
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select ok(not connection_disconnect((select a2 from fx), 'twilio'), 'a second disconnect changes nothing');
reset role;

-- ---------------------------------------------------------------- a number bought in the app (service role, after the admin check in TypeScript)

set local role service_role;
update fx set bought = twilio_number_bought(fx.a, '+13125550177', 'PN' || repeat('7', 32), '11111111-1111-1111-1111-111111111111');
reset role;
select is((select row(client_id, e164, bought_in_app)::text from phone_numbers where id = (select bought from fx)),
  row((select a from fx), '+13125550177', true)::text, 'a bought number is stored as bought in the app');
select is((select array[action, actor_user_id::text, object_type, object_id, coalesce(after::text, '')] from audit_log order by id desc limit 1),
  array['messaging.number_bought', '11111111-1111-1111-1111-111111111111', 'phone_number', (select bought from fx)::text, ''],
  'buying a number is audited, with ids only');
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select throws_ok($$select twilio_number_bought((select a from fx), '+13125550178', 'PN' || repeat('8', 32), '11111111-1111-1111-1111-111111111111')$$,
  '42501', null, 'members cannot record a bought number');
reset role;

-- ---------------------------------------------------------------- functions

select is((select count(*) from pg_proc p
           where p.oid in ('private.twilio_disconnected()'::regprocedure, 'public.connection_disconnect(bigint, text)'::regprocedure,
                           'public.twilio_number_bought(bigint, text, text, uuid)'::regprocedure)
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']),
  3::bigint, 'the three are postgres-owned definers with an empty search_path');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'private.twilio_disconnected()', 'execute')), null, 'no API role runs the disconnect trigger''s function');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.connection_disconnect(bigint, text)', 'execute')), array['authenticated'], 'members call connection_disconnect');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.twilio_number_bought(bigint, text, text, uuid)', 'execute')), array['service_role'],
  'only the service role records a bought number');

select * from finish();
rollback;
