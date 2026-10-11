-- Engine Task 78: delete a workflow, restore it within 90 days, then a nightly purge that keeps its run history (GHL's restore window).
--  * public.workflow_delete / public.workflow_restore: owners and admins (require_client_admin, aal2 inside). Only a workflow that is off is
--    deleted (WF009, ruling EN77: WF006 and WF008 are the bulk add's). EN78: deleting ends the workflow's live runs that are not paused,
--    exactly once, as runs_exit does (20261011154034_engine_other_workflows.sql): a send begun and never recorded on a run no executor holds
--    is recorded unknown INTERRUPTED and never sent again; a run its executor still holds keeps its step for that executor's engine_finish
--    (EN37). Each ended run says "Ended: the workflow was deleted" (WORKFLOW_DELETED). Paused runs stay paused. Restoring brings the
--    workflow back off with its versions, folder and history; ended runs stay ended.
--  * Nobody moves a run of a deleted workflow: engine_claim already hands out only runs of a workflow that is on (`w.enabled or e.test`,
--    20261010235721_engine_cron.sql; a test run is written completed), a deleted workflow cannot be on (WF009 here, WF007 in
--    workflow_set_enabled), the matcher and a queued re-entry start nothing in one (`deleted_at is null`), so a bulk add's waiting contacts
--    start nothing; Retry and Skip (private.enrollments_act, re-created below) leave its runs as they are.
--  * workflows_update re-created from its only body (20261010165720_engine_tables.sql) with `deleted_at is null`: members cannot edit a
--    deleted workflow through the API (Task 3 m3).
--  * private.purge_deleted_workflows(), nightly at 03:27 UTC as `workflow-purge`: workflows deleted more than 90 days ago go, and their
--    versions, runs, step runs and bulk adds with them (foreign keys on delete cascade); enrollment_events stay (no foreign key) until their
--    own 13-month window drops them.
-- Lock order: every function here locks the workflow before any of its runs (as engine_lease, the matcher and enrollments_act do); the purge
-- skips a workflow another transaction holds (SKIP LOCKED) and takes it the next night.
-- EN13: re-stamped with the other engine migrations before the merge.

-- ---------------------------------------------------------------- members cannot edit a deleted workflow

drop policy workflows_update on public.workflows;
create policy workflows_update on public.workflows for update to authenticated
  using (client_id = any (array(select private.accessible_client_ids())) and deleted_at is null)
  with check (client_id = any (array(select private.accessible_client_ids())) and deleted_at is null);

-- ---------------------------------------------------------------- delete and restore

create function public.workflow_delete(p_workflow_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_w public.workflows;
  v_ids bigint[];
  v_idle bigint[];
  v_step public.step_runs;
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id); -- null (no such workflow) is refused like a client out of reach
  select * into v_w from public.workflows w where w.id = p_workflow_id for update;
  if v_w.deleted_at is not null then
    return; -- already in the trash
  end if;
  if v_w.enabled then
    raise exception 'turn the workflow off before deleting it' using errcode = 'WF009';
  end if;
  update public.workflows w set deleted_at = now() where w.id = p_workflow_id;

  -- EN78: its live runs that are not paused end. They are locked after the workflow (id order), with whether an executor holds them now.
  select array_agg(t.id order by t.id), array_agg(t.id order by t.id) filter (where t.idle) into v_ids, v_idle
  from (select e.id, coalesce(e.locked_until <= now(), true) as idle
        from public.enrollments e
        where e.client_id = v_w.client_id and e.workflow_id = p_workflow_id and not e.test and e.status in ('active', 'failed')
        order by e.id
        for update) t;
  -- EN45b/EN46: a send begun and never recorded on a run no executor holds may have gone out: recorded as unknown, never sent again. A run
  -- an executor still holds keeps its step: that executor records the outcome without the lease (EN37).
  for v_step in
    update public.step_runs x set status = 'unknown', error_code = 'INTERRUPTED'
    from public.enrollments e
    where e.id = any (v_idle) and x.client_id = e.client_id and x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no
      and x.status = 'started'
    returning x.*
  loop
    update public.messages m set status = 'unknown', error_code = 'INTERRUPTED' where m.client_id = v_step.client_id and m.id = v_step.message_id;
    perform private.engine_history(v_step.enrollment_id, 'step_unknown', 'INTERRUPTED', null,
                                   jsonb_strip_nulls(jsonb_build_object('step_run_id', v_step.id, 'message_id', v_step.message_id)));
  end loop;
  update public.enrollments e
  set status = 'exited', error_code = 'WORKFLOW_DELETED', ended_at = now(), locked_until = null
  where e.id = any (v_ids);
  perform private.engine_history(x, 'exited', 'WORKFLOW_DELETED', (select auth.uid()), '{}') from unnest(v_ids) as x;

  perform private.audit(c.agency_id, c.id, 'workflow.deleted', 'workflow', p_workflow_id::text, null,
                        jsonb_build_object('runs', coalesce(cardinality(v_ids), 0)), (select auth.uid()))
  from public.clients c where c.id = v_w.client_id;
end;
$$;
revoke execute on function public.workflow_delete(bigint) from public, anon;
grant execute on function public.workflow_delete(bigint) to authenticated;

-- Off, as it was deleted (a deleted workflow cannot be on), with its versions, folder and history; the runs the delete ended stay ended.
create function public.workflow_restore(p_workflow_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_w public.workflows;
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id);
  select * into v_w from public.workflows w where w.id = p_workflow_id for update;
  if v_w.deleted_at is null then
    return; -- not in the trash
  end if;
  update public.workflows w set deleted_at = null where w.id = p_workflow_id;
  perform private.audit(c.agency_id, c.id, 'workflow.restored', 'workflow', p_workflow_id::text, null, null, (select auth.uid()))
  from public.clients c where c.id = v_w.client_id;
end;
$$;
revoke execute on function public.workflow_restore(bigint) from public, anon;
grant execute on function public.workflow_restore(bigint) to authenticated;

-- ---------------------------------------------------------------- Retry and Skip leave a deleted workflow's runs alone (EN78)

-- As in 20261011002348_engine_cron_fixes.sql, with one more condition on the runs Retry and Skip take. The workflows are locked first, as
-- before: a delete in progress (FOR UPDATE) makes this wait, and the runs are then read in a new statement that sees it.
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
                      then '{"skip": true}'::jsonb else e.wait end,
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

-- ---------------------------------------------------------------- the purge, 90 days after a delete

-- Run by the cron job as the database owner; no API role executes it. The workflows are locked first and one a person holds right now (a
-- restore in progress) is left for the next night; the delete then takes its versions, runs, step runs and bulk adds with it.
create function private.purge_deleted_workflows() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  with gone as (
    delete from public.workflows w
    where w.id in (select x.id from public.workflows x where x.deleted_at < now() - interval '90 days' order by x.id for update skip locked)
    returning w.id)
  select count(*) into v_n from gone;
  return v_n;
end;
$$;
revoke execute on function private.purge_deleted_workflows() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('workflow-purge', '27 3 * * *', 'select private.purge_deleted_workflows()');
