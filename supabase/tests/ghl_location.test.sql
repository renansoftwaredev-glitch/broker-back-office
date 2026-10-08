begin;
create extension if not exists pgtap with schema extensions;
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

-- Ruling 47: one GHL location belongs to one client, and a client that changes its location starts its GHL mapping over.
-- Fixtures (superuser; rolled back at the end): clients A and B of one agency, each with sync_map rows.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name) select a.id, v.n from agencies a, (values ('A'), ('B')) v (n) where a.name = 'agency-1';
create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b;
grant select on fx to service_role;

set local role service_role;
select lives_ok($$select public.ghl_connection_save((select a from fx), 'loc-one', 'tok-a')$$, 'A connects to loc-one');
select lives_ok($$select public.ghl_connection_save((select b from fx), 'loc-b', 'tok-b')$$, 'B connects to loc-b');
reset role;
insert into sync_map (client_id, record_type, local_id, ghl_id)
  select f.a, v.t, v.l, v.g from fx f, (values ('contact', 1, 'ga1'), ('field', 2, 'gf2'), ('pipeline', 3, 'gp3')) v (t, l, g);
insert into sync_map (client_id, record_type, local_id, ghl_id) select b, 'contact', 1, 'gb1' from fx;

-- the same location again (a new token): the mapping stays
set local role service_role;
select lives_ok($$select public.ghl_connection_save((select a from fx), 'loc-one', 'tok-a2')$$, 'A saves loc-one again');
reset role;
select is((select count(*) from sync_map where client_id = (select a from fx)), 3::bigint, 'saving the same location keeps the mapping');

-- another location: the client's mapping is cleared in the same call, another client's is not
set local role service_role;
select lives_ok($$select public.ghl_connection_save((select a from fx), 'loc-two', 'tok-a3')$$, 'A changes to loc-two');
reset role;
select is((select ghl_location_id from ghl_connections where client_id = (select a from fx)), 'loc-two', 'the new location is saved');
select is((select count(*) from sync_map where client_id = (select a from fx)), 0::bigint, 'changing the location clears the client''s mapping');
select is((select count(*) from sync_map where client_id = (select b from fx)), 1::bigint, 'and leaves other clients'' mapping alone');

-- a location another client has is refused, and nothing changes
insert into sync_map (client_id, record_type, local_id, ghl_id) select a, 'contact', 1, 'ga1-new' from fx;
set local role service_role;
select throws_ok($$select public.ghl_connection_save((select a from fx), 'loc-b', 'tok-a4')$$, '23505', null,
  'a location already connected to another client is refused');
select throws_ok($$select public.ghl_connection_save((select a from fx), 'loc-b', 'tok-a4')$$, '23505', null,
  'also when the client keeps the token it has');
reset role;
select is((select array[ghl_location_id, (select count(*) from sync_map m where m.client_id = c.client_id)::text]
           from ghl_connections c where client_id = (select a from fx)),
  array['loc-two', '1'], 'the refused save leaves the location and the mapping as they were');
select is((select decrypted_secret from vault.decrypted_secrets where name = 'ghl_token_' || (select a from fx)), 'tok-a3',
  'and the token as it was');

-- while a sync job is queued or running, the location cannot change (the job's cursor belongs to the old mapping)
insert into sync_jobs (client_id, direction, mode, status) select a, 'export', 'full', 'queued' from fx;
set local role service_role;
select throws_ok($$select public.ghl_connection_save((select a from fx), 'loc-three', 'tok-a5')$$, 'CR004', null,
  'a queued job blocks a location change');
select lives_ok($$select public.ghl_connection_save((select a from fx), 'loc-two', 'tok-a5')$$,
  'but not a new token for the same location');
reset role;
update sync_jobs set status = 'cancelled' where client_id = (select a from fx);
set local role service_role;
select lives_ok($$select public.ghl_connection_save((select a from fx), 'loc-three', 'tok-a6')$$, 'a finished job does not block it');
reset role;

select is(
  (select indisunique from pg_index where indexrelid = 'public.ghl_connections_location_idx'::regclass),
  true, 'ghl_connections.ghl_location_id has a unique index');

-- CR004 race (P4): the check "no job is queued or running" must hold until the location is changed. A job insert takes a KEY SHARE lock
-- on the client row (its foreign key); FOR NO KEY UPDATE does not conflict with that, FOR UPDATE does. So the save must lock the
-- client row FOR UPDATE: a concurrent job insert then waits for the save, or the save waits for the job. One transaction cannot
-- race itself, so the test reads the lock mode the save leaves on the row (pgrowlocks).
create extension if not exists pgrowlocks with schema extensions;
insert into clients (agency_id, name) select id, 'C' from agencies where name = 'agency-1';
create temp table fc as select id from clients where name = 'C';
grant select on fc to service_role;
select is((select count(*) from extensions.pgrowlocks('public.clients') r join clients c on c.ctid = r.locked_row where c.id = (select id from fc))::int,
  0, 'before the save nothing holds a lock on the client row');
set local role service_role;
select public.ghl_connection_save((select id from fc), 'loc-c', 'tok-c');
reset role;
select is((select r.modes from extensions.pgrowlocks('public.clients') r join clients c on c.ctid = r.locked_row where c.id = (select id from fc)),
  array['For Update'], 'the save locks the client row FOR UPDATE, which a concurrent job insert cannot slip past');

select * from finish();
rollback;
