-- Automation engine Task 4: the workflow and run functions people call (publish, switch on and off, restore a version, move runs,
-- retry, skip, remove, start by hand) and the schedule clock (next_fire).
--  * Each public function is a security definer with search_path '' that starts with Team & roles' require_client_admin (owners and
--    admins) or require_client_access (any member who reaches the client). Both check aal2 (accessible_client_ids), so staff refused
--    get CR007 and a member who cannot reach the client 42501. The bulk retry, skip and remove act only on runs of clients in
--    admin_client_ids() (aal2 too) and ignore the rest, so staff get 0.
--  * Codes: WF001 the draft changed after it was checked, WF002 the draft is not a workflow the database can store as a version,
--    WF003 no published version, WF004 cannot be started by hand, WF007 deleted (restore it first, Task 78).
--  * Audit rows (private.audit, ids and counts only): workflow.published {"version": n}, workflow.enabled, workflow.disabled,
--    workflow.runs_moved {"runs": n}, runs.retried / runs.skipped / runs.removed {"runs": n} (one row per client per call),
--    runs.started {"contact_id": id}. Run history rows carry the person as actor_user_id.
--  * Nothing here writes deals, stages, tasks or money, so F's guards (CR020, CR024, CR033) cannot fire inside these functions.

-- ---------------------------------------------------------------- the schedule clock

