begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(61);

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

-- Fixtures (superuser; rolled back at the end).
-- M  = owner of agency 1 (clients A, B, D, E, F, G)   M2 = owner of agency 2 (client C)
-- Connections: A, B, C, E connected; D and G invalid; F has none. No sync jobs yet.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner'
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111'),
    ('agency-2', '22222222-2222-2222-2222-222222222222')) v (n, u) on v.n = a.name;
insert into clients (agency_id, name)
  select a.id, v.cn from agencies a
  join (values
    ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C'), ('agency-1', 'D'), ('agency-1', 'E'), ('agency-1', 'F'), ('agency-1', 'G')
  ) v (an, cn) on v.an = a.name;
insert into ghl_connections (client_id, ghl_location_id, status)
  select id, 'loc-' || name, case when name in ('D', 'G') then 'invalid' else 'connected' end from clients where name <> 'F';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'D') as d,
  (select id from clients where name = 'E') as e,
  (select id from clients where name = 'F') as f,
  (select id from clients where name = 'G') as g;
grant select on fx to authenticated, anon, service_role;

-- ---------------------------------------------------------------- catalog
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('ghl_connection_save', 'ghl_token_read', 'claim_sync_job')
     and p.prosecdef and p.proconfig @> array['search_path=""']),
  3::bigint, 'connection, token and claim functions are security definer with an empty search_path');
select is(
  (select array_agg(has_function_privilege(r.role, f.sig, 'execute') order by f.sig, r.role)
   from (values ('public.claim_sync_job()'), ('public.ghl_connection_save(bigint,text,text,uuid)'), ('public.ghl_token_read(bigint)')) f (sig)
   cross join (values ('anon'), ('authenticated'), ('service_role')) r (role)),
  array[false, false, true, false, false, true, false, false, true],
  'only service_role can execute the connection, token and claim functions');
select is(
  (select count(*) from pg_proc p
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('ghl_connection_save', 'ghl_token_read', 'claim_sync_job')
     and x.grantee = 0),
  0::bigint, 'PUBLIC has no execute on the connection, token and claim functions');
select is(
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'ghl_token_store'),
  0::bigint, 'the token is stored only together with its connection (ghl_token_store is gone)');
select ok(
  (select proretset from pg_proc where pronamespace = 'public'::regnamespace and proname = 'claim_sync_job'),
  'claim_sync_job returns a set: no job is an empty result, not a row of nulls');

-- ---------------------------------------------------------------- API roles are refused
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.ghl_token_read(1)$$, '42501', null, 'authenticated cannot read tokens');
select throws_ok($$select public.ghl_connection_save(1, 'loc', 'x')$$, '42501', null, 'authenticated cannot save a connection');
select throws_ok($$select * from public.claim_sync_job()$$, '42501', null, 'authenticated cannot claim jobs');
reset role;
set local role anon;
select throws_ok($$select public.ghl_token_read(1)$$, '42501', null, 'anon cannot read tokens');
select throws_ok($$select public.ghl_connection_save(1, 'loc', 'x')$$, '42501', null, 'anon cannot save a connection');
select throws_ok($$select * from public.claim_sync_job()$$, '42501', null, 'anon cannot claim jobs');
reset role;

-- ---------------------------------------------------------------- saving a connection (service_role)
set local role service_role;
select is(public.ghl_token_read((select a from fx)), null, 'a client with no stored token reads as null');
select lives_ok($$select public.ghl_connection_save((select a from fx), 'loc-A1', 'tok-one')$$, 'first save');
select is(public.ghl_token_read((select a from fx)), 'tok-one', 'the stored token reads back');
reset role;
create temp table first_secret as select id from vault.secrets where name = 'ghl_token_' || (select a from fx);
grant select on first_secret to service_role;
set local role service_role;
select lives_ok($$select public.ghl_connection_save((select a from fx), 'loc-A2', 'tok-two')$$, 'second save');
select is(public.ghl_token_read((select a from fx)), 'tok-two', 'saving again replaces the token');
select is(public.ghl_token_read((select b from fx)), null, 'tokens are per client');
select throws_ok($$select public.ghl_connection_save((select a from fx), 'loc', '   ')$$, '22023', null, 'a blank token is refused');
select throws_ok($$select public.ghl_connection_save((select a from fx), '  ', 'tok')$$, '22023', null, 'a blank location id is refused');
select throws_ok($$select public.ghl_connection_save(0, 'loc', 'tok')$$, 'CR003', null, 'an unknown client is refused with its own code');
select lives_ok($$select public.ghl_connection_save((select g from fx), 'loc-G2', 'tok-g')$$, 'save for a client whose connection was invalid');
reset role;

