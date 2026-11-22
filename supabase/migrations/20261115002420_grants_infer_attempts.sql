-- Grant intelligence Phase 3 Task 24 fix round 2 (task-24-rereview.md N-2). 20261115002410 is unchanged; the function re-created here carries
-- its full body with only the change named, its security settings, revokes and grants.
--  * grant_job_requeue: the copy keeps the job's attempt count (the tries it made; the claim that only found it must wait is given back) and
--    its first queued time. A job that keeps waiting therefore never gets a new set of retries, and its blind calls are counted since it was
--    first queued (infer-profile.ts blindRuns), so a person's final whose call keeps timing out is billed at most BLIND_MAX times.

-- As 20261115002410; new: the copy's attempts and created_at.
create or replace function public.grant_job_requeue(p_id bigint, p_code text, p_run_after timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_job public.grant_jobs;
  v_copy bigint;
begin
  if p_run_after is null then
    raise exception 'A job queued again needs its time.' using errcode = '22023';
  end if;
  update public.grant_jobs j
  set status = 'done', last_error_code = p_code, locked_until = null, finished_at = now()
  where j.id = p_id and j.status = 'running'
  returning j.* into v_job;
  if not found then
    return null;
  end if;
  v_copy := private.grant_job_enqueue(v_job.kind, v_job.payload - 'began', v_job.client_id, v_job.dedupe_key, p_run_after);
  -- the copy is the same job: it keeps the tries made (the claim that only found it must wait is not one) and when it was first queued, so
  -- neither JOB_MAX_ATTEMPTS nor the blind-call count since it was queued starts again (a copy merged into a queued job keeps the larger)
  update public.grant_jobs j
  set attempts = greatest(j.attempts, v_job.attempts - 1), created_at = least(j.created_at, v_job.created_at)
  where j.id = v_copy and j.status = 'queued';
  return v_copy;
end;
$$;
revoke execute on function public.grant_job_requeue(bigint, text, timestamptz) from public, anon, authenticated;
grant execute on function public.grant_job_requeue(bigint, text, timestamptz) to service_role;
