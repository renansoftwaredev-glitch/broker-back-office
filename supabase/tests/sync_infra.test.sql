begin;
create extension if not exists pgtap with schema extensions;
select plan(45);

-- Fixtures (superuser; rolled back at the end).
-- M  = owner of agency 1 (clients A, B, D, E)   M2 = owner of agency 2 (client C)
-- Connections: A, B, C, E connected; D invalid. No sync jobs yet.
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
  join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C'), ('agency-1', 'D'), ('agency-1', 'E')) v (an, cn) on v.an = a.name;
insert into ghl_connections (client_id, ghl_location_id, status)
  select id, 'loc-' || name, case name when 'D' then 'invalid' else 'connected' end from clients;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'D') as d,
  (select id from clients where name = 'E') as e;
grant select on fx to authenticated, anon, service_role;
create temp table ids (n int, id uuid);
grant all on ids to service_role;

-- ---------------------------------------------------------------- catalog
select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('ghl_token_store', 'ghl_token_read', 'claim_sync_job')
     and p.prosecdef and p.proconfig @> array['search_path=""']),
  3::bigint, 'token and claim functions are security definer with an empty search_path');
select is(
  (select array_agg(has_function_privilege(r.role, f.sig, 'execute') order by f.sig, r.role)
   from (values ('public.claim_sync_job()'), ('public.ghl_token_read(bigint)'), ('public.ghl_token_store(bigint,text)')) f (sig)
   cross join (values ('anon'), ('authenticated'), ('service_role')) r (role)),
  array[false, false, true, false, false, true, false, false, true],
  'only service_role can execute the token and claim functions');
select is(
  (select count(*) from pg_proc p
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('ghl_token_store', 'ghl_token_read', 'claim_sync_job')
     and x.grantee = 0),
  0::bigint, 'PUBLIC has no execute on the token and claim functions');

-- ---------------------------------------------------------------- API roles are refused
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select public.ghl_token_read(1)$$, '42501', null, 'authenticated cannot read tokens');
select throws_ok($$select public.ghl_token_store(1, 'x')$$, '42501', null, 'authenticated cannot store tokens');
select throws_ok($$select public.claim_sync_job()$$, '42501', null, 'authenticated cannot claim jobs');
reset role;
set local role anon;
select throws_ok($$select public.ghl_token_read(1)$$, '42501', null, 'anon cannot read tokens');
select throws_ok($$select public.ghl_token_store(1, 'x')$$, '42501', null, 'anon cannot store tokens');
select throws_ok($$select public.claim_sync_job()$$, '42501', null, 'anon cannot claim jobs');
reset role;

-- ---------------------------------------------------------------- token vault (service_role)
set local role service_role;
select is(public.ghl_token_read((select a from fx)), null, 'a client with no stored token reads as null');
insert into ids select 1, public.ghl_token_store((select a from fx), 'tok-one');
select is(public.ghl_token_read((select a from fx)), 'tok-one', 'the stored token reads back');
insert into ids select 2, public.ghl_token_store((select a from fx), 'tok-two');
select is(public.ghl_token_read((select a from fx)), 'tok-two', 'storing again replaces the token');
select is(public.ghl_token_read((select b from fx)), null, 'tokens are per client');
select throws_ok($$select public.ghl_token_store((select a from fx), '   ')$$, '22023', null, 'a blank token is refused');
select throws_ok($$select public.ghl_token_store(0, 'tok')$$, 'CR003', null, 'an unknown client is refused with its own code');
reset role;

select is((select id from ids where n = 2), (select id from ids where n = 1), 'storing again updates the same Vault secret');
select is((select count(*) from vault.secrets where name like 'ghl\_token\_%'), 1::bigint, 'one Vault secret per client, no duplicates');
select is(
  (select name from vault.secrets where id = (select id from ids where n = 1)),
  'ghl_token_' || (select a from fx), 'the secret is named ghl_token_<client id>');
select isnt(
  (select secret from vault.secrets where id = (select id from ids where n = 1)),
  'tok-two', 'the token is encrypted at rest');

-- deleting a client (and so its connection) deletes its Vault secret
set local role service_role;
insert into ids select 3, public.ghl_token_store((select e from fx), 'tok-e');
reset role;
select is((select count(*) from vault.secrets where name = 'ghl_token_' || (select e from fx)), 1::bigint, 'client E has a secret');
delete from clients where id = (select e from fx);
select is((select count(*) from vault.secrets where name = 'ghl_token_' || (select e from fx)), 0::bigint,
  'deleting a client with a connection leaves no token behind');

-- ---------------------------------------------------------------- members can only enqueue a clean job
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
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
select is((select client_id from c1), (select a from fx), 'claims the lowest job id first, not the oldest created_at');
select is((select status from c1), 'running', 'a claimed job is running');
select ok((select started_at is not null from c1), 'claiming sets started_at');
select is((select locked_until - now() from c1), interval '90 seconds', 'claiming locks the job for 90 seconds');
create temp table c2 as select * from public.claim_sync_job();
select is((select client_id from c2), (select c from fx), 'a locked job is skipped, so the next client''s job is claimed');
select is((public.claim_sync_job()).id, null, 'nothing else is claimable: A and C are locked, D has an invalid connection, B is done');

reset role;
update ghl_connections set status = 'connected' where client_id = (select d from fx);
set local role service_role;
select is((public.claim_sync_job()).client_id, (select d from fx), 'a job becomes claimable once its connection is connected');
select is((public.claim_sync_job()).id, null, 'every job is locked again');

reset role;
update sync_jobs set locked_until = now() - interval '1 second', started_at = '2001-01-01' where client_id = (select a from fx);
set local role service_role;
create temp table c3 as select * from public.claim_sync_job();
select is((select client_id from c3), (select a from fx), 'a job whose lock ran out is claimed again');
select is((select started_at from c3), '2001-01-01'::timestamptz, 'a second claim keeps the original started_at');
select is((select locked_until - now() from c3), interval '90 seconds', 'a second claim locks for 90 seconds again');

reset role;
update ghl_connections set status = 'invalid' where client_id = (select c from fx);
update sync_jobs set locked_until = now() - interval '1 second' where client_id = (select c from fx);
set local role service_role;
select is((public.claim_sync_job()).id, null, 'a job with an expired lock is not claimed while its connection is invalid');

reset role;
update ghl_connections set status = 'connected' where client_id = (select c from fx);
update sync_jobs set status = 'cancelled', locked_until = null where client_id = (select c from fx);
set local role service_role;
select is((public.claim_sync_job()).id, null, 'a cancelled job is not claimed');

reset role;
update sync_jobs set status = 'failed', locked_until = null where client_id = (select c from fx);
delete from ghl_connections where client_id = (select a from fx);
update sync_jobs set locked_until = null where client_id = (select a from fx);
set local role service_role;
select is((public.claim_sync_job()).id, null, 'a failed job, and a job whose client has no connection, are not claimed');

reset role;
update sync_jobs set status = 'queued', locked_until = null where client_id = (select c from fx);
set local role service_role;
select is((public.claim_sync_job()).client_id, (select c from fx), 'a queued job with a connected client is claimed');
select is((select count(*) from sync_jobs where status = 'running'), 3::bigint, 'claiming changes only the claimed job');

reset role;
select * from finish();
rollback;
