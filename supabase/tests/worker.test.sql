begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(39);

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
-- Clients A, B, C of one agency, all connected. M is the agency's owner.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies where name = 'agency-1';
insert into clients (agency_id, name) select a.id, v.n from agencies a cross join (values ('A'), ('B'), ('C')) v (n) where a.name = 'agency-1';
insert into ghl_connections (client_id, ghl_location_id) select id, 'loc-' || name from clients;
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b, (select id from clients where name = 'C') as c;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- the batch state columns
select col_type_is('public', 'sync_jobs', 'last_batch_at', 'timestamp with time zone', 'sync_jobs.last_batch_at is a timestamptz');
select col_is_null('public', 'sync_jobs', 'last_batch_at', 'last_batch_at is empty until a batch has run');
select col_type_is('public', 'sync_jobs', 'failures', 'integer', 'sync_jobs.failures counts consecutive failed batches');
select col_not_null('public', 'sync_jobs', 'failures', 'failures is never null');
select col_default_is('public', 'sync_jobs', 'failures', '0', 'failures starts at 0');

-- ---------------------------------------------------------------- members enqueue a job with clean worker state
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by, last_batch_at)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111', now() - interval '1 year' from fx$$,
  '42501', null, 'a member cannot jump the queue with an old last_batch_at');
select throws_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by, failures)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111', 2 from fx$$,
  '42501', null, 'a member cannot set failures');
select lives_ok(
  $$insert into sync_jobs (client_id, direction, mode, status, created_by)
    select a, 'export', 'full', 'queued', '11111111-1111-1111-1111-111111111111' from fx$$,
  'a member can still enqueue a clean job');
reset role;

-- ---------------------------------------------------------------- claim_sync_job
-- Job ids: A (queued, above), then B, C. Every one is claimable.
insert into sync_jobs (client_id, direction, mode, status) select b, 'import', 'full', 'queued' from fx;
insert into sync_jobs (client_id, direction, mode, status) select c, 'export', 'contacts_only', 'queued' from fx;

select is(
  (select count(*) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'claim_sync_job'
     and p.prosecdef and p.proretset and p.proconfig @> array['search_path=""']),
  1::bigint, 'claim_sync_job is still a security definer set-returning function with an empty search_path');
select is(
  (select array_agg(has_function_privilege(r.role, 'public.claim_sync_job()', 'execute') order by r.role)
   from (values ('anon'), ('authenticated'), ('service_role')) r (role)),
  array[false, false, true], 'only service_role can execute claim_sync_job');

set local role service_role;
create temp table c1 as select * from public.claim_sync_job();
select is((select client_id from c1), (select a from fx), 'with no batch run yet the lowest id is claimed first');
select is((select locked_until - now() from c1), interval '180 seconds', 'claiming locks the job for 180 seconds');
reset role;

-- A ran a batch and released its lock; B and C have never run: they go first (id order), A goes last.
update sync_jobs set last_batch_at = now(), locked_until = null where client_id = (select a from fx);
set local role service_role;
select is((select client_id from public.claim_sync_job()), (select b from fx), 'a job that never ran goes before one that did (even with a higher id)');
select is((select client_id from public.claim_sync_job()), (select c from fx), 'the next never-run job goes next');
select is((select client_id from public.claim_sync_job()), (select a from fx), 'then the job that ran');
select is((select count(*) from public.claim_sync_job()), 0::bigint, 'nothing is left to claim');

-- Among jobs that all ran: the one that ran longest ago first, then the lowest id.
reset role;
update sync_jobs set last_batch_at = now() - interval '10 minutes', locked_until = null where client_id = (select c from fx);
update sync_jobs set last_batch_at = now() - interval '5 minutes', locked_until = null where client_id = (select a from fx);
update sync_jobs set last_batch_at = now() - interval '5 minutes', locked_until = null where client_id = (select b from fx);
set local role service_role;
select is((select client_id from public.claim_sync_job()), (select c from fx), 'the job that ran longest ago goes first');
select is((select client_id from public.claim_sync_job()), (select a from fx), 'equal last_batch_at: the lower id goes first');
select is((select client_id from public.claim_sync_job()), (select b from fx), 'then the other');