select is((select id from vault.secrets where name = 'ghl_token_' || (select a from fx)), (select id from first_secret),
  'saving again updates the same Vault secret');
select is((select count(*) from vault.secrets where name like 'ghl\_token\_%'), 2::bigint, 'one Vault secret per saved client (A and G), no duplicates');
select isnt(
  (select secret from vault.secrets where name = 'ghl_token_' || (select a from fx)),
  'tok-two', 'the token is encrypted at rest');
select is((select count(*) from ghl_connections where client_id = (select a from fx)), 1::bigint, 'one connection row per client after two saves');
select is(
  (select row(ghl_location_id, auth_type, status, vault_secret_id) from ghl_connections where client_id = (select a from fx)),
  (select row('loc-A2'::text, 'pit'::text, 'connected'::text, id) from vault.secrets where name = 'ghl_token_' || (select a from fx)),
  'the connection row has the new location, the PIT type, status connected, and the secret id');
select is((select status from ghl_connections where client_id = (select g from fx)), 'connected', 'saving makes an invalid connection connected again');
select ok((select last_checked_at is not null from ghl_connections where client_id = (select a from fx)), 'saving sets last_checked_at');

-- a client without a connection gets one, and deleting the client deletes the secret with it
set local role service_role;
select lives_ok($$select public.ghl_connection_save((select e from fx), 'loc-E2', 'tok-e')$$, 'save for client E');
reset role;
select is((select count(*) from vault.secrets where name = 'ghl_token_' || (select e from fx)), 1::bigint, 'client E has a secret');
delete from clients where id = (select e from fx);
select is((select count(*) from vault.secrets where name = 'ghl_token_' || (select e from fx)), 0::bigint,
  'deleting a client with a connection leaves no token behind');

-- a save that fails after the secret is written leaves neither half behind
create function public.zz_fail_save() returns trigger language plpgsql as $$
begin
  if new.ghl_location_id = 'boom' then raise exception 'boom'; end if;
  return new;
end;
$$;
create trigger zz_fail_save before insert or update on public.ghl_connections
  for each row execute function public.zz_fail_save();

set local role service_role;
select throws_ok($$select public.ghl_connection_save((select a from fx), 'boom', 'tok-lost')$$, 'P0001', null, 'a save whose connection write fails raises');
select is(public.ghl_token_read((select a from fx)), 'tok-two', 'a failed save leaves the old token');
select throws_ok($$select public.ghl_connection_save((select f from fx), 'boom', 'tok-f')$$, 'P0001', null, 'a failed first save raises');
reset role;
select is((select ghl_location_id from ghl_connections where client_id = (select a from fx)), 'loc-A2', 'a failed save leaves the old connection');
select is(
  (select count(*) from vault.secrets where name = 'ghl_token_' || (select f from fx))
  + (select count(*) from ghl_connections where client_id = (select f from fx)),
  0::bigint, 'a failed first save leaves no secret and no connection');
drop trigger zz_fail_save on public.ghl_connections;

-- ---------------------------------------------------------------- members can only enqueue a clean job
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by, cursor)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111', '{"phase":"done"}' from fx$$,
  '42501', null, 'member cannot pre-position a job with a cursor');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by, locked_until)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111', now() + interval '1 day' from fx$$,
  '42501', null, 'member cannot pre-lock a job');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by, started_at)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111', now() from fx$$,
  '42501', null, 'member cannot set started_at');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by, finished_at)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111', now() from fx$$,
  '42501', null, 'member cannot set finished_at');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by, error)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111', 'boom' from fx$$,
  '42501', null, 'member cannot set an error');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by, counts)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111', '{"contacts":5}' from fx$$,
  '42501', null, 'member cannot set counts');
