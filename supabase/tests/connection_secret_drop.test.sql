begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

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
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select connection_secret_drop((select a from fx), 'conn_calendly_' || (select a from fx))$$, '42501', null, 'members cannot call it');
reset role;

select * from finish();
rollback;
