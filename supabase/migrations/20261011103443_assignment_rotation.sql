-- Round-robin and weighted owner assignment (engine Task 68, GHL E15). "Assign an owner" gives one person (owner_assign, Task 7) or takes
-- turns among 2 to 20 people by their shares (owner_rotate, here). The pick and the owner write happen in the step's own engine_apply,
-- under the run's lease: a step key that already ran never picks again, and a step that fails after its pick takes the pick back with it
-- (one transaction), so the split never drifts. Picks of one split are taken one at a time (an advisory lock per client and split, taken
-- last: contact, workflow, run, the record that gets the owner, then the split), so two ticks at once keep it exact. No provider call is
-- made while any of these is held.
-- engine_effect is re-created from its newest body (20261010212449_engine_steps_fixes.sql) with the owner_rotate branch added.
-- EN13: re-stamped before the merge like the other engine migrations; nothing depends on the stamp.

-- ---------------------------------------------------------------- the counters

-- How many records each person of a split has been given. A split is one step of one workflow: rotation_key = '<workflow id>:<node id>',
-- so editing the people in a step keeps everyone's count, and versions of the workflow share it. A person taken off the step's list, or
-- who no longer reaches the client, keeps their row and is not picked; a person added starts at 0, so they get the next records until
-- they catch up with the others' shares.
-- ponytail: counters only grow; add a "start the split again" button if teams change often.
create table private.assignment_rotations (
  client_id bigint not null references public.clients (id) on delete cascade,
  rotation_key text not null check (char_length(rotation_key) between 1 and 200),
  user_id uuid not null,
  assigned int not null default 0 check (assigned >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, rotation_key, user_id)
);
create trigger set_updated_at before update on private.assignment_rotations
  for each row execute function private.set_updated_at();
revoke all on private.assignment_rotations from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the pick

-- The next person of a split: of p_users, only those who still reach the client (an owner or admin of its agency, or staff assigned to
-- it: private.client_ids_of, EF6), the one with the smallest (assigned + 1) / weight, ties by the order of p_users; their count goes up
-- by 1. Null when nobody in the list reaches the client (nothing is counted then). Called by engine_effect inside engine_apply; the
-- service role may call it on its own (each call is one pick).
create function public.engine_pick_owner(p_client_id bigint, p_rotation_key text, p_users uuid[], p_weights int[]) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid;
begin
  if p_client_id is null or coalesce(p_rotation_key, '') = '' or char_length(p_rotation_key) > 200
     or coalesce(cardinality(p_users), 0) not between 1 and 20 or cardinality(p_weights) is distinct from cardinality(p_users)
     or array_position(p_users, null) is not null
     or exists (select 1 from unnest(p_weights) as w where w is null or w not between 1 and 100)
     or (select count(distinct u) from unnest(p_users) as u) <> cardinality(p_users) then
    raise exception 'Pick from 1 to 20 different people, each with a share from 1 to 100' using errcode = '22023';
  end if;

  -- one pick at a time per split; every statement below then reads the counts the pick before it committed
  perform pg_advisory_xact_lock(hashtextextended('rotation:' || p_client_id || ':' || p_rotation_key, 0));

  insert into private.assignment_rotations (client_id, rotation_key, user_id)
  select p_client_id, p_rotation_key, x.user_id
  from unnest(p_users) as x (user_id)
  where p_client_id in (select private.client_ids_of(x.user_id))
  on conflict do nothing;

  select a.user_id into v_user
  from unnest(p_users, p_weights) with ordinality as x (user_id, weight, ord)
  join private.assignment_rotations a on a.client_id = p_client_id and a.rotation_key = p_rotation_key and a.user_id = x.user_id
  where p_client_id in (select private.client_ids_of(x.user_id))
  order by (a.assigned + 1)::numeric / x.weight, x.ord
  limit 1
  for update of a;

  if v_user is not null then
    update private.assignment_rotations a set assigned = a.assigned + 1
    where a.client_id = p_client_id and a.rotation_key = p_rotation_key and a.user_id = v_user;
  end if;
  return v_user;
