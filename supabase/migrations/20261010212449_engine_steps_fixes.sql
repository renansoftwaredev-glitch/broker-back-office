-- Automation engine Task 7, fix round 1. 20261010205103_engine_steps.sql stays as committed; every function below is re-created from its
-- body there (the newest), with only the changes named here.
--  * I1: a send the provider refused can be tried again. engine_hold frees the current step key when the caller says the provider refused
--    (p_release, or the reasons RATE_LIMIT and CONNECTION_INVALID, which only a provider's answer gives): the started step run is deleted
--    and its message failed with the reason (the gate's caps do not count failed), so the next engine_begin runs the gate again and makes
--    a new message. engine_hold gains p_release (default false), so its old signature is dropped.
--  * M1: the matcher's queued re-entry flags only a live run, and when the live run ended in between, the start is tried again.
--  * M2 (EN37): engine_finish records a started step run's outcome (step run, message, timeline) even when the lease is gone; only the
--    history line and the advance need it (false then). engine_begin refuses an expired lease.
--  * M3: reason and error codes are codes (^[A-Z0-9_]{1,64}$, else 22023) wherever they are stored.
--  * M4: history detail loses body, subject, text, phone, email and to at any depth (private.engine_strip_keys).
--  * M6: a staff notice to members none of whom has an email address is 22023, not a send to nobody.
--  * M7: a stage checklist's tasks go to the deal's owner only while that person still reaches the client.

-- ---------------------------------------------------------------- detail (M4)

-- p_value without the keys body, subject, text, phone, email and to (in any case), in objects at any depth.
create function private.engine_strip_keys(p_value jsonb) returns jsonb
language plpgsql immutable set search_path = ''
as $$
begin
  return case jsonb_typeof(p_value)
    when 'object' then (select coalesce(jsonb_object_agg(x.k, private.engine_strip_keys(x.v)), '{}'::jsonb)
                        from jsonb_each(p_value) as x (k, v)
                        where lower(x.k) not in ('body', 'subject', 'text', 'phone', 'email', 'to'))
    when 'array' then (select coalesce(jsonb_agg(private.engine_strip_keys(x.v) order by x.i), '[]'::jsonb)
                       from jsonb_array_elements(p_value) with ordinality as x (v, i))
    else p_value
  end;
end;
$$;

-- As in 20261010205103_engine_steps.sql, with the keys stripped at any depth.
create or replace function private.engine_detail(p_detail jsonb) returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  v jsonb := private.redact_json(coalesce(p_detail, '{}'::jsonb));
begin
  if jsonb_typeof(v) <> 'object' then
    return '{}';
  end if;
  v := private.engine_strip_keys(v);
  if octet_length(v::text) > 2000 then
    select private.redact_json(coalesce(jsonb_object_agg(x.k, case when jsonb_typeof(x.v) = 'string' then to_jsonb(left(x.v #>> '{}', 200))
                                                                   else x.v end), '{}'::jsonb))
      into v
    from jsonb_each(v) as x (k, v);
  end if;
  if octet_length(v::text) > 2000 then
    return '{"trimmed": true}';
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------- checklist assignee (M7)

-- As in 20261010205103_engine_steps.sql, with a checklist's tasks assigned to the deal's owner only while the owner reaches the client.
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
begin
  -- the record the effect is on
  if v_kind in ('tag_add', 'tag_remove', 'run_start', 'runs_exit') and r.contact_id is null
     or v_kind in ('stage_move', 'checklist_add') and v_deal is null
     or v_kind = 'field_set' and (case when p_effect ->> 'object' = 'opportunity' then v_deal else r.contact_id end) is null
     or v_kind = 'note_add' and r.contact_id is null and v_deal is null then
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

  when 'owner_assign' then
    -- only a member who reaches the client: an owner or admin of its agency, or staff assigned to it (EF6)
    v_user := (p_effect ->> 'user_id')::uuid;
    if v_user is null or r.client_id not in (select private.client_ids_of(v_user)) then
      raise exception 'That person does not work on this client.' using errcode = 'EN001';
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

-- ---------------------------------------------------------------- expired leases, staff notices with no address (M2, M6)

-- As in 20261010205103_engine_steps.sql, plus: an expired lease is STALE; a staff notice that resolves to no email address is 22023.
create or replace function public.engine_begin(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_node_id text, p_visit_no int,
                                    p_provider text, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  s public.step_runs;
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_users uuid[];
  v_phone text;
  v_email text;
  v_gate jsonb := '{"first_sms": false}';
  v_to jsonb;
  v_step bigint;
  v_message bigint;
begin
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  -- an expired lease may be claimed again at any moment: no step begins on it
  if r.id is null or r.node_id is distinct from p_node_id or r.visit_no is distinct from p_visit_no or r.locked_until <= now() then
    return '{"applied": false, "reason": "STALE"}';
  end if;
  if r.visit_no >= 500 then
    return private.engine_loop_pause(r);
  end if;

  select * into s from public.step_runs x where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no;
  if found then
    return jsonb_build_object('existing', s.status, 'step_run_id', s.id, 'message_id', s.message_id);
  end if;

  if p_send is not null then
    if jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
       or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'internal') or p_send ->> 'body' is null then
      raise exception 'p_send is not a message' using errcode = '22023';
    end if;
    if v_purpose = 'internal' then
      -- a staff notice: no gate and no send lock; members who reach the client only (Task 82 adds texts)
      if v_channel <> 'email' or jsonb_typeof(p_send -> 'to_user_ids') is distinct from 'array' then
        raise exception 'a staff notice is an email to members' using errcode = '22023';
      end if;
      v_users := array(select x::uuid from jsonb_array_elements_text(p_send -> 'to_user_ids') as x);
      if cardinality(v_users) = 0 then
        raise exception 'a staff notice needs a member' using errcode = '22023';
      end if;
      if exists (select 1 from unnest(v_users) as u where r.client_id not in (select private.client_ids_of(u))) then
        raise exception 'That person does not work on this client.' using errcode = 'EN001';
      end if;
      select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) into v_to
      from auth.users u where u.id = any (v_users) and u.email is not null;
      if jsonb_array_length(v_to) = 0 then
        raise exception 'None of these members has an email address' using errcode = '22023';
      end if;
    else
      if r.contact_id is null then
        raise exception 'A message to a customer needs the run''s contact' using errcode = '23514';
      end if;
      perform pg_advisory_xact_lock(hashtextextended('send:' || r.contact_id, 0));
      -- locked for share to the end of this call: the address the gate checks is the one returned
      select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = r.contact_id for share;
      v_gate := private.send_gate(r.client_id, r.contact_id, v_channel, v_purpose, r.workflow_id, p_send ->> 'kind', p_send ->> 'content_class',
                                  coalesce((p_send ->> 'send_anyway')::boolean, false), now());
      -- the gate checks a text's number (NO_PHONE); an email needs an address too
      if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
        v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
      end if;
      if v_gate ->> 'decision' is distinct from 'send' then
        return jsonb_build_object('go', false) || v_gate;
      end if;
      v_to := to_jsonb(case when v_channel = 'sms' then v_phone else v_email end);
    end if;
  end if;

  insert into public.step_runs (client_id, enrollment_id, node_id, visit_no, status, attempt, provider)
  values (r.client_id, r.id, r.node_id, r.visit_no, 'started', r.attempt, p_provider)
  returning id into v_step;
  if p_send is not null then
    -- the redact_message trigger stores the masked copy (Task 5)
    insert into public.messages (client_id, contact_id, enrollment_id, step_run_id, channel, direction, purpose, kind, status, provider,
                                 subject, body)
    values (r.client_id, case when v_purpose <> 'internal' then r.contact_id end, r.id, v_step, v_channel, 'out', v_purpose, p_send ->> 'kind',
            'sending', p_provider, p_send ->> 'subject', p_send ->> 'body')
    returning id into v_message;
    update public.step_runs x set message_id = v_message where x.id = v_step;
  end if;
  return jsonb_build_object('go', true, 'step_run_id', v_step, 'message_id', v_message,
                            'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false), 'to', v_to);
end;
$$;

-- ---------------------------------------------------------------- outcomes without the lease (M2, EN37; M3)

-- As in 20261010205103_engine_steps.sql, except: the started step run of this run (by client, run and id) gets its outcome even when the
-- lease is gone (a switch-off, a move, an expired lease); only the history line and the advance need the lease, and false says they did
-- not happen. p_error_code is a code.
create or replace function public.engine_finish(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_step_run_id bigint, p_status text,
                                     p_provider_ref text, p_error_code text, p_next jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  s public.step_runs;
  v_demo boolean := p_status = 'done' and p_provider_ref = 'demo';
  v_contact bigint;
  v_channel text;
begin
  if p_status is null or p_status not in ('done', 'failed', 'unknown') or p_error_code !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'p_status must be done, failed or unknown, and p_error_code a code' using errcode = '22023';
  end if;
  -- the lease first (contact, workflow, run: the order engine_hold takes before it frees a step run); the outcome is recorded either way
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  select * into s from public.step_runs x
  where x.id = p_step_run_id and x.client_id = p_client_id and x.enrollment_id = p_enrollment_id and x.status = 'started'
  for update;
  if not found then
    return false;
  end if;

  update public.step_runs x set status = p_status, provider_ref = p_provider_ref, error_code = p_error_code where x.id = s.id;
  if s.message_id is not null then
    update public.messages m
    set status = case when v_demo then 'demo' when p_status = 'done' then 'sent' else p_status end,
        provider_id = case when v_demo then null else p_provider_ref end,
        error_code = p_error_code,
        sent_at = case when p_status = 'done' then now() end
    where m.client_id = p_client_id and m.id = s.message_id
    returning m.contact_id, m.channel into v_contact, v_channel;
    if p_status = 'done' and v_contact is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body)
      values (p_client_id, v_contact,
              (select case when e.subject_type = 'opportunity' then e.subject_id end from public.enrollments e where e.id = p_enrollment_id),
              v_channel, jsonb_build_object('message_id', s.message_id));
    end if;
  end if;
  -- the history line and the advance need the lease (a run switched off, moved or claimed again since keeps its node)
  if r.id is null or r.node_id is distinct from s.node_id or r.visit_no is distinct from s.visit_no then
    return false;
  end if;
  perform private.engine_history(r.id, 'step_' || p_status, p_error_code, null,
                                 jsonb_strip_nulls(jsonb_build_object('step_run_id', s.id, 'message_id', s.message_id)));
  if p_next is not null then
    perform private.engine_advance(r, p_next);
  end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------- a refused send frees its step (I1; M3)

-- As in 20261010205103_engine_steps.sql, plus p_release and the freeing above; p_reason is a code.
drop function public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean);
create function public.engine_hold(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_until timestamptz, p_reason text,
                                   p_detail jsonb, p_attempt int, p_quiet boolean default false, p_release boolean default false)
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
  -- next engine_begin runs the gate again and makes a new message
  if coalesce(p_release, false) or p_reason in ('RATE_LIMIT', 'CONNECTION_INVALID') then
    with freed as (
      delete from public.step_runs x
      where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no and x.status = 'started'
      returning x.message_id)
    update public.messages m set status = 'failed', error_code = p_reason
    where m.client_id = r.client_id and m.id in (select f.message_id from freed f);
  end if;
  update public.enrollments e
  set next_run_at = case when e.wait -> 'late' = 'true'::jsonb then now() else p_until end,
      attempt = p_attempt,
      first_failed_at = case when p_reason in ('TRANSIENT', 'CONNECTION_INVALID', 'GATE_ERROR') then coalesce(e.first_failed_at, now())
                             else e.first_failed_at end,
      locked_until = null,
      error_code = p_reason,
      -- the next claim reads wait as it is, a late reply or goal included, so it is no longer late
      wait = (e.wait - 'late') || case when p_reason = 'CONNECTION_INVALID' then jsonb_build_object('provider', p_detail ->> 'provider')
                                       else '{}'::jsonb end
  where e.id = r.id;
  if not coalesce(p_quiet, false) then
    perform private.engine_history(r.id, 'held', p_reason, null, private.engine_detail(p_detail));
  end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------- stop (M3)

-- As in 20261010205103_engine_steps.sql, with p_reason a code (or null).
create or replace function public.engine_stop(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_status text, p_reason text,
                                   p_detail jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
begin
  if p_status is null or p_status not in ('failed', 'paused', 'exited', 'completed') or p_reason !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'p_status must be failed, paused, exited or completed, and p_reason a code' using errcode = '22023';
  end if;
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  if r.id is null then
    return false;
  end if;
  update public.enrollments e
  set status = p_status, error_code = p_reason, locked_until = null,
      ended_at = case when p_status in ('exited', 'completed') then now() end
  where e.id = r.id;
  perform private.engine_history(r.id, p_status, p_reason, null, private.engine_detail(p_detail));
  if p_status in ('exited', 'completed') then
    perform private.engine_start_queued(r);
  end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------- the queued re-entry race (M1)

-- As in 20261010205103_engine_steps.sql (the newest), with the re-entry branch above.
create or replace function public.engine_match_events(p_limit int) returns setof bigint
language plpgsql security definer set search_path = ''
as $$
declare
  e private.automation_events;
  w record;
  v_candidate jsonb;
  v_trigger jsonb;
  v_contact bigint;
  v_table text;
  v_subject_ok boolean;
  v_ids bigint[];
  v_patches jsonb[];
  v_urgent boolean[];
  v_ok boolean;
  v_subject text;
  v_subject_id bigint;
  v_reentry text;
  v_prev bigint;
  v_run bigint;
  v_started bigint[];
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  p_limit := least(p_limit, 50);
  -- one matcher at a time: another tick matching right now has these events
  if not pg_try_advisory_xact_lock(hashtext('engine_match')) then
    return;
  end if;

  for e in
    select a.* from private.automation_events a
    where a.processed_at is null and (a.not_before is null or a.not_before <= now())
    order by a.id
    limit p_limit
    for update skip locked
  loop
    v_started := '{}';
    begin
      -- the event's contact, if it still exists, locked against a delete until this event is done; a deleted contact counts as none
      v_contact := null;
      if e.contact_id is not null then
        select k.id into v_contact from public.contacts k where k.client_id = e.client_id and k.id = e.contact_id for key share;
      end if;
      -- the event's own deal, invoice or appointment must be of its client to be a run's subject (a table not made yet: no)
      v_table := case e.subject_type when 'opportunity' then 'opportunities' when 'invoice' then 'invoices' when 'appointment' then 'appointments' end;
      v_subject_ok := v_table is null;  -- a contact (locked above), the client, or no subject
      if v_table is not null and to_regclass('public.' || v_table) is not null then
        execute format('select exists (select 1 from public.%I x where x.client_id = $1 and x.id = $2)', v_table)
          into v_subject_ok using e.client_id, e.subject_id;
      end if;

      -- 1. resume
      select array_agg(x.id order by x.id), array_agg(x.patch order by x.id), array_agg(x.urgent order by x.id) into v_ids, v_patches, v_urgent
      from (
        select r.id,
               case when r.wait ->> 'event' = e.kind or m.goal or m.stop
                    then jsonb_build_object('fired', e.kind, 'event_id', e.id) || case when m.stop then '{"stop": "REPLIED"}'::jsonb else '{}'::jsonb end
               end as patch,
               m.goal or m.stop as urgent,
               coalesce(r.contact_id = v_contact and r.wait ? 'conditions', false) as wake
        from public.enrollments r
        left join public.workflow_versions v on v.id = r.version_id
        cross join lateral (
          select coalesce(jsonb_path_exists(v.definition, '$.goals[*] ? (@.on == $k)', jsonb_build_object('k', e.kind)), false) as goal,
                 e.kind = 'message.replied' and coalesce(v.definition #> '{settings,stop_on_reply}' = 'true'::jsonb, false) as stop) m
        where r.client_id = e.client_id and r.status = 'active'
          and (r.contact_id = v_contact or (r.subject_type = e.subject_type and r.subject_id = e.subject_id))
      ) x
      where x.patch is not null or x.wake;
      if v_ids is not null then
        perform 1 from public.workflows wf
        where wf.id in (select r.workflow_id from public.enrollments r where r.id = any (v_ids))
        order by wf.id
        for key share;
        -- late: read from the row as updated (after waiting for a step that held it), so only a run still leased is marked
        update public.enrollments r
        set wait = r.wait || coalesce(u.patch, '{}'::jsonb)
                   || case when u.patch is not null and u.urgent and r.locked_until is not null then '{"late": true}'::jsonb else '{}'::jsonb end,
            next_run_at = now()
        from unnest(v_ids, v_patches, v_urgent) as u (id, patch, urgent)
        where r.id = u.id and r.status = 'active';
      end if;

      -- 2. start. The workflows are locked first (a switch or publish in progress is waited for), then read again with their current
      -- version, so a publish committed meanwhile is seen and a switch-off starts nothing.
      perform 1 from public.workflows wf
      where wf.client_id = e.client_id and wf.enabled and wf.deleted_at is null and wf.trigger_kinds @> array[e.kind]
        and (e.kind <> 'manual' or wf.id::text = e.payload #>> '{match,workflow_id}')
      order by wf.id
      for key share;
      for w in
        select wf.id, v.id as version_id, v.version, v.definition
        from public.workflows wf
        join public.workflow_versions v on v.id = wf.current_version_id
        where wf.client_id = e.client_id and wf.enabled and wf.deleted_at is null and wf.trigger_kinds @> array[e.kind]
          and (e.kind <> 'manual' or wf.id::text = e.payload #>> '{match,workflow_id}')
        order by wf.id
        for key share of wf
      loop
        v_trigger := null;
        for v_candidate in
          select t.value
          from jsonb_array_elements(w.definition -> 'triggers') with ordinality as t (value, o)
          where t.value ->> 'kind' = e.kind and coalesce(t.value -> 'params', '{}'::jsonb) <@ coalesce(e.payload -> 'match', '{}'::jsonb)
          order by t.o
        loop
          if jsonb_typeof(v_candidate -> 'filter') = 'object' then
            continue when v_contact is null;
            begin
              v_ok := public.engine_contact_matches(e.client_id, v_contact, v_candidate -> 'filter');
            exception when invalid_parameter_value then
              v_ok := false;  -- a filter that no longer reads (a field deleted since) passes nobody
            end;
            continue when not v_ok;
          end if;
          v_trigger := v_candidate;
          exit;
        end loop;
        continue when v_trigger is null;

        v_subject := coalesce(w.definition #>> '{settings,subject}', 'contact');
        v_subject_id := case v_subject when 'contact' then v_contact
                                       when 'client' then e.client_id
                                       else case when e.subject_type = v_subject and v_subject_ok then e.subject_id end end;
        continue when v_subject_id is null;

        -- self-trigger: the run whose write made this event pauses (if it is still active); the workflow stays on
        if e.caused_by_enrollment_id is not null
           and exists (select 1 from public.enrollments r where r.id = e.caused_by_enrollment_id and r.workflow_id = w.id) then
          update public.enrollments r set status = 'paused', error_code = 'SELF_TRIGGER'
          where r.id = e.caused_by_enrollment_id and r.status = 'active';
          perform private.engine_history(e.caused_by_enrollment_id, case when found then 'paused' else 'blocked' end, 'SELF_TRIGGER', null,
                                         jsonb_build_object('event_id', e.id));
          continue;
        end if;

        -- runs per (workflow, contact) in 24 hours [A]
        if v_contact is not null
           and (select count(*) from (select 1 from public.enrollments r
                                      where r.client_id = e.client_id and r.contact_id = v_contact and r.workflow_id = w.id and not r.test
                                        and r.started_at > now() - interval '24 hours'
                                      limit 10) n) >= 10 then
          insert into public.enrollment_events (client_id, workflow_id, version, kind, reason_code, detail)
          values (e.client_id, w.id, w.version, 'blocked', 'RUNS_PER_DAY', jsonb_build_object('contact_id', v_contact, 'event_id', e.id));
          continue;
        end if;

        -- re-entry: never (any earlier run), after_end (a live run: the unique index), queue (a live run keeps one pending start); a
        -- refusal is written once per run
        v_reentry := coalesce(w.definition #>> '{settings,reentry}', 'after_end');
        if v_reentry = 'never' then
          select max(r.id) into v_prev from public.enrollments r
          where r.workflow_id = w.id and r.subject_type = v_subject and r.subject_id = v_subject_id and not r.test;
          if v_prev is not null then
            if not exists (select 1 from public.enrollment_events h
                           where h.client_id = e.client_id and h.enrollment_id = v_prev and h.kind = 'blocked' and h.reason_code = 'REENTRY_NEVER') then
              perform private.engine_history(v_prev, 'blocked', 'REENTRY_NEVER', null, jsonb_build_object('event_id', e.id));
            end if;
            continue;
          end if;
        end if;

        -- a live run of the subject takes the place of the start (queue: it keeps one pending start). When that run ends between the
        -- insert and the lookup (its own step completing it), the insert is tried again, at most 3 times, so the start is not lost.
        for v_try in 1 .. 3 loop
        insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no,
                                        next_run_at, caused_by_event_id, trigger_id, started_by, job_id, vars)
        values (e.client_id, w.id, w.version_id, case when v_subject <> 'client' then v_contact end, v_subject, v_subject_id,
                w.definition #>> '{nodes,0,id}', 1, now(), e.id, v_trigger ->> 'id',
                -- the member who started it (a manual start, a bulk add), if still a user
                case when e.payload ->> 'actor' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     then (select u.id from auth.users u where u.id = (e.payload ->> 'actor')::uuid) end,
                case when e.payload ->> 'job_id' ~ '^[0-9]{1,18}$' then (e.payload ->> 'job_id')::bigint end,
                -- ids and short values the event carries for {{event.<name>}}, masked on insert (redact_vars)
                case when jsonb_typeof(e.payload -> 'vars') = 'object' then e.payload -> 'vars' else '{}'::jsonb end)
        on conflict (workflow_id, subject_type, subject_id) where status in ('active', 'paused', 'failed') and not test do nothing
        returning id into v_run;
          exit when v_run is not null;
          if v_reentry = 'queue' then
            update public.enrollments r set reentry_pending = true
            where r.workflow_id = w.id and r.subject_type = v_subject and r.subject_id = v_subject_id
              and r.status in ('active', 'paused', 'failed') and not r.test
            returning r.id into v_prev;
          else
            select r.id into v_prev from public.enrollments r
            where r.workflow_id = w.id and r.subject_type = v_subject and r.subject_id = v_subject_id
              and r.status in ('active', 'paused', 'failed') and not r.test;
            if v_prev is not null
               and not exists (select 1 from public.enrollment_events h
                               where h.client_id = e.client_id and h.enrollment_id = v_prev and h.kind = 'blocked' and h.reason_code = 'REENTRY_LIVE') then
              perform private.engine_history(v_prev, 'blocked', 'REENTRY_LIVE', null, jsonb_build_object('event_id', e.id));
            end if;
          end if;
          exit when v_prev is not null;
        end loop;
        continue when v_run is null;
        perform private.engine_history(v_run, 'started', null, (select r.started_by from public.enrollments r where r.id = v_run), '{}');
        v_started := v_started || v_run;
      end loop;

      -- 3. processed: the payload keeps only its match keys
      update private.automation_events a
      set processed_at = now(), payload = jsonb_build_object('match', coalesce(a.payload -> 'match', '{}'::jsonb))
      where a.id = e.id;
    exception when others then
      -- a transient failure, or one a migration caused, stops the batch (the next tick retries); anything else sets this event aside
      -- with its code, payload kept
      if left(sqlstate, 2) in ('40', '53', '57', '58', '42', 'XX', '0A') or sqlstate = '55P03' then
        raise;
      end if;
      v_started := '{}';
      update private.automation_events a set processed_at = now(), error_code = sqlstate where a.id = e.id;
      raise warning 'engine_match_events: event % of client % set aside (%)', e.id, e.client_id, sqlstate;
    end;
    return query select unnest(v_started);
  end loop;
end;
$$;

-- ---------------------------------------------------------------- grants

revoke execute on function private.engine_strip_keys(jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean, boolean) to service_role;
