-- Automation engine Task 28b: the workflow step "Turn Do not disturb on or off" (contact.set_dnd) changes only the client's own records,
-- so it is an internal step like a tag (effect dnd_set). One function changes, re-created from its newest body
-- (20261011154034_engine_other_workflows.sql); a diff of the bodies shows only:
--   * dnd_set needs the run's contact;
--   * dnd_set: the switches through public.contact_dnd_auto (source workflow: it checks the channels and audits each change with no
--     actor). Off removes any switch, one the contact set by opting out too (EN128); the step's history names the first such source it
--     removed (dnd_removed), so the run log says so.
-- The signature is unchanged; the revoke is restated. EN13: re-stamped with the other engine migrations before the merge.

create or replace function private.engine_effect(r public.enrollments, p_effect jsonb) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_kind text := p_effect ->> 'kind';
  v_deal bigint := case when r.subject_type = 'opportunity' then r.subject_id end;
  v_user uuid;
  v_id bigint;
  v_ids bigint[];
  v_n int;
  d public.opportunities;
  v_pipeline bigint;
  v_stage bigint;
  v_stage_kind text;
  v_users uuid[];
  v_weights int[];
  v_idle bigint[];
  v_dnd jsonb;
  v_step public.step_runs;
begin
  -- the record the effect is on
  if v_kind in ('tag_add', 'tag_remove', 'run_start', 'runs_exit', 'dnd_set') and r.contact_id is null
     or v_kind in ('stage_move', 'checklist_add') and v_deal is null
     or v_kind = 'field_set' and (case when p_effect ->> 'object' = 'opportunity' then v_deal else r.contact_id end) is null
     or v_kind in ('note_add', 'owner_rotate') and r.contact_id is null and v_deal is null then
    raise exception 'This step needs a record the run does not have' using errcode = '23514';
  end if;

  case v_kind
  when 'none' then
    return jsonb_build_object('kind', v_kind);

  when 'tag_add' then
    if coalesce(p_effect ->> 'tag', '') = '' then
      raise exception 'tag_add needs a tag' using errcode = '22023';
    end if;
    -- a contact keeps at most 50 tags (MAX_TAGS, src/lib/contacts/prepare-import.ts)
    if exists (select 1 from public.contacts c
               where c.id = r.contact_id and not p_effect ->> 'tag' = any (c.tags) and cardinality(c.tags) >= 50) then
      raise exception 'A contact keeps at most 50 tags' using errcode = '23514';
    end if;
    update public.contacts c set tags = c.tags || (p_effect ->> 'tag')
    where c.client_id = r.client_id and c.id = r.contact_id and not p_effect ->> 'tag' = any (c.tags);
    return jsonb_build_object('kind', v_kind, 'contact_id', r.contact_id);

  when 'tag_remove' then
    update public.contacts c set tags = array_remove(c.tags, p_effect ->> 'tag')
    where c.client_id = r.client_id and c.id = r.contact_id and p_effect ->> 'tag' = any (c.tags);
    return jsonb_build_object('kind', v_kind, 'contact_id', r.contact_id);

  when 'field_set' then
    if coalesce(p_effect ->> 'key', '') = '' or not p_effect ? 'value' or p_effect ->> 'object' not in ('contact', 'opportunity') then
      raise exception 'field_set needs contact or opportunity, a key and a value' using errcode = '22023';
    end if;
    -- a calculation (Task 76) passes the value it was worked out from as `expect`: the result is written only while the field still holds
    -- it, so a person's edit made since is never overwritten; otherwise 40001, and the executor works it out again from the new value
    if p_effect ->> 'object' = 'opportunity' then
      update public.opportunities o set custom = o.custom || jsonb_build_object(p_effect ->> 'key', p_effect -> 'value')
      where o.client_id = r.client_id and o.id = v_deal
        and (not p_effect ? 'expect' or o.custom -> (p_effect ->> 'key') = p_effect -> 'expect');
      if not found and p_effect ? 'expect' and exists (select 1 from public.opportunities o where o.client_id = r.client_id and o.id = v_deal) then
        raise exception 'The field changed since it was read' using errcode = '40001';
      end if;
      return jsonb_build_object('kind', v_kind, 'opportunity_id', v_deal);
    end if;
    update public.contacts c set custom = c.custom || jsonb_build_object(p_effect ->> 'key', p_effect -> 'value')
    where c.client_id = r.client_id and c.id = r.contact_id
      and (not p_effect ? 'expect' or c.custom -> (p_effect ->> 'key') = p_effect -> 'expect');
    if not found and p_effect ? 'expect' and exists (select 1 from public.contacts c where c.client_id = r.client_id and c.id = r.contact_id) then
      raise exception 'The field changed since it was read' using errcode = '40001';
    end if;
    return jsonb_build_object('kind', v_kind, 'contact_id', r.contact_id);

  when 'task_create' then
    v_user := (p_effect ->> 'assignee_user_id')::uuid;
    if v_user is not null and r.client_id not in (select private.client_ids_of(v_user)) then
      raise exception 'That person does not work on this client.' using errcode = 'EN001';
    end if;
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, engine_key)
    values (r.client_id, r.contact_id, coalesce((p_effect ->> 'opportunity_id')::bigint, v_deal), p_effect ->> 'title',
            (p_effect ->> 'due_at')::timestamptz, v_user, p_effect ->> 'engine_key')
    on conflict (client_id, engine_key) do nothing
    returning id into v_id;
    return jsonb_build_object('kind', v_kind, 'task_id', v_id);

  when 'note_add' then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (r.client_id, r.contact_id, v_deal, 'note', jsonb_build_object('text', p_effect ->> 'text'))
    returning id into v_id;
    return jsonb_build_object('kind', v_kind, 'activity_id', v_id);

  when 'checklist_add' then
    -- the rows of checklistTasks, for the deal's stage now (stage_id, when given, is the stage they were read from: a deal moved since
    -- gets none); each item once per deal (tasks_checklist_once)
    select * into d from public.opportunities o where o.client_id = r.client_id and o.id = v_deal;
    if not found then
      raise exception 'The run''s deal no longer exists' using errcode = '23503';
    end if;
    -- the deal's owner, while that person still reaches the client
    v_user := case when r.client_id in (select private.client_ids_of(d.owner_user_id)) then d.owner_user_id end;
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, checklist_stage_id, checklist_item)
    select r.client_id, d.contact_id, d.id, x.title, x.due_at, v_user, d.stage_id, x.checklist_item
    from jsonb_to_recordset(coalesce(p_effect -> 'rows', '[]'::jsonb)) as x (title text, due_at timestamptz, checklist_item int)
    where p_effect ->> 'stage_id' is null or (p_effect ->> 'stage_id')::bigint = d.stage_id
    on conflict (opportunity_id, checklist_stage_id, checklist_item) do nothing;
    get diagnostics v_n = row_count;
    return jsonb_build_object('kind', v_kind, 'opportunity_id', d.id, 'stage_id', d.stage_id, 'added', v_n);

  when 'stage_move' then
    -- as move_opportunity (ruling 20): the deal locked; a stage of its own pipeline, by keys; nothing when it is there already; else the
    -- stage, status = the stage's kind, closed_at, and one stage_change activity. F's funding_won_guard refuses a funding deal to won (CR024).
    select * into d from public.opportunities o where o.client_id = r.client_id and o.id = v_deal for update;
    if not found then
      raise exception 'The run''s deal no longer exists' using errcode = '23503';
    end if;
    select s.id, s.kind into v_stage, v_stage_kind
    from public.pipeline_stages s
    join public.pipelines p on p.id = s.pipeline_id
    where p.id = d.pipeline_id and p.key = p_effect ->> 'pipeline_key' and s.key = p_effect ->> 'stage_key';
    if not found then
      raise exception 'That stage is not in the deal''s pipeline' using errcode = '23503';
    end if;
    if d.stage_id <> v_stage then
      update public.opportunities o
      set stage_id = v_stage, status = v_stage_kind, closed_at = case when v_stage_kind = 'open' then null else now() end
      where o.id = d.id;
      insert into public.activities (client_id, contact_id, opportunity_id, type, body)
      values (r.client_id, d.contact_id, d.id, 'stage_change', jsonb_build_object('from_stage_id', d.stage_id, 'to_stage_id', v_stage));
    end if;
    return jsonb_build_object('kind', v_kind, 'opportunity_id', d.id, 'stage_id', v_stage);

  when 'deal_create' then
    -- by keys, or the client's first pipeline (lowest position) and its first open stage
    select p.id into v_pipeline from public.pipelines p
    where p.client_id = r.client_id and (p_effect ->> 'pipeline_key' is null or p.key = p_effect ->> 'pipeline_key')
    order by p.position, p.id
    limit 1;
    select s.id, s.kind into v_stage, v_stage_kind from public.pipeline_stages s
    where s.pipeline_id = v_pipeline
      and case when p_effect ->> 'stage_key' is null then s.kind = 'open' else s.key = p_effect ->> 'stage_key' end
    order by s.position, s.id
    limit 1;
    if v_stage is null then
      raise exception 'That pipeline or stage does not exist for this client' using errcode = '23503';
    end if;
    insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name, value_cents, status, closed_at)
    values (r.client_id, v_pipeline, v_stage, r.contact_id, p_effect ->> 'name', coalesce((p_effect ->> 'value_cents')::bigint, 0), v_stage_kind,
            case when v_stage_kind = 'open' then null else now() end)
    returning id into v_id;
    return jsonb_build_object('kind', v_kind, 'opportunity_id', v_id);

  when 'owner_assign', 'owner_rotate' then
    if v_kind = 'owner_assign' then
      -- only a member who reaches the client: an owner or admin of its agency, or staff assigned to it (EF6)
      v_user := (p_effect ->> 'user_id')::uuid;
      if v_user is null or r.client_id not in (select private.client_ids_of(v_user)) then
        raise exception 'That person does not work on this client.' using errcode = 'EN001';
      end if;
    else
      -- the next person of this step's split, picked in this step's own transaction (Task 68)
      if jsonb_typeof(p_effect -> 'users') is distinct from 'array' or jsonb_typeof(p_effect -> 'only_unassigned') is distinct from 'boolean' then
        raise exception 'owner_rotate needs users and only_unassigned' using errcode = '22023';
      end if;
      -- the record's owner now, the record locked as the owner write below locks it: a person's edit cannot slip in between, and the
      -- record is always locked before the split (contact, workflow, run, record, split). A record that is gone uses no turn.
      if v_deal is not null then
        select o.owner_user_id into v_user from public.opportunities o where o.client_id = r.client_id and o.id = v_deal for no key update;
        if not found then
          raise exception 'The run''s deal no longer exists' using errcode = '23503';
        end if;
      else
        select c.owner_user_id into v_user from public.contacts c where c.client_id = r.client_id and c.id = r.contact_id for no key update;
        if not found then
          raise exception 'The run''s contact no longer exists' using errcode = '23503';
        end if;
      end if;
      -- an owner who no longer reaches the client does not count as one
      if (p_effect -> 'only_unassigned')::boolean and v_user is not null and r.client_id in (select private.client_ids_of(v_user)) then
        return jsonb_build_object('kind', v_kind, 'skipped', 'has_owner');
      end if;
      select array_agg((x ->> 'user_id')::uuid order by i), array_agg((x ->> 'weight')::int order by i) into v_users, v_weights
      from jsonb_array_elements(p_effect -> 'users') with ordinality as t (x, i);
      v_user := public.engine_pick_owner(r.client_id, r.workflow_id || ':' || r.node_id, v_users, v_weights);
      if v_user is null then
        raise exception 'Nobody in this step works on this client.' using errcode = 'EN002';
      end if;
    end if;
    if v_deal is not null then
      update public.opportunities o set owner_user_id = v_user where o.client_id = r.client_id and o.id = v_deal;
      return jsonb_build_object('kind', v_kind, 'opportunity_id', v_deal, 'user_id', v_user);
    end if;
    if r.contact_id is null then
      raise exception 'This step needs a record the run does not have' using errcode = '23514';
    end if;
    update public.contacts c set owner_user_id = v_user where c.client_id = r.client_id and c.id = r.contact_id;
    return jsonb_build_object('kind', v_kind, 'contact_id', r.contact_id, 'user_id', v_user);

  when 'run_start' then
    -- a manual start of that workflow of the client for the run's contact, once per step key; matching then applies the target's
    -- re-entry rule and the loop guards (Tasks 6, 76)
    v_id := (p_effect ->> 'workflow_id')::bigint;
    if not exists (select 1 from public.workflows w where w.client_id = r.client_id and w.id = v_id) then
      raise exception 'That workflow does not exist for this client' using errcode = '23503';
    end if;
    -- GoHighLevel's rule (Task 76): only a workflow that is on, not deleted, with a "Started from a contact" trigger takes them. The
    -- executor checks first (and names the workflow in its task); this closes the gap between that read and this step.
    if not exists (select 1 from public.workflows w
                   where w.client_id = r.client_id and w.id = v_id and w.enabled and w.deleted_at is null and 'manual' = any (w.trigger_kinds)) then
      raise exception 'That workflow is off or cannot be started by hand' using errcode = 'EN003';
    end if;
    -- created_at is this statement's time, not the transaction's: the matcher starts a workflow only for events made after it was switched
    -- on (EN39), and a start made now must never look older than the switch-on this check just saw (a manual start starts now)
    insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload,
                                           caused_by_enrollment_id, created_at)
    values (r.client_id, 'manual', 'engine', r.id || ':' || r.node_id || ':' || r.visit_no, 'contact', r.contact_id, r.contact_id,
            jsonb_build_object('match', jsonb_build_object('workflow_id', v_id)), r.id, clock_timestamp())
    on conflict (client_id, source, external_id) do nothing;
    return jsonb_build_object('kind', v_kind, 'workflow_id', v_id);

  when 'runs_exit' then
    -- the contact's live runs (not test runs, not this one) in the workflows named, or in every other workflow. Exiting reads nothing a
    -- switch changes, so it takes no workflow lock (none after this run's own). One contact's runs are leased one at a time (engine_claim),
    -- so two runs never exit each other at once.
    if jsonb_typeof(p_effect -> 'workflow_ids') is distinct from 'array' and p_effect -> 'all_others' is distinct from 'true'::jsonb then
      raise exception 'runs_exit needs workflow_ids or all_others' using errcode = '22023';
    end if;
    -- The runs are locked first (id order), with whether an executor holds them right now (a live lease).
    select array_agg(t.id order by t.id), array_agg(t.id order by t.id) filter (where t.idle) into v_ids, v_idle
    from (select e.id, coalesce(e.locked_until <= now(), true) as idle
          from public.enrollments e
          where e.client_id = r.client_id and e.contact_id = r.contact_id and e.id <> r.id and not e.test
            and e.status in ('active', 'paused', 'failed')
            and case when p_effect -> 'all_others' = 'true'::jsonb then e.workflow_id <> r.workflow_id
                     else e.workflow_id in (select x::bigint from jsonb_array_elements_text(p_effect -> 'workflow_ids') as x) end
          order by e.id
          for update) t;
    -- EN45b/EN46 (Task 76): a send begun and never recorded on a run no executor holds may have gone out: it is recorded as unknown, as
    -- Retry and Skip record it, and never sent again. A run an executor still holds keeps its step: that executor records the outcome
    -- without the lease (EN37), so a message that went out shows as sent.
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
    set status = 'exited', error_code = 'REMOVED_BY_WORKFLOW', ended_at = now(), locked_until = null
    where e.id = any (v_ids);
    perform private.engine_history(x, 'removed', 'REMOVED_BY_WORKFLOW', null, jsonb_build_object('by_workflow', r.workflow_id))
    from unnest(v_ids) as x;
    return jsonb_build_object('kind', v_kind, 'runs', coalesce(cardinality(v_ids), 0));

  when 'dnd_set' then
    v_dnd := public.contact_dnd_auto(r.client_id, r.contact_id, array(select jsonb_array_elements_text(p_effect -> 'channels')),
                                     (p_effect ->> 'on')::boolean, 'workflow');
    return jsonb_strip_nulls(jsonb_build_object('kind', v_kind, 'contact_id', r.contact_id,
      'dnd_removed', (select x ->> 'source' from jsonb_array_elements(v_dnd) as x
                      where (p_effect ->> 'on')::boolean is false and x ->> 'source' in ('sms_stop', 'carrier_opt_out', 'unsubscribe_link')
                      limit 1)));

  else
    raise exception 'unknown effect' using errcode = '22023';
  end case;
end;
$$;

revoke execute on function private.engine_effect(public.enrollments, jsonb) from public, anon, authenticated, service_role;
