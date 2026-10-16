-- Automation engine Task 92-8 (engine core carries).
--  * C114 (E1 fix-wave ruling): public.engine_hold sets first_failed_at for RATE_LIMIT too, so the retry ladder's 72-hour total counts from
--    the first 429. A receiver that keeps asking for Retry-After 72 h now holds a run about 72 h, not 6 x 72 h. Re-created from its newest
--    body (20261013105546_resend_fixes.sql) with only that change; same signature; grants restated.
--  * C20 (Task 32 review M1): the approver's task (engine_key approval:<run>:<visit>) is closed wherever the run leaves its approval wait:
--    it ends (completed or exited: a goal, a reply, a person's Remove, REVIEW_GONE, its workflow deleted), moves to another step (a goal's
--    go_to), or its wait is replaced (a person's Skip). One trigger on enrollments, so every caller is covered. A hold, a re-arm, a pause
--    and a failed run keep the wait, so the task stays open while the approval can still be decided. enrollment_approve and the executor's timeout already
--    close it; closing an already closed task changes nothing.

-- ---------------------------------------------------------------- C114: the ladder counts from the first rate limit

create or replace function public.engine_hold(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_until timestamptz, p_reason text,
                                              p_detail jsonb, p_attempt int, p_quiet boolean default false, p_release boolean default false,
                                              p_key_first_at timestamptz default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
begin
  if p_until is null or p_reason is null or p_reason !~ '^[A-Z0-9_]{1,64}$' or p_attempt is null or p_attempt < 0
     or p_reason = 'CONNECTION_INVALID' and coalesce(p_detail ->> 'provider', '') = '' then
    raise exception 'a hold needs a time, a reason, an attempt (and a connection hold its provider)' using errcode = '22023';
  end if;
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  if r.id is null then
    return false;
  end if;
  -- the provider refused the call, so nothing was sent: the step key is freed (its message failed, which the caps do not count), and the
  -- next engine_begin runs the gate again and makes a new message. Only a step this lease began (EN38): one begun under an earlier lease
  -- whose outcome was lost is never freed, so it is never sent again.
  if coalesce(p_release, false) or p_reason in ('RATE_LIMIT', 'CONNECTION_INVALID') then
    with freed as (
      delete from public.step_runs x
      where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no and x.status = 'started' and x.lease_until = p_lock
      returning x.message_id)
    update public.messages m set status = 'failed', error_code = p_reason
    where m.client_id = r.client_id and m.id in (select f.message_id from freed f);
  end if;
  update public.enrollments e
  set next_run_at = case when e.wait -> 'late' = 'true'::jsonb then now() else p_until end,
      attempt = p_attempt,
      -- Task 92 C114: a rate limit starts the 72-hour total too
      first_failed_at = case when p_reason in ('TRANSIENT', 'CONNECTION_INVALID', 'GATE_ERROR', 'RATE_LIMIT') then coalesce(e.first_failed_at, now())
                             else e.first_failed_at end,
      locked_until = null,
      error_code = p_reason,
      -- the next claim reads wait as it is, a late reply or goal included, so it is no longer late
      wait = (e.wait - 'late') || case when p_reason = 'CONNECTION_INVALID' then jsonb_build_object('provider', p_detail ->> 'provider')
                                       else '{}'::jsonb end
                               -- Task 58 (review C1): the first time the step's idempotency key reached the provider; the earliest is kept
                               || case when p_key_first_at is not null and not (e.wait ? 'key_first_at')
                                       then jsonb_build_object('key_first_at', p_key_first_at) else '{}'::jsonb end
  where e.id = r.id;
  if not coalesce(p_quiet, false) then
    perform private.engine_history(r.id, 'held', p_reason, null, private.engine_detail(p_detail));
  end if;
  return true;
end;
$$;
revoke execute on function public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean, boolean, timestamptz) to service_role;

-- ---------------------------------------------------------------- C20: a run that leaves its approval closes the approver's task

-- Security definer, owned by postgres: members fire it through their own definers (a person's Remove, a workflow deleted), and tasks
-- carry audited triggers. It closes only this run's approval tasks, in the run's own client.
create function private.enrollments_close_approval_task() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.tasks t set done_at = now()
  where t.client_id = new.client_id and t.engine_key like 'approval:' || new.id || ':%' and t.done_at is null;
  return null;
end;
$$;
revoke execute on function private.enrollments_close_approval_task() from public, anon, authenticated, service_role;

create trigger approval_task_closes after update of status, node_id, wait on public.enrollments
  for each row when (old.wait ->> 'event' = 'approval.decided'
                     and (new.status in ('completed', 'exited') or new.node_id is distinct from old.node_id
                          or new.wait ->> 'event' is distinct from 'approval.decided'))
  execute function private.enrollments_close_approval_task();
