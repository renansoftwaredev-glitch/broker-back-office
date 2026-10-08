-- worker_batch_state (Task 17): what the sync worker needs in the database. Earlier migrations stay as committed.
--
-- 1. sync_jobs.last_batch_at and sync_jobs.failures. The worker saves last_batch_at after every batch, and claim_sync_job serves
--    the job that ran longest ago first (jobs that never ran go before all others), so one client's long job cannot keep the
--    others waiting. failures counts the batches in a row that stopped on an unexpected error; the worker fails the job at 3.
-- 2. A member may only enqueue a job with clean worker state (the insert policy gains last_batch_at and failures): otherwise a
--    member could give their job an old last_batch_at and jump the queue.
-- 3. claim_sync_job: the order is last_batch_at (nulls first), then id; the lock is 180 seconds. One batch runs at most 45 seconds,
--    and a single GHL call that started just before that can take 84 seconds more (retries): 129 seconds in all. Same shape as
--    before: set-returning (no job is an empty result), security definer, empty search_path, execute for service_role only.
-- 4. ghl_requests_add: adds a batch's GHL request count to ghl_connections.requests_today in one statement, starting again at 0
--    when requests_day is not today (UTC). The worker refuses to run a batch for a client that passed 200,000 requests today.

-- ---------------------------------------------------------------- 1. columns

alter table public.sync_jobs
  add column last_batch_at timestamptz,
  add column failures int not null default 0 check (failures >= 0);

-- ---------------------------------------------------------------- 2. enqueue only clean jobs

drop policy sync_jobs_insert on public.sync_jobs;
create policy sync_jobs_insert on public.sync_jobs for insert to authenticated
  with check (
    status = 'queued'
    and created_by = (select auth.uid())
    and cursor is null
    and locked_until is null
    and started_at is null
    and finished_at is null
    and error is null
    and counts = '{}'::jsonb
    and last_batch_at is null
    and failures = 0
    and client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- 3. claim: fair order, 180 second lock

drop function public.claim_sync_job();

-- The next job to run: among the jobs that are queued or running, whose lock is free or has run out, and whose client's GHL
-- connection is 'connected': the one that never ran a batch, else the one that ran longest ago (last_batch_at), the lowest id
-- first when equal. `for update skip locked` lets two workers claim different jobs and never the same one. The claim marks the
-- job running, keeps the first started_at, and locks it for 180 seconds. A worker that dies lets the lock run out; the next claim
-- picks the job up and continues from the cursor saved with the job. Returns no row when there is nothing to run.
create function public.claim_sync_job() returns setof public.sync_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.sync_jobs;
begin
  select j.* into v_job
  from public.sync_jobs j
  join public.ghl_connections c on c.client_id = j.client_id and c.status = 'connected'
  where j.status in ('queued', 'running')
    and (j.locked_until is null or j.locked_until < now())
  order by j.last_batch_at nulls first, j.id
  limit 1
  for update of j skip locked;

  if not found then
    return;
  end if;

  update public.sync_jobs
  set status = 'running',
      started_at = coalesce(started_at, now()),
      locked_until = now() + interval '180 seconds'
  where id = v_job.id
  returning * into v_job;
  return next v_job;
end;
$$;

revoke execute on function public.claim_sync_job() from public, anon, authenticated;
grant execute on function public.claim_sync_job() to service_role;

-- ---------------------------------------------------------------- 4. request count

-- Adds `p_count` GHL requests to the client's count for today (UTC) and returns the new count. A client without a connection
-- counts nothing (0). Errors: 22023 when p_count is negative.
create function public.ghl_requests_add(p_client_id bigint, p_count int) returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_total int;
begin
  if p_count is null or p_count < 0 then
    raise exception 'count must not be negative' using errcode = '22023';
  end if;

  update public.ghl_connections
  set requests_today = case when requests_day = v_today then requests_today + p_count else p_count end,
      requests_day = v_today
  where client_id = p_client_id
  returning requests_today into v_total;
  return coalesce(v_total, 0);
end;
$$;

revoke execute on function public.ghl_requests_add(bigint, int) from public, anon, authenticated;
grant execute on function public.ghl_requests_add(bigint, int) to service_role;