end;
$$;

revoke execute on function public.engine_pick_owner(bigint, text, uuid[], int[]) from public, anon, authenticated;
grant execute on function public.engine_pick_owner(bigint, text, uuid[], int[]) to service_role;

-- ---------------------------------------------------------------- the effect

-- As in 20261010212449_engine_steps_fixes.sql, plus owner_rotate {users: [{user_id, weight}], only_unassigned}: with only_unassigned and a
-- record that already has an owner, nothing is picked ({"skipped": "has_owner"}); else the next person of the split '<workflow>:<node>'
-- becomes the owner of the run's deal (a deal's run) or contact, as owner_assign does; nobody in the step who reaches the client is EN002
-- (the executor's NO_ASSIGNEE). The signature is unchanged, so its grants stay.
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
begin
  -- the record the effect is on
  if v_kind in ('tag_add', 'tag_remove', 'run_start', 'runs_exit') and r.contact_id is null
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
    if p_effect ->> 'object' = 'opportunity' then
      update public.opportunities o set custom = o.custom || jsonb_build_object(p_effect ->> 'key', p_effect -> 'value')
      where o.client_id = r.client_id and o.id = v_deal;
      return jsonb_build_object('kind', v_kind, 'opportunity_id', v_deal);
    end if;
    update public.contacts c set custom = c.custom || jsonb_build_object(p_effect ->> 'key', p_effect -> 'value')
    where c.client_id = r.client_id and c.id = r.contact_id;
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
      -- record is always locked before the split (contact, workflow, run, record, split)
      v_user := case when v_deal is not null
                     then (select o.owner_user_id from public.opportunities o where o.client_id = r.client_id and o.id = v_deal for no key update)
                     else (select c.owner_user_id from public.contacts c where c.client_id = r.client_id and c.id = r.contact_id for no key update) end;
      if (p_effect -> 'only_unassigned')::boolean and v_user is not null then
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
    insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload,
                                           caused_by_enrollment_id)
    values (r.client_id, 'manual', 'engine', r.id || ':' || r.node_id || ':' || r.visit_no, 'contact', r.contact_id, r.contact_id,
            jsonb_build_object('match', jsonb_build_object('workflow_id', v_id)), r.id)
    on conflict (client_id, source, external_id) do nothing;
    return jsonb_build_object('kind', v_kind, 'workflow_id', v_id);

  when 'runs_exit' then
    -- the contact's live runs (not test runs, not this one) in the workflows named, or in every other workflow. Exiting reads nothing a
    -- switch changes, so it takes no workflow lock (none after this run's own). One contact's runs are leased one at a time (engine_claim),
    -- so two runs never exit each other at once.
    if jsonb_typeof(p_effect -> 'workflow_ids') is distinct from 'array' and p_effect -> 'all_others' is distinct from 'true'::jsonb then
      raise exception 'runs_exit needs workflow_ids or all_others' using errcode = '22023';
    end if;
    with gone as (
      update public.enrollments e
      set status = 'exited', error_code = 'REMOVED_BY_WORKFLOW', ended_at = now(), locked_until = null
      where e.client_id = r.client_id and e.contact_id = r.contact_id and e.id <> r.id and not e.test
        and e.status in ('active', 'paused', 'failed')
        and case when p_effect -> 'all_others' = 'true'::jsonb then e.workflow_id <> r.workflow_id
                 else e.workflow_id in (select x::bigint from jsonb_array_elements_text(p_effect -> 'workflow_ids') as x) end
      returning e.id)
    select array_agg(g.id order by g.id) into v_ids from gone g;
    perform private.engine_history(x, 'removed', 'REMOVED_BY_WORKFLOW', null, jsonb_build_object('by_workflow', r.workflow_id))
    from unnest(v_ids) as x;
    return jsonb_build_object('kind', v_kind, 'runs', coalesce(cardinality(v_ids), 0));

  else
    raise exception 'unknown effect' using errcode = '22023';
  end case;
end;
$$;
