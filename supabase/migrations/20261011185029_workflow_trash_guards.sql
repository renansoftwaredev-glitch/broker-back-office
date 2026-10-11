-- Engine Task 78, fix round 1. Five functions re-created from their newest bodies, each with only the change named here; grants restated.
--  * I1: a workflow in the trash cannot be changed through the other definers either (carry 4: members cannot edit a deleted workflow
--    through the API). workflow_publish (20261010173449_workflow_functions.sql) and workflow_move_runs (20261010175504_workflow_functions_locks.sql)
--    refuse it with WF007 after their row lock; workflow_restore_version (20261010173449) updates only a workflow outside the trash (re-checked
--    under the row lock, so a delete that commits first wins) and says WF007 when that is why nothing changed.
--  * M4: workflow_delete and workflow_restore (20261011175741_workflow_trash.sql) raise 42501 when the workflow is gone by the time they hold
--    its lock (the nightly purge took it), instead of reading as done.
-- EN13: re-stamped with the other engine migrations before the merge.

create or replace function public.workflow_publish(p_workflow_id bigint, p_expected_updated_at timestamptz, p_needs text[]) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_w public.workflows;
  v_ok boolean;
  v_next timestamptz;
  v_version int;
  v_version_id bigint;
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id); -- null (no such workflow) is refused like a client out of reach
  select * into v_w from public.workflows w where w.id = p_workflow_id for update;
  if v_w.deleted_at is not null then
    raise exception 'restore this workflow first' using errcode = 'WF007';  -- Task 78: a workflow in the trash is not published
  end if;
  if v_w.updated_at is distinct from p_expected_updated_at then
    raise exception 'the draft changed after it was checked' using errcode = 'WF001';
  end if;

  v_ok := jsonb_typeof(v_w.draft -> 'triggers') = 'array' and jsonb_typeof(v_w.draft -> 'nodes') = 'array'
          and v_w.draft -> 'schema' = '1'::jsonb
          and coalesce(v_w.draft #>> '{settings,subject}', 'contact') in ('contact', 'opportunity', 'invoice', 'appointment', 'client');
  if v_ok then
    select count(*) between 1 and 10
           and count(distinct t ->> 'id') = count(*)
           and count(*) filter (where t ->> 'kind' = 'schedule') <= 1
           and bool_and(coalesce(jsonb_typeof(t) = 'object' and jsonb_typeof(t -> 'kind') = 'string' and t ->> 'id' ~ '^t_[a-z0-9]{6,16}$', false))
    into v_ok
    from jsonb_array_elements(v_w.draft -> 'triggers') t;
  end if;
  if v_ok then
    begin
      v_next := private.workflow_next_fire(v_w.draft, v_w.client_id, now());
    exception when invalid_parameter_value then
      v_ok := false;
    end;
  end if;
  if not coalesce(v_ok, false) then
    raise exception 'this draft cannot be published' using errcode = 'WF002';
  end if;

  select coalesce(max(v.version), 0) + 1 into v_version from public.workflow_versions v where v.workflow_id = p_workflow_id;
  insert into public.workflow_versions (client_id, workflow_id, version, definition, needs, published_by)
  values (v_w.client_id, p_workflow_id, v_version, v_w.draft, coalesce(p_needs, '{}'), (select auth.uid()))
  returning id into v_version_id;
  update public.workflows w
  set current_version_id = v_version_id,
      trigger_kinds = array(select t ->> 'kind' from jsonb_array_elements(v_w.draft -> 'triggers') t),
      next_fire_at = v_next
  where w.id = p_workflow_id;

  perform private.audit(c.agency_id, c.id, 'workflow.published', 'workflow', p_workflow_id::text, null,
                        jsonb_build_object('version', v_version), (select auth.uid()))
  from public.clients c where c.id = v_w.client_id;
  return v_version;
end;
$$;
revoke execute on function public.workflow_publish(bigint, timestamptz, text[]) from public, anon;
grant execute on function public.workflow_publish(bigint, timestamptz, text[]) to authenticated;

create or replace function public.workflow_restore_version(p_workflow_id bigint, p_version int) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_access(v_client_id);
  update public.workflows w
  set draft = v.definition
  from public.workflow_versions v
  where w.id = p_workflow_id and w.deleted_at is null and v.workflow_id = p_workflow_id and v.version = p_version;
  if not found then
    -- Task 78: the update re-checks deleted_at under the row lock, so a delete that commits first wins
    if exists (select 1 from public.workflows w where w.id = p_workflow_id and w.deleted_at is not null) then
      raise exception 'restore this workflow first' using errcode = 'WF007';
    end if;
    raise exception 'that version does not exist' using errcode = '23503';
  end if;
end;
$$;
revoke execute on function public.workflow_restore_version(bigint, int) from public, anon;
grant execute on function public.workflow_restore_version(bigint, int) to authenticated;

create or replace function public.workflow_move_runs(p_workflow_id bigint, p_apply boolean) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_version_id bigint;
  v_node_ids text[];
  v_count int;
  v_ids bigint[];
  v_deleted timestamptz;
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id);
  select w.current_version_id, w.deleted_at into v_version_id, v_deleted from public.workflows w where w.id = p_workflow_id for update;
  if v_deleted is not null then
    raise exception 'restore this workflow first' using errcode = 'WF007';  -- Task 78: its paused runs wait for the restore as they are
  end if;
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

create or replace function public.workflow_delete(p_workflow_id bigint) returns void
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
  if not found then
    raise exception 'workflow not found' using errcode = '42501';  -- the purge took it while this waited for the lock
  end if;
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

create or replace function public.workflow_restore(p_workflow_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_w public.workflows;
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id);
  select * into v_w from public.workflows w where w.id = p_workflow_id for update;
  if not found then
    raise exception 'workflow not found' using errcode = '42501';  -- the purge took it while this waited for the lock
  end if;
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