reset role;
update ghl_connections set status = 'invalid' where client_id = (select a from fx);
update sync_jobs set locked_until = null where client_id = (select a from fx);
set local role service_role;
select is((select count(*) from public.claim_sync_job()), 0::bigint, 'a job whose connection is invalid is still not claimed');
reset role;

-- ---------------------------------------------------------------- ghl_requests_add
select is(
  (select array_agg(has_function_privilege(r.role, 'public.ghl_requests_add(bigint,integer)', 'execute') order by r.role)
   from (values ('anon'), ('authenticated'), ('service_role')) r (role)),
  array[false, false, true], 'only service_role can execute ghl_requests_add');
select is(
  (select count(*) from pg_proc p cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
   where p.pronamespace = 'public'::regnamespace and p.proname = 'ghl_requests_add' and x.grantee = 0),
  0::bigint, 'PUBLIC has no execute on ghl_requests_add');

set local role service_role;
select is(public.ghl_requests_add((select b from fx), 40), 40, 'the first batch of a day starts the count');
select is(public.ghl_requests_add((select b from fx), 2), 42, 'the next batch adds to it');
reset role;
select is((select requests_day from ghl_connections where client_id = (select b from fx)), (now() at time zone 'utc')::date, 'the day is today in UTC');

update ghl_connections set requests_day = (now() at time zone 'utc')::date - 1, requests_today = 199999 where client_id = (select b from fx);
set local role service_role;
select is(public.ghl_requests_add((select b from fx), 5), 5, 'a count from an earlier day is not carried over');
select is(public.ghl_requests_add((select b from fx), 0), 5, 'adding nothing changes nothing');
select is(public.ghl_requests_add(-1, 7), 0, 'a client with no connection counts nothing (no error)');
select throws_ok($$select public.ghl_requests_add((select b from fx), -3)$$, '22023', null, 'a negative count is refused');
select is((select requests_today from ghl_connections where client_id = (select a from fx)), 0, 'another client''s count is untouched');
reset role;

-- ---------------------------------------------------------------- the cron schedule
select is((select count(*) from pg_extension where extname in ('pg_cron', 'pg_net')), 2::bigint, 'pg_cron and pg_net are enabled');
select is((select schedule from cron.job where jobname = 'sync-worker'), '* * * * *', 'sync-worker runs every minute');
select is((select command from cron.job where jobname = 'sync-worker'), 'select private.call_sync_worker()', 'sync-worker calls the worker function');

-- With the Vault secrets missing the call does nothing (no error, no request).
select is(private.call_sync_worker(), null, 'without the worker_url and worker_secret secrets nothing is called');
select vault.create_secret('http://localhost:3000/api/worker', 'worker_url');
select is(private.call_sync_worker(), null, 'with only worker_url nothing is called');
select vault.create_secret('s3cret', 'worker_secret');
select isnt(private.call_sync_worker(), null, 'with both secrets a request is queued (its id is returned)');

-- Both values are sent without the spaces and line breaks around them (a secret pasted with a trailing newline would otherwise
-- be refused by the route, or break the header).
select vault.update_secret((select id from vault.secrets where name = 'worker_secret'), E'  s3cret\n');
select vault.update_secret((select id from vault.secrets where name = 'worker_url'), E'http://localhost:3000/api/worker\r\n');
select private.call_sync_worker();
select is((select headers ->> 'Authorization' from net.http_request_queue order by id desc limit 1), 'Bearer s3cret', 'the secret is trimmed');
select is((select url from net.http_request_queue order by id desc limit 1), 'http://localhost:3000/api/worker', 'the address is trimmed');
select vault.update_secret((select id from vault.secrets where name = 'worker_secret'), E' \n');
select is(private.call_sync_worker(), null, 'a secret of only white space counts as missing');

select * from finish();
rollback;
