-- Grant intelligence Task 18 (spec §6, §9.6, §11; rulings T5-b, T7-m): the daily schedule, and who is told when a grant job fails for good.
--  * private.grant_job_failed(job): every job that ends failed passes through it, from grant_job_finish (the worker: a JobError that is not
--    retried, no retry left, or no_handler) and from grant_jobs_claim (lock_expired), so no handler has to send its own final notice.
--    - extract_document: its document ends failed with the "Could not read" notice (grant_extraction_status; a document that already ended is
--      left as it is), so one whose job ran out of locks never waits (T7-m).
--    - sync_grants_gov, sync_sam: the source shows failing with the job's code, and the owners and admins of every client with a grant
--      workspace are told once a day per source (key source_failing:<source>:<date>).
--    - fetch_detail, expire_facts, recheck: the job's client's owners and admins (a public job: every client with a grant workspace's), once a
--      day per kind (grant_job_failed:<kind>:<date>).
--    It never raises: a notice must not keep a job from ending (a failure is logged as a warning with its SQLSTATE).
--  * grant_jobs_claim and grant_job_finish are re-created with their full bodies (20261124000005_grants_jobs.sql) and their grants, each now
--    calling it. grant_job_status is re-created the same way with a row limit: the newest 200 jobs.
--  * grant_facts_expire is re-created with its full body (20261124000003_grants_facts.sql) and grants: each active workspace with facts that
--    expired tells its staff (no staff: its owners and admins) "<n> facts expired: review them", once a day. Its re-checks are Task 20's.
--  * private.grant_jobs_trim and cron grants-jobs-trim (05:30 UTC): finished jobs (done or failed) over 30 days old are deleted.
--  * cron grants-expire-daily (06:00 UTC), grants-sync-daily (07:00, page 1 of the Grants.gov sync; each page queues the next) and
--    grants-sam-daily (07:30, the SAM.gov sync), each with the day's dedupe key so a day queues each once.

-- ---------------------------------------------------------------- a job's final failure

create function private.grant_job_failed(p_job public.grant_jobs) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := left(coalesce(p_job.last_error_code, 'unknown'), 100);
  v_source text := case p_job.kind when 'sync_grants_gov' then 'grants_gov' when 'sync_sam' then 'sam_listings' end;
  v_name text;
  v_key text;
  v_text text;
begin
  if p_job.kind = 'extract_document' then
    if p_job.client_id is not null and coalesce(p_job.payload ->> 'grant_document_id', '') ~ '^[0-9]{1,18}$' then
      perform public.grant_extraction_status(p_job.client_id, (p_job.payload ->> 'grant_document_id')::bigint, null, 'failed', null, null, v_code);
    end if;
    return;
  end if;

  if v_source is not null then
    update public.grant_sources s set status = 'failing', last_error_code = v_code, last_attempt_at = now()
    where s.key = v_source
    returning s.name into v_name;
    v_key := 'source_failing:' || v_source || ':' || current_date;
    v_text := coalesce(v_name, v_source) || ' could not be read (error ' || v_code || '). Its grants are kept as they were, and show '
              || 'Unverified once 72 hours pass without a sync. The next daily sync tries again.';
  else
    v_key := 'grant_job_failed:' || p_job.kind || ':' || current_date;
    v_text := case p_job.kind
      when 'fetch_detail' then 'A Grants.gov record could not be read again (error ' || v_code || '). The next daily sync tries again.'
      when 'expire_facts' then 'Expired facts could not be marked today (error ' || v_code || '). Tomorrow''s run tries again.'
      when 'recheck' then 'An eligibility re-check after a grant change did not run (error ' || v_code || '). Run the check again from the application.'
      else 'A grant background job failed (error ' || v_code || ').' end;
  end if;

  -- each person once a day: one already told today is left out, so a second failure neither repeats nor marks it unread again
  perform private.grant_notify(c.id,
    array(select u from unnest(private.grant_admins(c.id)) u
          where not exists (select 1 from public.notifications n where n.client_id = c.id and n.engine_key = v_key || ':' || u)),
    v_text, '/clients/' || c.id || '/grants/sources', v_key)
  from public.clients c
  where case when p_job.client_id is not null then c.id = p_job.client_id
             else exists (select 1 from public.grant_workspaces w where w.client_id = c.id) end;
exception when others then
  raise warning 'grant_job_failed: job % (%) not reported: %', p_job.id, p_job.kind, sqlstate;
end;
$$;
revoke execute on function private.grant_job_failed(public.grant_jobs) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the worker's claim and finish, re-created

-- As 20261124000005_grants_jobs.sql: up to p_limit due jobs, oldest due first, each locked for 6 minutes (Task 7 ruling T7-a): queued ones
-- past run_after, and running ones whose lock ran out with tries left. A running job whose lock ran out on its last try fails
-- (lock_expired) and is reported (private.grant_job_failed). Never a job of a client in Deleted.
create or replace function public.grant_jobs_claim(p_limit int)
returns setof public.grant_jobs
language plpgsql security definer set search_path = ''
as $$
declare
  v_failed public.grant_jobs;
begin
  for v_failed in
    update public.grant_jobs j
    set status = 'failed', last_error_code = 'lock_expired', locked_until = null, finished_at = now()
    where j.status = 'running' and j.locked_until < now() and j.attempts > j.max_attempts
    returning j.*
  loop
    perform private.grant_job_failed(v_failed);
  end loop;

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

-- As 20261124000005_grants_jobs.sql: ends a try of a running job: done; queued again at p_run_after (a retry, p_error_code kept); or failed
-- with p_error_code, then reported (private.grant_job_failed). A job that is not running is left as it is. 22023 for another status and for
-- a retry with no time.
create or replace function public.grant_job_finish(p_id bigint, p_status text, p_error_code text, p_run_after timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_job public.grant_jobs;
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
  where j.id = p_id and j.status = 'running'
  returning j.* into v_job;
  if found and p_status = 'failed' then
    perform private.grant_job_failed(v_job);
  end if;
end;
$$;

revoke execute on function public.grant_jobs_claim(int), public.grant_job_finish(bigint, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.grant_jobs_claim(int), public.grant_job_finish(bigint, text, text, timestamptz) to service_role;

-- ---------------------------------------------------------------- what owners and admins see, re-created with a row limit

-- As 20261124000005_grants_jobs.sql: a client's newest 200 jobs, newest first: kind, status, attempts, the last error's code and the times;
-- never the payload or the dedupe key. 42501 for a client the caller cannot reach, GR004 for staff.
create or replace function public.grant_job_status(p_client_id bigint)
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
  order by j.id desc
  limit 200;
end;
$$;
revoke execute on function public.grant_job_status(bigint) from public, anon;
grant execute on function public.grant_job_status(bigint) to authenticated;

-- ---------------------------------------------------------------- fact expiry, re-created with its notice

-- As 20261124000003_grants_facts.sql: sets every unconfirmed or confirmed fact past its valid_until to expired and returns how many (the
-- daily job). Audited once per workspace. Each active workspace with expired facts tells its staff (no staff: its owners and admins) how
-- many, once a day (grant_facts_expired:<workspace>:<date>); the re-checks are Task 20's.
create or replace function public.grant_facts_expire() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
  v_workspaces bigint[];
begin
  with expired as (
    update public.grant_facts f set state = 'expired'
    where f.state in ('unconfirmed', 'confirmed') and f.valid_until < current_date
    returning f.id, f.workspace_id)
  select coalesce(array_agg(e.id order by e.id), '{}'), coalesce(array_agg(e.workspace_id order by e.id), '{}') into v_ids, v_workspaces
  from expired e;

  perform private.audit(c.agency_id, w.client_id, 'grant_fact.expire', 'grant_workspace', w.id::text, null,
    jsonb_build_object('fact_ids', (select jsonb_agg(u.id order by u.id) from unnest(v_ids, v_workspaces) u (id, ws) where u.ws = w.id)), null)
  from public.grant_workspaces w join public.clients c on c.id = w.client_id
  where w.id = any (v_workspaces);

  perform private.grant_notify(w.client_id,
    coalesce(nullif(private.grant_workspace_audience(w.id), '{}'), private.grant_admins(w.client_id)),
    case when x.n = 1 then '1 fact expired: review it' else x.n || ' facts expired: review them' end,
    '/clients/' || w.client_id || '/grants/customers/' || w.id || '/evidence', 'grant_facts_expired:' || w.id || ':' || current_date)
  from (select u.ws, count(*) as n from unnest(v_workspaces) u (ws) group by u.ws) x
  join public.grant_workspaces w on w.id = x.ws
  where w.status = 'active';
  return cardinality(v_ids);
end;
$$;
revoke execute on function public.grant_facts_expire() from public, anon, authenticated;
grant execute on function public.grant_facts_expire() to service_role;

-- ---------------------------------------------------------------- trim

-- Deletes finished jobs (done or failed) over 30 days old and returns how many. A job set aside without an end time counts from its last
-- change. Queued and running jobs are never deleted.
create function private.grant_jobs_trim() returns int
language sql security definer set search_path = ''
as $$
  with gone as (
    delete from public.grant_jobs j
    where j.status in ('done', 'failed') and coalesce(j.finished_at, j.updated_at) < now() - interval '30 days'
    returning 1)
  select count(*)::int from gone;
$$;
revoke execute on function private.grant_jobs_trim() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the daily schedule (UTC)

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('grants-jobs-trim', '30 5 * * *', 'select private.grant_jobs_trim()');
select cron.schedule('grants-expire-daily', '0 6 * * *',
  $$select private.grant_job_enqueue('expire_facts', '{}', null, 'expire_facts:'||current_date, now())$$);
select cron.schedule('grants-sync-daily', '0 7 * * *',
  $$select private.grant_job_enqueue('sync_grants_gov', '{"page":1}', null, 'sync_grants_gov:'||current_date, now())$$);
select cron.schedule('grants-sam-daily', '30 7 * * *',
  $$select private.grant_job_enqueue('sync_sam', '{}', null, 'sync_sam:'||current_date, now())$$);