-- The next time strictly after p_after that the schedule fires, in time zone p_tz: {"daily_at": "HH:MM"}, {"monthly_day": 1-28, "at"},
-- or Task 74's recurring wait {"weekdays": [0 = Sunday .. 6], "at"} / {"month_days": [1-28], "at"}. Each candidate is
-- (local date + time) at time zone p_tz, so daylight saving changes keep the local time. 22023 for anything else (the schedule
-- trigger's params in src/lib/automation/catalog.ts). Days 1-28 exist in every month, so 32 days of candidates always hold the next one.
create function private.next_fire(p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_at jsonb;
  v_list jsonb;
  v_days int[];
  v_weekdays boolean;
  v_local date;
  v_result timestamptz;
begin
  if jsonb_typeof(p_params) is distinct from 'object' or p_tz is null or p_after is null then
    raise exception 'not a schedule' using errcode = '22023';
  end if;
  v_at := coalesce(p_params -> 'daily_at', p_params -> 'at');
  v_weekdays := p_params ? 'weekdays';
  -- the chosen days; a daily schedule has none (every day)
  v_list := case when p_params ? 'monthly_day' then jsonb_build_array(p_params -> 'monthly_day')
                 else coalesce(p_params -> 'weekdays', p_params -> 'month_days', '[]') end;
  if jsonb_typeof(v_list) = 'array' then
    v_days := array(select x::int
                    from (select case when jsonb_typeof(d) = 'number' then (d #>> '{}')::numeric end as x from jsonb_array_elements(v_list) d) s
                    where x % 1 = 0 and x between case when v_weekdays then 0 else 1 end and case when v_weekdays then 6 else 28 end);
  end if;
  if array(select k from jsonb_object_keys(p_params) k order by k)
       not in (array['daily_at'], array['at', 'monthly_day'], array['at', 'weekdays'], array['at', 'month_days'])
     or jsonb_typeof(v_at) is distinct from 'string'
     or (v_at #>> '{}') !~ '^([01]\d|2[0-3]):[0-5]\d$'
     or v_days is null  -- the days are not a list
     or cardinality(v_days) <> jsonb_array_length(v_list)  -- a day out of range or not a whole number
     or (cardinality(v_days) = 0) <> (p_params ? 'daily_at') then
    raise exception 'not a schedule' using errcode = '22023';
  end if;

  v_local := (p_after at time zone p_tz)::date;
  select min((v_local + i + (v_at #>> '{}')::time) at time zone p_tz) into v_result
  from generate_series(0, 31) i
  where (cardinality(v_days) = 0
         or (case when v_weekdays then extract(dow from v_local + i) else extract(day from v_local + i) end)::int = any (v_days))
    and (v_local + i + (v_at #>> '{}')::time) at time zone p_tz > p_after;
  return v_result;
end;
$$;
revoke execute on function private.next_fire(jsonb, text, timestamptz) from public, anon, authenticated, service_role;

-- The next fire of a definition's schedule trigger in its client's time zone (a schedule's subject is the whole business), or null
-- when it has none. Publishing and switching on call it here; the schedule tick (Task 6) can too.
create function private.workflow_next_fire(p_definition jsonb, p_client_id bigint, p_after timestamptz) returns timestamptz
language sql stable set search_path = ''
as $$
  select private.next_fire(t -> 'params', c.timezone, p_after)
  from jsonb_array_elements(p_definition -> 'triggers') t
  join public.clients c on c.id = p_client_id
  where t ->> 'kind' = 'schedule'
  limit 1;
$$;
revoke execute on function private.workflow_next_fire(jsonb, bigint, timestamptz) from public, anon, authenticated, service_role;

-- For the engine (service role): it has no usage on schema private, so this wrapper is a definer.
create function public.engine_next_fire(p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select private.next_fire(p_params, p_tz, p_after);
$$;
revoke execute on function public.engine_next_fire(jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.engine_next_fire(jsonb, text, timestamptz) to service_role;

-- ---------------------------------------------------------------- run history for a person's action

-- One event per run, after the run row was changed: the run's version and step, its error code as the reason, the caller as actor.
-- Called only by the definers below.
create function private.enrollment_events_add(p_ids bigint[], p_kind text) returns void
language sql set search_path = ''
as $$
  insert into public.enrollment_events (client_id, enrollment_id, workflow_id, version, node_id, kind, reason_code, actor_user_id, test)
  select e.client_id, e.id, e.workflow_id, v.version, e.node_id, p_kind, e.error_code, (select auth.uid()), e.test
  from public.enrollments e
  left join public.workflow_versions v on v.id = e.version_id
  where e.id = any (p_ids);
$$;
revoke execute on function private.enrollment_events_add(bigint[], text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- publish

-- Owners and admins. The server action parses the draft strictly and runs the publish checks first (Tasks 2 and 13), then passes the
-- updated_at it checked: a draft saved since then is refused (WF001), so the version is exactly the draft that passed. This function
-- re-checks only what the database itself relies on (WF002): a JSON object of schema 1 with a nodes list and 1 to 10 triggers, each an
-- object with a text kind and a unique id of the trigger id pattern (enrollments.trigger_id), at most one schedule whose params
-- next_fire reads, and a subject of SUBJECT_TYPES. Kinds, params and the rest are the executor's: it parses every version strictly and
-- fails closed (Task 9), so an owner who calls this directly with a bad draft fails only their own runs.
create function public.workflow_publish(p_workflow_id bigint, p_expected_updated_at timestamptz, p_needs text[]) returns int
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

-- ---------------------------------------------------------------- on and off

-- Owners and admins. Off: every active run (test runs aside) pauses with WORKFLOW_OFF and an event. On: those runs go on, due at their
-- own wake-up time if it is still ahead (a wait, or an event wait's timeout, keeps its time: EN18), else now; a schedule's next fire
-- is taken from now, so a workflow switched on late does not fire at once for a time already past.
create function public.workflow_set_enabled(p_workflow_id bigint, p_enabled boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_w public.workflows;
  v_ids bigint[];
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id);
  if p_enabled is null then
    raise exception 'on or off' using errcode = '22023';
  end if;
  select * into v_w from public.workflows w where w.id = p_workflow_id for update;

  if p_enabled then
    if v_w.current_version_id is null then
      raise exception 'publish the workflow before turning it on' using errcode = 'WF003';
    end if;
    if v_w.deleted_at is not null then
      raise exception 'restore this workflow before turning it on' using errcode = 'WF007';
    end if;
    update public.workflows w
    set enabled = true,
        next_fire_at = private.workflow_next_fire((select v.definition from public.workflow_versions v where v.id = v_w.current_version_id),
                                                  v_w.client_id, now())
    where w.id = p_workflow_id;
    with resumed as (
      update public.enrollments e
      set status = 'active', error_code = null, next_run_at = greatest(coalesce(e.next_run_at, now()), now())
      where e.client_id = v_w.client_id and e.workflow_id = p_workflow_id and e.status = 'paused' and e.error_code = 'WORKFLOW_OFF'
      returning e.id)
    select array_agg(id) into v_ids from resumed;
    perform private.enrollment_events_add(v_ids, 'resumed');
  else
    update public.workflows w set enabled = false where w.id = p_workflow_id;
    with paused as (
      update public.enrollments e
      set status = 'paused', error_code = 'WORKFLOW_OFF'
      where e.client_id = v_w.client_id and e.workflow_id = p_workflow_id and e.status = 'active' and not e.test
      returning e.id)
    select array_agg(id) into v_ids from paused;
    perform private.enrollment_events_add(v_ids, 'paused');
  end if;

  perform private.audit(c.agency_id, c.id, case when p_enabled then 'workflow.enabled' else 'workflow.disabled' end, 'workflow',
                        p_workflow_id::text, null, null, (select auth.uid()))
  from public.clients c where c.id = v_w.client_id;
end;
$$;
revoke execute on function public.workflow_set_enabled(bigint, boolean) from public, anon;
grant execute on function public.workflow_set_enabled(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- restore a version into the draft

-- Any member who reaches the client. The draft's updated_at moves, so a publish checked before the restore gets WF001.
create function public.workflow_restore_version(p_workflow_id bigint, p_version int) returns void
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
  where w.id = p_workflow_id and v.workflow_id = p_workflow_id and v.version = p_version;
  if not found then
    raise exception 'that version does not exist' using errcode = '23503';
  end if;
end;
$$;
revoke execute on function public.workflow_restore_version(bigint, int) from public, anon;
grant execute on function public.workflow_restore_version(bigint, int) to authenticated;

-- ---------------------------------------------------------------- move runs to the current version

-- Owners and admins. The live runs (test runs aside) on an older version whose step still exists in the current one; p_apply false
-- only counts them. A run the engine holds right now (locked_until ahead) is left alone, in the preview too, so the step it is running
-- is saved against the version it ran on.
create function public.workflow_move_runs(p_workflow_id bigint, p_apply boolean) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_version_id bigint;
  v_definition jsonb;
  v_count int;
  v_ids bigint[];
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id);
  select w.current_version_id into v_version_id from public.workflows w where w.id = p_workflow_id for update;
  select v.definition into v_definition from public.workflow_versions v where v.id = v_version_id;

  with candidates as (
    select e.id
    from public.enrollments e
    where e.client_id = v_client_id and e.workflow_id = p_workflow_id
      and e.status in ('active', 'paused', 'failed') and not e.test
      and e.version_id <> v_version_id
      and (e.locked_until is null or e.locked_until < now())
      and jsonb_path_exists(v_definition, '$.**.id ? (@ == $n)', jsonb_build_object('n', e.node_id))
    for update),
  moved as (
    update public.enrollments e
    set version_id = v_version_id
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

-- ---------------------------------------------------------------- retry, skip, remove

-- The three bulk actions, on runs of clients in admin_client_ids(); other ids are ignored. Retry and skip take a failed run, or a run
-- paused for any reason but WORKFLOW_OFF, and run it again as a new visit (a new step key: "Send again" is deliberate, spec §4.5), due
-- now; a skip also tells the executor to step past the node (wait.skip, Task 9). A run whose workflow is off waits instead, paused
-- with WORKFLOW_OFF, until the workflow is switched on. Remove ends any live run as exited / REMOVED; its history stays.
create function private.enrollments_act(p_ids bigint[], p_act text) returns int
language plpgsql set search_path = ''
as $$
declare
  v_ids bigint[];
  v_kind text := case p_act when 'retry' then 'retried' when 'skip' then 'skipped' when 'remove' then 'removed' end;
begin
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

create function public.enrollment_retry(p_ids bigint[]) returns int
language sql security definer set search_path = ''
as $$
  select private.enrollments_act(p_ids, 'retry');
$$;
create function public.enrollment_skip(p_ids bigint[]) returns int
language sql security definer set search_path = ''
as $$
  select private.enrollments_act(p_ids, 'skip');
$$;
create function public.enrollment_remove(p_ids bigint[]) returns int
language sql security definer set search_path = ''
as $$
  select private.enrollments_act(p_ids, 'remove');
$$;
revoke execute on function public.enrollment_retry(bigint[]), public.enrollment_skip(bigint[]), public.enrollment_remove(bigint[]) from public, anon;
grant execute on function public.enrollment_retry(bigint[]), public.enrollment_skip(bigint[]), public.enrollment_remove(bigint[]) to authenticated;

-- ---------------------------------------------------------------- start by hand

-- Any member who reaches the client (an owner or admin already switched the workflow on). Queues one manual event naming the
-- workflow and the person; the tick starts the run in that workflow only and records the person as started_by (Task 6).
create function public.enrollment_start_manual(p_workflow_id bigint, p_contact_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_w public.workflows;
  v_id bigint;
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_access(v_client_id);
  select * into v_w from public.workflows w where w.id = p_workflow_id;
  if not (v_w.enabled and 'manual' = any (v_w.trigger_kinds)) then
    raise exception 'this workflow cannot be started by hand' using errcode = 'WF004';
  end if;
  if not exists (select 1 from public.contacts k where k.client_id = v_client_id and k.id = p_contact_id) then
    raise exception 'that contact does not exist' using errcode = '23503';
  end if;

  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values (v_client_id, 'manual', 'user', gen_random_uuid()::text, 'contact', p_contact_id, p_contact_id,
          jsonb_build_object('match', jsonb_build_object('workflow_id', p_workflow_id), 'actor', (select auth.uid())))
  returning id into v_id;

  perform private.audit(c.agency_id, c.id, 'runs.started', 'workflow', p_workflow_id::text, null,
                        jsonb_build_object('contact_id', p_contact_id), (select auth.uid()))
  from public.clients c where c.id = v_client_id;
  return v_id;
end;
$$;
revoke execute on function public.enrollment_start_manual(bigint, bigint) from public, anon;
grant execute on function public.enrollment_start_manual(bigint, bigint) to authenticated;
