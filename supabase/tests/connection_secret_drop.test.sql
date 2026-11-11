begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(9);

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

-- Task 92-1 fix round 3 (re-review R1-m2): a Calendly connect whose row was disconnected while Calendly answered deletes the secret it
-- has just stored, and only one that no connection names. Fixtures (superuser; rolled back at the end): clients A and B, back-dated.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, created_at) select id, v.n, now() - interval '1 day' from agencies, (values ('A'), ('B')) v (n);
create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b;
grant select on fx to service_role, authenticated;

set local role service_role;
select isnt(connection_secret_store((select a from fx), 'conn_calendly_' || (select a from fx), 'orphan'), null, 'a connect stores its token');
select is(connection_secret_drop((select a from fx), 'conn_calendly_' || (select a from fx)), true, 'with no connection naming it, it is dropped');
select is(connection_secret_read((select a from fx), 'conn_calendly_' || (select a from fx)), null, '... and is gone');
insert into connections (client_id, provider, status, vault_secret_name) select a, 'calendly', 'connected', 'conn_calendly_' || a from fx;
select connection_secret_store((select a from fx), 'conn_calendly_' || (select a from fx), 'live');
select is(connection_secret_drop((select a from fx), 'conn_calendly_' || (select a from fx)), false, 'a secret a connection names is kept');
select throws_ok($$select connection_secret_drop((select a from fx), 'conn_calendly_' || (select b from fx))$$, '22023', null,
  'another client''s secret is refused');
reset role;

-- Fix round 4 (re-review 2 R2-m1): only a Calendly token's name is taken; a live "Webhooks in" endpoint's secret (conn_hook_<id>), which no
-- connection row ever names, is refused and kept, and so is any other provider's
insert into webhook_endpoints (client_id, direction, name, public_id) select a, 'in', 'Site form', rpad('dropcheck', 24, 'x') from fx;
create temp table hook as select id from webhook_endpoints where public_id = rpad('dropcheck', 24, 'x');
grant select on hook to service_role, authenticated;
set local role service_role;
select connection_secret_store((select a from fx), 'conn_hook_' || (select id from hook), 'endpoint-secret');
select throws_ok($$select connection_secret_drop((select a from fx), 'conn_hook_' || (select id from hook))$$, '22023', null,
  'a webhook endpoint''s secret is refused');
select is(connection_secret_read((select a from fx), 'conn_hook_' || (select id from hook)), 'endpoint-secret', '... and survives');
select throws_ok($$select connection_secret_drop((select a from fx), 'conn_twilio_' || (select a from fx))$$, '22023', null,
  'so is another provider''s secret');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select connection_secret_drop((select a from fx), 'conn_calendly_' || (select a from fx))$$, '42501', null, 'members cannot call it');
reset role;

select * from finish();
rollback;
