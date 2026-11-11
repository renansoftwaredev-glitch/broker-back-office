begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(8);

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

-- Task 92-1 fix round 1 (review m2): members read every column of their clients' connections but hook_key, the random key in a webhook
-- address (Calendly, Authorize.net); only the service role reads it. Fixtures (superuser; rolled back at the end): owner O and staff S
-- (assigned to A) of one agency, client A with a Calendly connection that has a key. Back-dated one day (audit_settings).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
    (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at) select id, 'A', now() - interval '1 day' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into connections (client_id, provider, status, account_ref, vault_secret_name, hook_key)
  select id, 'calendly', 'connected', 'https://api.calendly.com/users/u1', 'conn_calendly_' || id, repeat('k', 32) from clients where name = 'A';

select ok(not has_column_privilege('authenticated', 'public.connections', 'hook_key', 'select')
          and has_column_privilege('authenticated', 'public.connections', 'status', 'select'),
  'members may read a connection''s status, never its hook_key');

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from connections where provider = 'calendly' and status = 'connected'), 1::bigint,
  'an owner still sees the client''s connection');
select lives_ok($$select id, client_id, provider, status, account_ref, scopes, vault_secret_name, last_error_code, next_poll_at,
                         poll_locked_until, poll_cursor, connected_by, created_at, updated_at from connections$$,
  'every other column is readable, as the app reads them');
select throws_ok($$select hook_key from connections$$, '42501', null, 'an owner cannot read the webhook address key');
select throws_ok($$select * from connections$$, '42501', null, 'nor all columns at once');
reset role;

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from connections), 1::bigint, 'assigned staff see the connection');
select throws_ok($$select hook_key from connections$$, '42501', null, 'assigned staff cannot read the key either');
reset role;

set local role service_role;
select is((select hook_key from connections where provider = 'calendly'), repeat('k', 32), 'the service role (the routes) reads it');
reset role;

select * from finish();
rollback;
