-- Automation engine Task 58, fix round 2 (task-58-re-review-1.md).
--  * Correction to 20261013105546_resend_fixes.sql, whose comment says wait.key_first_at lasts exactly as long as the step's key: a
--    person's Retry (private.enrollments_act) moves the run to a new visit, which is a new step key, but kept e.wait, so the old key's time
--    stayed and the new key's first try could be judged by it. private.enrollments_act is re-created from its newest body
--    (20261011175741_workflow_trash.sql) with key_first_at removed from wait when Retry or Skip moves the visit on; the person's Retry is
--    their own choice to send again, as with Gmail's INTERRUPTED. engine_advance already replaces wait when the step ends. Revoke restated.

create or replace function private.enrollments_act(p_ids bigint[], p_act text) returns int
language plpgsql set search_path = ''
as $$
declare
  v_ids bigint[];
  s public.step_runs;
  v_kind text := case p_act when 'retry' then 'retried' when 'skip' then 'skipped' when 'remove' then 'removed' end;
begin
  -- Retry and skip choose active or paused by workflows.enabled. Without a lock, under READ COMMITTED, a retry racing a switch-off
  -- reads "on" and leaves an active run in a workflow that is off (the engine would then send), and a retry racing a switch-on
  -- leaves a run paused with WORKFLOW_OFF in a workflow that is on. FOR KEY SHARE on the runs' workflows conflicts with the FOR UPDATE
  -- that workflow_set_enabled, workflow_move_runs and workflow_publish take first (not with a draft save, FOR NO KEY UPDATE): a
  -- switch in progress makes this wait, and the update below (a new statement, so a new snapshot) reads the committed value; a
  -- switch that comes later waits for this transaction, then (again a new statement) sees and pauses or resumes these runs.
  -- ORDER BY runs before the locking clause, so the workflows are locked in id order. Every other function here locks its one
  -- workflow before any of its runs, so no lock cycle forms between them (nor with a concurrent move: this takes no run lock until
  -- it holds every workflow lock it needs).
  perform 1
  from public.workflows w
  where w.id in (select e.workflow_id from public.enrollments e
                 where e.id = any (p_ids) and e.client_id = any (array(select private.admin_client_ids())))
  order by w.id
  for key share;

  if p_act = 'remove' then
    with changed as (
      update public.enrollments e
      set status = 'exited', error_code = 'REMOVED', ended_at = now()
      where e.id = any (p_ids)
        and e.client_id = any (array(select private.admin_client_ids()))
        and e.status in ('active', 'paused', 'failed')
      returning e.id)
    select array_agg(id) into v_ids from changed;
  else
    -- EN46: a step that ran or may have is never run again by a person. The runs are locked (after their workflows, as every engine
    -- function takes them); a send begun and never recorded is recorded as unknown first (it may have gone out), as engine_finish would;
    -- then Retry moves past a step that is done or unknown, as Skip does. A step that failed (or never began) runs again.
    v_ids := array(select e.id from public.enrollments e
                   where e.id = any (p_ids)
                     and e.client_id = any (array(select private.admin_client_ids()))
                     and (e.status = 'failed' or (e.status = 'paused' and e.error_code is distinct from 'WORKFLOW_OFF'))
                     -- Task 78 (EN78): a run of a workflow in the trash stays as it is until the workflow is restored
                     and not exists (select 1 from public.workflows w where w.id = e.workflow_id and w.deleted_at is not null)
                   order by e.id
                   for update);
    for s in
      update public.step_runs x set status = 'unknown', error_code = 'INTERRUPTED'
      from public.enrollments e
      where e.id = any (v_ids) and x.client_id = e.client_id and x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no
        and x.status = 'started'
      returning x.*
    loop
      update public.messages m set status = 'unknown', error_code = 'INTERRUPTED' where m.client_id = s.client_id and m.id = s.message_id;
      perform private.engine_history(s.enrollment_id, 'step_unknown', 'INTERRUPTED', (select auth.uid()),
                                     jsonb_strip_nulls(jsonb_build_object('step_run_id', s.id, 'message_id', s.message_id)));
    end loop;

    with changed as (
      update public.enrollments e
      set status = case when w.enabled or e.test then 'active' else 'paused' end,
          error_code = case when w.enabled or e.test then null else 'WORKFLOW_OFF' end,
          attempt = 0,
          first_failed_at = null,
          visit_no = e.visit_no + 1,
          next_run_at = now(),
          locked_until = null,  -- an executor that outlived its lease cannot hold the run a person moved on
          wait = case when p_act = 'skip'
                        or exists (select 1 from public.step_runs x
                                   where x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no and x.status in ('done', 'unknown'))
                      then '{"skip": true}'::jsonb else e.wait - 'key_first_at' end,  -- a new visit is a new step key (Task 58 fix round 2)
          pause_pending = null
      from public.workflows w
      where w.client_id = e.client_id and w.id = e.workflow_id
        and e.id = any (v_ids)
      returning e.id)
    select array_agg(id) into v_ids from changed;
  end if;

  perform private.enrollment_events_add(v_ids, v_kind);
  perform private.audit(c.agency_id, c.id, 'runs.' || v_kind, 'enrollment', null, null, jsonb_build_object('runs', x.n), (select auth.uid()))
  from (select e.client_id, count(*) as n from public.enrollments e where e.id = any (v_ids) group by e.client_id) x
  join public.clients c on c.id = x.client_id;
  return coalesce(cardinality(v_ids), 0);
end;
$$;
revoke execute on function private.enrollments_act(bigint[], text) from public, anon, authenticated, service_role;