select lives_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by)
    select a, 'export', 'contacts_only', 'queued', '11111111-1111-1111-1111-111111111111' from fx$$,
  'member can enqueue a clean job');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by)
    select a, 'import', 'full', 'queued', '11111111-1111-1111-1111-111111111111' from fx$$,
  '23505', null, 'one active job per client');
reset role;

-- ---------------------------------------------------------------- claim_sync_job
-- Jobs by id: A (queued, made by the member above), then C (queued, created_at long ago), D (queued, connection invalid),
-- B (done).
insert into sync_jobs (client_id, direction, mode, status, created_at)
  select c, 'import', 'full', 'queued', '2000-01-01' from fx;
insert into sync_jobs (client_id, direction, mode, status) select d, 'export', 'full', 'queued' from fx;
insert into sync_jobs (client_id, direction, mode, status) select b, 'export', 'full', 'done' from fx;

set local role service_role;
create temp table c1 as select * from public.claim_sync_job();
select is((select count(*) from c1), 1::bigint, 'a claim returns the job as one row');
select is((select client_id from c1), (select a from fx), 'claims the lowest job id first, not the oldest created_at');
select is((select status from c1), 'running', 'a claimed job is running');
select ok((select started_at is not null from c1), 'claiming sets started_at');
select is((select locked_until - now() from c1), interval '180 seconds', 'claiming locks the job for 180 seconds');
select is((select client_id from public.claim_sync_job()), (select c from fx), 'a locked job is skipped, so the next client''s job is claimed');
select is((select count(*) from public.claim_sync_job()), 0::bigint,
  'nothing else is claimable (A and C are locked, D has an invalid connection, B is done): an empty result');

reset role;
update ghl_connections set status = 'connected' where client_id = (select d from fx);
set local role service_role;
select is((select client_id from public.claim_sync_job()), (select d from fx), 'a job becomes claimable once its connection is connected');
select is((select count(*) from public.claim_sync_job()), 0::bigint, 'every job is locked again');

reset role;
update sync_jobs set locked_until = now() - interval '1 second', started_at = '2001-01-01' where client_id = (select a from fx);
set local role service_role;
create temp table c3 as select * from public.claim_sync_job();
select is((select client_id from c3), (select a from fx), 'a job whose lock ran out is claimed again');
select is((select started_at from c3), '2001-01-01'::timestamptz, 'a second claim keeps the original started_at');
select is((select locked_until - now() from c3), interval '180 seconds', 'a second claim locks for 180 seconds again');

reset role;
update ghl_connections set status = 'invalid' where client_id = (select c from fx);
update sync_jobs set locked_until = now() - interval '1 second' where client_id = (select c from fx);
set local role service_role;
select is((select count(*) from public.claim_sync_job()), 0::bigint, 'a job with an expired lock is not claimed while its connection is invalid');

reset role;
update ghl_connections set status = 'connected' where client_id = (select c from fx);
update sync_jobs set status = 'cancelled', locked_until = null where client_id = (select c from fx);
set local role service_role;
select is((select count(*) from public.claim_sync_job()), 0::bigint, 'a cancelled job is not claimed');

reset role;
update sync_jobs set status = 'failed', locked_until = null where client_id = (select c from fx);
delete from ghl_connections where client_id = (select a from fx);
update sync_jobs set locked_until = null where client_id = (select a from fx);
set local role service_role;
select is((select count(*) from public.claim_sync_job()), 0::bigint, 'a failed job, and a job whose client has no connection, are not claimed');

reset role;
update sync_jobs set status = 'queued', locked_until = null where client_id = (select c from fx);
set local role service_role;
select is((select client_id from public.claim_sync_job()), (select c from fx), 'a queued job with a connected client is claimed');
select is((select count(*) from sync_jobs where status = 'running'), 3::bigint, 'claiming changes only the claimed job');

reset role;
select * from finish();
rollback;
