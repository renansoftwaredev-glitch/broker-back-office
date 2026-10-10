-- Automation engine Task 4, review fixes. 20261010173449_workflow_functions.sql stays as committed; both functions below are copied
-- from it (their newest bodies) with only the changes named here. Privileges are unchanged (create or replace keeps them); the revokes
-- are restated as they were.
-- 1. Retry and skip read whether the workflow is on, so they first lock the runs' workflows against a switch (FOR KEY SHARE).
-- 2. Moving a run clears its lease, so an engine save from before the move is refused as stale (Task 7's lease check).
-- 3. Moving reads the current version's step ids once, not once per run.

-- ---------------------------------------------------------------- 1. retry, skip, remove

create or replace function private.enrollments_act(p_ids bigint[], p_act text) returns int
language plpgsql set search_path = ''
as $$
declare
  v_ids bigint[];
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
    with changed as (
      update public.enrollments e
      set status = case when w.enabled or e.test then 'active' else 'paused' end,
          error_code = case when w.enabled or e.test then null else 'WORKFLOW_OFF' end,
          attempt = 0,
          first_failed_at = null,
          visit_no = e.visit_no + 1,
          next_run_at = now(),
          wait = case when p_act = 'skip' then '{"skip": true}'::jsonb else e.wait end
      from public.workflows w
      where w.client_id = e.client_id and w.id = e.workflow_id
        and e.id = any (p_ids)
        and e.client_id = any (array(select private.admin_client_ids()))
        and (e.status = 'failed' or (e.status = 'paused' and e.error_code is distinct from 'WORKFLOW_OFF'))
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

-- ---------------------------------------------------------------- 2 and 3. move runs to the current version

create or replace function public.workflow_move_runs(p_workflow_id bigint, p_apply boolean) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_version_id bigint;
  v_node_ids text[];
  v_count int;
  v_ids bigint[];
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id);
  select w.current_version_id into v_version_id from public.workflows w where w.id = p_workflow_id for update;
  -- every id in the current version, read once (no version: none, so nothing moves)
  v_node_ids := array(select jsonb_path_query(v.definition, '$.**.id') #>> '{}' from public.workflow_versions v where v.id = v_version_id);

  with candidates as (
    select e.id
    from public.enrollments e
    where e.client_id = v_client_id and e.workflow_id = p_workflow_id
      and e.status in ('active', 'paused', 'failed') and not e.test
      and e.version_id <> v_version_id
      and (e.locked_until is null or e.locked_until < now())
      and e.node_id = any (v_node_ids)
    for update),
  moved as (
    update public.enrollments e
    set version_id = v_version_id, locked_until = null
    from candidates c
    where p_apply and e.id = c.id
    returning e.id)
  select (select count(*) from candidates), (select array_agg(id) from moved) into v_count, v_ids;

  if v_ids is not null then
    perform private.enrollment_events_add(v_ids, 'moved');
    perform private.audit(c.agency_id, c.id, 'workflow.runs_moved', 'workflow', p_workflow_id::text, null,
                          jsonb_build_object('runs', cardinality(v_ids)), (select auth.uid()))
    from public.clients c where c.id = v_client_id;
  end if;
  return v_count;
end;
$$;
revoke execute on function public.workflow_move_runs(bigint, boolean) from public, anon;
grant execute on function public.workflow_move_runs(bigint, boolean) to authenticated;
