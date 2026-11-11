begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(18);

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

-- Disconnect for every connection (engine Task 26, EN28 16; built by Task 27, EN99). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2
-- Client A (agency 1), back-dated one day (EF10), with a google connection whose refresh token is in Vault as conn_google_<A>, a
-- connected stripe connection (the client's own Stripe account, acct_A), and a pending resend row whose key is already in Vault (a
-- connect that never finished, Task 20's carry: Disconnect clears it too).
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
  select a.id, 'A', now() - interval '1 day' from agencies a where a.name = 'agency-1';
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create temp table fx as select (select id from clients where name = 'A') as a;
grant select on fx to authenticated, service_role;

insert into connections (client_id, provider, status, account_ref, vault_secret_name)
select a, 'google', 'connected', 'owner@a.example', 'conn_google_' || a from fx
union all select a, 'stripe', 'connected', 'acct_A', null from fx
union all select a, 'resend', 'pending', null, 'conn_resend_' || a from fx;
select connection_secret_store(a, 'conn_google_' || a, 'refresh-token-a') from fx;
select connection_secret_store(a, 'conn_resend_' || a, 're_key_a') from fx;

-- ---------------------------------------------------------------- the brief's six

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select connection_disconnect((select a from fx), 'google')$$, 'CR007', null, 'staff cannot disconnect');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select throws_ok($$select connection_disconnect((select a from fx), 'google')$$, '42501', null, 'another agency cannot disconnect');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select ok(connection_disconnect((select a from fx), 'google'), 'an admin disconnects');
reset role;
select is((select count(*) from vault.secrets where name = 'conn_google_' || (select a from fx)), 0::bigint, 'the Vault secret is deleted in the same transaction');
select is((select action from audit_log order by id desc limit 1), 'connection.disconnected', 'the disconnect is audited');
select is((select after from audit_log order by id desc limit 1), '{"provider": "google"}'::jsonb, 'with the provider only');
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select ok(not connection_disconnect((select a from fx), 'google'), 'a second disconnect changes nothing');

-- ---------------------------------------------------------------- a connect that never finished (Task 20's carry)

select ok(connection_disconnect((select a from fx), 'resend'), 'a pending row is disconnected too');
reset role;
select is((select count(*) from vault.secrets where name = 'conn_resend_' || (select a from fx)), 0::bigint, 'and its saved key is deleted');

-- ---------------------------------------------------------------- Stripe: told first (Task 27 review M9)

-- A connected Stripe account is deauthorized at Stripe before its row goes (disconnectProvider); a member calling this function directly
-- cannot skip that: the row must first have been marked by the server after its deauthorize call (status invalid).
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select throws_ok($$select connection_disconnect((select a from fx), 'stripe')$$, 'PY003', null,
  'a connected Stripe account cannot be disconnected without telling Stripe first');
reset role;
select is((select status from connections where client_id = (select a from fx) and provider = 'stripe'), 'connected', 'the refusal deletes nothing');
set local role service_role;
update connections set status = 'invalid', last_error_code = 'STRIPE_DISCONNECTING' where client_id = (select a from fx) and provider = 'stripe';
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select ok(connection_disconnect((select a from fx), 'stripe'), 'once the server has told Stripe, the owner disconnects it');
reset role;
select is((select count(*) from connections where client_id = (select a from fx)), 0::bigint, 'no connection is left');
select is((select array_agg(after ->> 'provider' order by id) from audit_log where action = 'connection.disconnected'), array['google', 'resend', 'stripe'],
  'one audit row per disconnect');

-- ---------------------------------------------------------------- a client moved onto a funding pack after connecting Stripe (review M6)

-- PY001 refuses a new or reconnected stripe row there, yet the server can still mark the old one stopped, and the owner can remove it.
insert into clients (agency_id, name, created_at) select id, 'A2', now() - interval '1 day' from agencies where name = 'agency-1';
insert into connections (client_id, provider, status, account_ref) select id, 'stripe', 'connected', 'acct_A2' from clients where name = 'A2';
update clients set pack_key = 'funding' where name = 'A2';
set local role service_role;
select lives_ok($$update connections set status = 'invalid', last_error_code = 'STRIPE_DISCONNECTING' where provider = 'stripe' and account_ref = 'acct_A2'$$,
  'the server marks a funding client''s old Stripe connection stopped');
select throws_ok($$update connections set status = 'connected', last_error_code = null where provider = 'stripe' and account_ref = 'acct_A2'$$, 'PY001', null,
  'but cannot connect it again');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select ok(connection_disconnect((select id from clients where name = 'A2'), 'stripe'), 'and the owner disconnects it');
reset role;
select is((select count(*) from connections where account_ref = 'acct_A2'), 0::bigint, 'nothing is left of it');

select * from finish();
rollback;
