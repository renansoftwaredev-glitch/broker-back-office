-- Grant intelligence Task 5 (spec §4.5, §11): the queue every background grant job runs through, and the worker's cron.
--  * grant_jobs: one row a job. Its payload holds ids only, never text; client_id is null for public jobs (the Grants.gov and SAM.gov
--    syncs). The dedupe key is unique only while the job is queued or running. Service role only (ruling P7): members never read it.
--  * private.grant_job_enqueue for SQL callers (later functions and triggers) and public.grant_job_enqueue, its wrapper for the worker's
--    TypeScript (the service role has no usage on schema private). A dedupe key that is taken returns the job that holds it.
--  * grant_jobs_claim (for update skip locked, a 6-minute lock, attempts + 1) and grant_job_finish (done, queued again at a time, or
--    failed), service role only. A job runs at most 1 + max_attempts times (src/lib/grants/jobs/backoff.ts nextRunAt: 5 retries, 1 to 16
--    minutes apart); a lock that runs out is claimed again while tries are left, else the job fails with lock_expired.
--  * grant_job_status: owners and admins read a client's jobs as codes and times (GR004 for staff), never the payload.
--  * pg_cron grants-worker every minute: POST to the Vault secret grants_worker_url with worker_secret, as the statement worker; nothing is
--    called while no job is due or either secret is missing (setting grants_worker_url is Renan's step, spec §14).

-- ---------------------------------------------------------------- the table

create table public.grant_jobs (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('sync_grants_gov', 'sync_sam', 'fetch_detail', 'extract_document', 'expire_facts', 'recheck')),
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  client_id bigint references public.clients (id) on delete cascade,
  dedupe_key text,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts int not null default 0,
  max_attempts int not null default 5,
  run_after timestamptz not null default now(),
  locked_until timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
comment on column public.grant_jobs.max_attempts is 'retries after the first try';
create unique index grant_jobs_dedupe_key on public.grant_jobs (dedupe_key) where status in ('queued', 'running');
create index grant_jobs_due_idx on public.grant_jobs (status, run_after);
create index grant_jobs_client_idx on public.grant_jobs (client_id);

create trigger set_updated_at before update on public.grant_jobs
  for each row execute function private.set_updated_at();

alter table public.grant_jobs enable row level security; -- no policy: the service role only
revoke all on public.grant_jobs from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.grant_jobs to service_role;

-- ---------------------------------------------------------------- enqueue

-- Queues a job and returns its id; a dedupe key held by a queued or running job returns that job's id instead. p_run_after null: now.
create function private.grant_job_enqueue(p_kind text, p_payload jsonb, p_client_id bigint, p_dedupe_key text, p_run_after timestamptz)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  loop
    insert into public.grant_jobs (kind, payload, client_id, dedupe_key, run_after)
    values (p_kind, coalesce(p_payload, '{}'), p_client_id, p_dedupe_key, coalesce(p_run_after, now()))
    on conflict (dedupe_key) where status in ('queued', 'running') do nothing
    returning id into v_id;
    if v_id is not null then
      return v_id;
    end if;
    select j.id into v_id from public.grant_jobs j where j.dedupe_key = p_dedupe_key and j.status in ('queued', 'running');
    if v_id is not null then
      return v_id;
    end if;
    -- the holder finished between the two statements: try the insert again
  end loop;
end;
$$;
revoke execute on function private.grant_job_enqueue(text, jsonb, bigint, text, timestamptz) from public, anon, authenticated, service_role;

create function public.grant_job_enqueue(p_kind text, p_payload jsonb, p_client_id bigint, p_dedupe_key text, p_run_after timestamptz)
returns bigint
language sql security definer set search_path = ''
as $$
  select private.grant_job_enqueue(p_kind, p_payload, p_client_id, p_dedupe_key, p_run_after);
$$;

-- ---------------------------------------------------------------- the worker's claim and finish

-- Up to p_limit due jobs, oldest due first, each locked for 6 minutes (Task 7 ruling T7-a: longer than the route's 300 s, so a fact
-- extraction's call of up to 240 s is never run twice by a second worker): queued ones past run_after, and running ones whose lock ran out
-- with tries left. A running job whose lock ran out on its last try fails (lock_expired). Never a job of a client in Deleted.
create function public.grant_jobs_claim(p_limit int)
returns setof public.grant_jobs
language plpgsql security definer set search_path = ''
as $$
begin
  update public.grant_jobs j
  set status = 'failed', last_error_code = 'lock_expired', locked_until = null, finished_at = now()
  where j.status = 'running' and j.locked_until < now() and j.attempts > j.max_attempts;

  return query
  with due as (
    select j.id
    from public.grant_jobs j
    left join public.clients c on c.id = j.client_id
    where ((j.status = 'queued' and j.run_after <= now()) or (j.status = 'running' and j.locked_until < now() and j.attempts <= j.max_attempts))
      and (j.client_id is null or c.deleted_at is null)
    order by j.run_after, j.id
    limit greatest(coalesce(p_limit, 1), 0)
    for update of j skip locked
  )
  update public.grant_jobs j
  set status = 'running', locked_until = now() + interval '6 minutes', attempts = j.attempts + 1, started_at = now()
  from due d
  where j.id = d.id
  returning j.*;
end;
$$;

-- Ends a try of a running job: done; queued again at p_run_after (a retry, p_error_code kept); or failed with p_error_code. A job that is
-- not running is left as it is. 22023 for another status and for a retry with no time.
create function public.grant_job_finish(p_id bigint, p_status text, p_error_code text, p_run_after timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_status is null or p_status not in ('done', 'queued', 'failed') then
    raise exception 'A job ends done, queued or failed.' using errcode = '22023';
  end if;
  if p_status = 'queued' and p_run_after is null then
    raise exception 'A retry needs its time.' using errcode = '22023';
  end if;
  update public.grant_jobs j
  set status = p_status, last_error_code = p_error_code, locked_until = null,
      run_after = case when p_status = 'queued' then p_run_after else j.run_after end,
      finished_at = case when p_status = 'queued' then null else now() end
  where j.id = p_id and j.status = 'running';
end;
$$;

revoke execute on function public.grant_job_enqueue(text, jsonb, bigint, text, timestamptz), public.grant_jobs_claim(int),
  public.grant_job_finish(bigint, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.grant_job_enqueue(text, jsonb, bigint, text, timestamptz), public.grant_jobs_claim(int),
  public.grant_job_finish(bigint, text, text, timestamptz) to service_role;

-- ---------------------------------------------------------------- what owners and admins see

-- A client's jobs, newest first: kind, status, attempts, the last error's code and the times; never the payload or the dedupe key.
-- 42501 for a client the caller cannot reach, GR004 for staff.
create function public.grant_job_status(p_client_id bigint)
returns table (id bigint, kind text, status text, attempts int, last_error_code text, run_after timestamptz, created_at timestamptz,
               started_at timestamptz, finished_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'Only owners and admins can do this for grants.' using errcode = 'GR004';
  end if;
  return query
  select j.id, j.kind, j.status, j.attempts, j.last_error_code, j.run_after, j.created_at, j.started_at, j.finished_at
  from public.grant_jobs j
  where j.client_id = p_client_id
  order by j.id desc;
end;
$$;
revoke execute on function public.grant_job_status(bigint) from public, anon;
grant execute on function public.grant_job_status(bigint) to authenticated;

-- ---------------------------------------------------------------- the cron job

-- As private.call_statement_worker (20261109080316_funding_f1_statements_fix.sql): the Vault secrets grants_worker_url and worker_secret,
-- trimmed, and a 300-second timeout (the route's maxDuration, Task 7 ruling T7-a). Nothing is called while no job is due or either secret is missing.
create function private.call_grants_worker() returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from public.grant_jobs j left join public.clients c on c.id = j.client_id
                 where ((j.status = 'queued' and j.run_after <= now()) or (j.status = 'running' and j.locked_until < now()))
                   and (j.client_id is null or c.deleted_at is null)) then
    return null;
  end if;
  select btrim(d.decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets d where d.name = 'grants_worker_url';
  select btrim(d.decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 300000);
end;
$$;
revoke execute on function private.call_grants_worker() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('grants-worker', '* * * * *', 'select private.call_grants_worker()');
