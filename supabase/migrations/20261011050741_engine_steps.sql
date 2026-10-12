-- Automation engine Task 7: the step functions that carry out each step of a run exactly once.
--  * How they are called (Task 10 owns the route): each call is its own short transaction (one scopedDb.rpc call). engine_claim runs alone
--    in its own transaction first (it holds the one-claimer lock to its end); then, per claimed run, an internal step is one engine_apply;
--    an outside step is engine_begin, the provider call outside any transaction, then engine_finish. Never claim and run steps in one
--    transaction: the claim lock would serialize every executor. A refusal raised inside one call rolls back that step only.
--  * Every write is guarded by the claimed lease (spec §4.2): the run of p_client_id, active, locked_until = p_lock, and for a step call at
--    p_node_id and p_visit_no; otherwise {"applied": false, "reason": "STALE"} (or false) and nothing changes. A run of another client is
--    never found.
--  * Lock order, as the matcher and Task 4 take them: the run's contact (FOR KEY SHARE: a contact delete waits), its workflow (FOR KEY
--    SHARE: a switch, publish or move waits), then the run (FOR UPDATE). So a queued re-entry start reads its workflow under that lock and
--    never meets a switch-off half done, and no step locks a run before its workflow.
--  * One step key (run, node, visit) is one step_runs row: engine_apply's insert on conflict means the step already happened, so the effect
--    is skipped and the run still advances; engine_begin of a key that exists reports it instead of making a second message. One exception:
--    when the existing row is an outside step that failed, the effect is the node's on_fail work (Task 9) and is applied once (the call
--    advances the run in the same transaction, so the lease cannot pass twice).
--  * Effects run inside p_client_id on the run's own records with engine.enrollment_id set, so the events they cause carry the run's id
--    (Task 6's self-trigger guard). The database's refusals (23503, 23514, EN001, CR020, CR021, CR024, CR033) raise out with their code,
--    and the executor fails the step with it (Task 9; EF6). A stage move follows move_opportunity (ruling 20); the pipelines upgrade later
--    reroutes automated moves and skips archived pipelines (EN8).
--  * Customer messages: the send gate under the per-contact send lock, at send time; the address the gate checked is returned (the contact
--    row is locked for share until the call ends), and the executor sends the text it rendered in memory, never messages.body, which is
--    the redacted copy (Task 5). Staff notices (purpose internal) skip the gate and the lock (EN29 holds customer messages only) and go
--    only to members who reach the client.
--  * A reply or a goal that comes while a step runs (the matcher marks it "late" when the run is leased) is merged into the wait the step
--    writes, and the run is due at once; one the step had already seen when it was claimed goes with the old wait. A new claim takes the
--    mark off (the executor it hands the run to sees the reply in the row), as does a hold (the next claim sees it).
--  * History detail holds kinds, codes and ids (spec §4.7); what a caller passes is masked (SSNs, cards, /d/ and /p/ tokens), loses body,
--    subject, text, phone, email and to, and is cut to fit 2000 bytes. Nothing here writes an amount or a pay link (EN10).
--  * Also here (Task 6 re-review carries): engine_match_events and engine_fire_schedules take at most 50 rows a tick and re-raise errors of
--    classes 42, XX and 0A (a broken migration stops the tick loudly); an event set aside keeps its payload; a ponytail note on
--    engine_claim's head-of-line limit.

-- ---------------------------------------------------------------- helpers (no API role)

-- History detail a step function writes: masked like an event payload (Task 6), without message or contact fields, and within the
-- table's 2000 bytes: strings are cut to 200 characters (and masked again, as a cut can change what a run of digits reads as), else
-- {"trimmed": true}.
create function private.engine_detail(p_detail jsonb) returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  v jsonb := private.redact_json(coalesce(p_detail, '{}'::jsonb));
begin
  if jsonb_typeof(v) <> 'object' then
    return '{}';
  end if;
  v := v - array['body', 'subject', 'text', 'phone', 'email', 'to'];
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

-- The run p_enrollment_id of p_client_id, locked, when the caller holds its lease (active, locked_until = p_lock); else a row of nulls.
create function private.engine_lease(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz) returns public.enrollments
language plpgsql set search_path = ''
as $$
declare
  v_contact bigint;
  v_workflow bigint;
  r public.enrollments;
begin
  -- a run's contact and workflow never change, so they are read before the run is locked
  select e.contact_id, e.workflow_id into v_contact, v_workflow
  from public.enrollments e
  where e.id = p_enrollment_id and e.client_id = p_client_id;
  if found then
    if v_contact is not null then
      perform 1 from public.contacts k where k.id = v_contact for key share;
    end if;
    perform 1 from public.workflows w where w.id = v_workflow for key share;
    select * into r from public.enrollments e
    where e.id = p_enrollment_id and e.client_id = p_client_id and e.status = 'active' and e.locked_until = p_lock
    for update;
  end if;
  return r;
end;
$$;

-- The visit guard [A]: a run at its 500th visit pauses with LOOP_NODE_VISITS (spec §4.6: only that run; the workflow stays on).
create function private.engine_loop_pause(r public.enrollments) returns jsonb
language plpgsql set search_path = ''
as $$
begin
  update public.enrollments e set status = 'paused', error_code = 'LOOP_NODE_VISITS', locked_until = null where e.id = r.id;
  perform private.engine_history(r.id, 'paused', 'LOOP_NODE_VISITS', null, jsonb_build_object('visit_no', r.visit_no));
  return '{"applied": false, "reason": "LOOP_NODE_VISITS"}';
end;
$$;

-- The queued re-entry (Task 6 sets reentry_pending): when a run ends, a new run for the same subject starts now at the first step, if its
-- workflow is still on (the caller holds the workflow's KEY SHARE, so a switch-off cannot be half done). Another live run of the subject
-- (a start that won the race) takes its place.
create function private.engine_start_queued(r public.enrollments) returns void
language plpgsql set search_path = ''
as $$
declare
  v_version bigint;
  v_first text;
  v_run bigint;
begin
  if not r.reentry_pending or r.test then
    return;
  end if;
  select v.id, v.definition #>> '{nodes,0,id}' into v_version, v_first
  from public.workflows w
  join public.workflow_versions v on v.id = w.current_version_id
  where w.id = r.workflow_id and w.enabled and w.deleted_at is null;
  if not found then
    return;  -- off or deleted: no start, as an event for an off workflow starts nothing
  end if;
  insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at,
                                  trigger_id)
  values (r.client_id, r.workflow_id, v_version, r.contact_id, r.subject_type, r.subject_id, v_first, 1, now(), r.trigger_id)
  on conflict (workflow_id, subject_type, subject_id) where status in ('active', 'paused', 'failed') and not test do nothing
  returning id into v_run;
  if v_run is not null then
    perform private.engine_history(v_run, 'started', null, null, '{}');
  end if;
end;
$$;

-- Moves a leased run on by p_next = {"node_id": text | null, "next_run_at"?, "wait"?, "goto"?: {"node", "count"}, "vars"?}. node_id null
-- (the key must be there) completes the run. Otherwise: the node, the next visit, a fresh attempt, no failure, no lease, due at
-- next_run_at (default now), the new wait (default {}), go_to counts and vars merged. A late reply or goal (wait.late, set by the matcher
-- while the run was leased) is kept in the new wait, and the run is due now.
create function private.engine_advance(r public.enrollments, p_next jsonb) returns void
language plpgsql set search_path = ''
as $$
declare
  v_late boolean := coalesce(r.wait -> 'late' = 'true'::jsonb, false);
  v_wait jsonb := coalesce(p_next -> 'wait', '{}'::jsonb);
begin
  if jsonb_typeof(p_next) is distinct from 'object' or not p_next ? 'node_id' or jsonb_typeof(v_wait) <> 'object'
     or jsonb_typeof(coalesce(p_next -> 'vars', '{}'::jsonb)) <> 'object'
     or (p_next ? 'goto' and (jsonb_typeof(p_next #> '{goto,node}') is distinct from 'string'
                              or jsonb_typeof(p_next #> '{goto,count}') is distinct from 'number')) then
    raise exception 'p_next is not a next step' using errcode = '22023';
  end if;

  if p_next ->> 'node_id' is null then
    update public.enrollments e
    set status = 'completed', ended_at = now(), locked_until = null, error_code = null
    where e.id = r.id;
    perform private.engine_history(r.id, 'completed', null, null, '{}');
    perform private.engine_start_queued(r);
    return;
  end if;

  if v_late then
    v_wait := v_wait || jsonb_strip_nulls(jsonb_build_object('fired', r.wait -> 'fired', 'event_id', r.wait -> 'event_id', 'stop', r.wait -> 'stop'));
  end if;
  update public.enrollments e
  set node_id = p_next ->> 'node_id', visit_no = e.visit_no + 1, attempt = 0, first_failed_at = null, locked_until = null, error_code = null,
      next_run_at = case when v_late then now() else coalesce((p_next ->> 'next_run_at')::timestamptz, now()) end,
      wait = v_wait,
      goto_counts = e.goto_counts || case when p_next ? 'goto' then jsonb_build_object(p_next #>> '{goto,node}', p_next #> '{goto,count}')
                                          else '{}'::jsonb end,
      vars = e.vars || coalesce(p_next -> 'vars', '{}'::jsonb)
  where e.id = r.id;
end;
$$;

-- One effect of the fixed list, inside the run's client and on the run's own records. Returns the history detail (kind and ids).
create function private.engine_effect(r public.enrollments, p_effect jsonb) returns jsonb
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
    -- gets none); each item once per deal (tasks_checklist_once), assigned to the deal's owner
    select * into d from public.opportunities o where o.client_id = r.client_id and o.id = v_deal;
    if not found then
      raise exception 'The run''s deal no longer exists' using errcode = '23503';
    end if;
    insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id, checklist_stage_id, checklist_item)
    select r.client_id, d.contact_id, d.id, x.title, x.due_at, d.owner_user_id, d.stage_id, x.checklist_item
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

-- ---------------------------------------------------------------- the step functions (service role)

-- An internal step: the lease and visit checks, the step key, one effect, history, and the advance, in one transaction.
create function public.engine_apply(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_node_id text, p_visit_no int,
                                    p_effect jsonb, p_next jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  v_step bigint;
  v_prior text;
  v_detail jsonb;
begin
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  if r.id is null or r.node_id is distinct from p_node_id or r.visit_no is distinct from p_visit_no then
    return '{"applied": false, "reason": "STALE"}';
  end if;
  if r.visit_no >= 500 then
    return private.engine_loop_pause(r);
  end if;
  if jsonb_typeof(p_effect) is distinct from 'object' then
    raise exception 'p_effect is not an effect' using errcode = '22023';
  end if;

  insert into public.step_runs (client_id, enrollment_id, node_id, visit_no, status)
  values (r.client_id, r.id, r.node_id, r.visit_no, 'done')
  on conflict (enrollment_id, node_id, visit_no) do nothing
  returning id into v_step;
  if v_step is null then
    select s.status into v_prior from public.step_runs s where s.enrollment_id = r.id and s.node_id = r.node_id and s.visit_no = r.visit_no;
  end if;

  if v_step is not null or v_prior = 'failed' then
    perform set_config('engine.enrollment_id', r.id::text, true);
    v_detail := private.engine_effect(r, p_effect);
    perform set_config('engine.enrollment_id', '', true);
  else
    v_detail := jsonb_build_object('kind', p_effect ->> 'kind', 'repeat', true);
  end if;
  perform private.engine_history(r.id, 'step_done', null, null, private.engine_detail(v_detail));
  perform private.engine_advance(r, p_next);
  return jsonb_build_object('applied', true, 'repeat', v_step is null and v_prior is distinct from 'failed');
end;
$$;

-- The first half of an outside step. p_send is null for a step that sends no message (a webhook, a payment), else
-- {channel, purpose, kind?, content_class?, send_anyway?, subject?, body} for a customer message, or {channel: email, purpose: internal,
-- subject?, body, to_user_ids: [uuid]} for a staff notice. Returns {"existing", "step_run_id", "message_id"} for a step key that has a row
-- (the executor applies the lost-outcome table, never a second message), {"go": false, decision...} when the gate does not send (no row
-- written), or {"go": true, "step_run_id", "message_id", "first_sms", "to"}: "to" is the phone or email the gate checked, or the
-- members' emails for a staff notice.
create function public.engine_begin(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_node_id text, p_visit_no int,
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
  if r.id is null or r.node_id is distinct from p_node_id or r.visit_no is distinct from p_visit_no then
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

-- The second half of an outside step: its outcome (done, failed or unknown; a message becomes sent, demo when p_provider_ref = 'demo',
-- failed or unknown, and a sent or demo message to a contact goes on the timeline by its id), history, then the advance by p_next
-- (unknown advances: the run continues, spec §4.3). With p_next null the run keeps its node and lease, for the executor's on_fail
-- (engine_stop, engine_apply or engine_hold). False when the lease or the step run (started, at the run's node and visit) is gone.
create function public.engine_finish(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_step_run_id bigint, p_status text,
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
  if p_status is null or p_status not in ('done', 'failed', 'unknown') then
    raise exception 'p_status must be done, failed or unknown' using errcode = '22023';
  end if;
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  if r.id is null then
    return false;
  end if;
  select * into s from public.step_runs x
  where x.id = p_step_run_id and x.client_id = r.client_id and x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no
    and x.status = 'started'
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
    where m.client_id = r.client_id and m.id = s.message_id
    returning m.contact_id, m.channel into v_contact, v_channel;
    if p_status = 'done' and v_contact is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body)
      values (r.client_id, v_contact, case when r.subject_type = 'opportunity' then r.subject_id end, v_channel,
              jsonb_build_object('message_id', s.message_id));
    end if;
  end if;
  perform private.engine_history(r.id, 'step_' || p_status, p_error_code, null,
                                 jsonb_strip_nulls(jsonb_build_object('step_run_id', s.id, 'message_id', s.message_id)));
  if p_next is not null then
    perform private.engine_advance(r, p_next);
  end if;
  return true;
end;
$$;

-- The run waits at the same node and visit until p_until (a hold: quiet hours, a closed day, a rate limit, a retry, a connection to fix).
-- attempt is what the caller passes; TRANSIENT, CONNECTION_INVALID and GATE_ERROR are failures (first_failed_at, for the ladder's end);
-- the reason is the run's error_code while it waits; a connection hold names its provider in wait.provider (engine_connection_restored).
-- p_quiet writes no history line (Task 74's hourly condition re-checks). A late reply or goal makes the run due now instead.
create function public.engine_hold(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_until timestamptz, p_reason text,
                                   p_detail jsonb, p_attempt int, p_quiet boolean default false) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
begin
  if p_until is null or p_reason is null or p_attempt is null or p_attempt < 0
     or p_reason = 'CONNECTION_INVALID' and coalesce(p_detail ->> 'provider', '') = '' then
    raise exception 'a hold needs a time, a reason, an attempt (and a connection hold its provider)' using errcode = '22023';
  end if;
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  if r.id is null then
    return false;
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

-- The run ends or stops here: failed (a person retries it), paused, exited or completed (ended_at, and the queued re-entry starts). The
-- reason is the run's error_code; history of the same kind.
create function public.engine_stop(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_status text, p_reason text,
                                   p_detail jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
begin
  if p_status is null or p_status not in ('failed', 'paused', 'exited', 'completed') then
    raise exception 'p_status must be failed, paused, exited or completed' using errcode = '22023';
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

-- A connection is back: the client's runs held for it are due now. Runs another transaction holds are skipped (they are being worked on).
create function public.engine_connection_restored(p_client_id bigint, p_provider text) returns int
language sql security definer set search_path = ''
as $$
  with woken as (
    update public.enrollments e set next_run_at = now()
    where e.id in (select x.id from public.enrollments x
                   where x.client_id = p_client_id and x.status = 'active' and x.error_code = 'CONNECTION_INVALID'
                     and x.wait ->> 'provider' = p_provider
                   order by x.id
                   for update skip locked)
    returning 1)
  select count(*)::int from woken;
$$;

-- ---------------------------------------------------------------- matching

-- As in 20261010201552_engine_events_fixes.sql (the newest), plus: at most 50 events a tick; an event set aside keeps its payload (masked
-- on insert; Task 10 trims it after 7 days); errors of classes 42, XX and 0A stop the batch like transient ones (a broken migration must
-- stall loudly, not set every event aside); a reply or goal for a run that is leased right now is marked late (wait.late), so the step
-- in progress keeps it (Task 7, engine_advance).
-- ponytail: one subtransaction per event, so at most 50 a tick (past 64 in one transaction PostgreSQL's per-session subtransaction cache
-- overflows and other sessions' snapshots slow down while it runs).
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

        if v_run is null then
          select r.id into v_prev from public.enrollments r
          where r.workflow_id = w.id and r.subject_type = v_subject and r.subject_id = v_subject_id
            and r.status in ('active', 'paused', 'failed') and not r.test;
          if v_reentry = 'queue' then
            update public.enrollments r set reentry_pending = true where r.id = v_prev;
          elsif not exists (select 1 from public.enrollment_events h
                            where h.client_id = e.client_id and h.enrollment_id = v_prev and h.kind = 'blocked' and h.reason_code = 'REENTRY_LIVE') then
            perform private.engine_history(v_prev, 'blocked', 'REENTRY_LIVE', null, jsonb_build_object('event_id', e.id));
          end if;
          continue;
        end if;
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

-- ---------------------------------------------------------------- schedules

-- As in 20261010201552_engine_events_fixes.sql (the newest), plus: at most 50 schedules a tick (one subtransaction each), and errors of
-- classes 42, XX and 0A stop the tick like transient ones instead of switching every schedule off.
create or replace function public.engine_fire_schedules(p_limit int) returns setof bigint
language plpgsql security definer set search_path = ''
as $$
declare
  w record;
  v_run bigint;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  p_limit := least(p_limit, 50);

  for w in
    select wf.id, wf.client_id, v.id as version_id, v.definition
    from public.workflows wf
    join public.workflow_versions v on v.id = wf.current_version_id
    where wf.enabled and wf.deleted_at is null and wf.next_fire_at <= now() and wf.trigger_kinds @> array['schedule']
    order by wf.next_fire_at
    limit p_limit
    for no key update of wf skip locked
  loop
    v_run := null;
    begin
      insert into public.enrollments (client_id, workflow_id, version_id, subject_type, subject_id, node_id, next_run_at, trigger_id)
      values (w.client_id, w.id, w.version_id, 'client', w.client_id, w.definition #>> '{nodes,0,id}', now(),
              (select t ->> 'id' from jsonb_array_elements(w.definition -> 'triggers') t where t ->> 'kind' = 'schedule' limit 1))
      on conflict (workflow_id, subject_type, subject_id) where status in ('active', 'paused', 'failed') and not test do nothing
      returning id into v_run;
      if v_run is not null then
        perform private.engine_history(v_run, 'started', null, null, '{}');
      end if;
      update public.workflows wf set next_fire_at = private.workflow_next_fire(w.definition, w.client_id, now()) where wf.id = w.id;
    exception when others then
      if left(sqlstate, 2) in ('40', '53', '57', '58', '42', 'XX', '0A') or sqlstate = '55P03' then
        raise;
      end if;
      v_run := null;
      update public.workflows wf set next_fire_at = null where wf.id = w.id;
      raise warning 'engine_fire_schedules: workflow % of client % stopped firing (%)', w.id, w.client_id, sqlstate;
    end;
    if v_run is not null then
      return next v_run;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- the claim

-- As in 20261010201552_engine_events_fixes.sql (the newest), plus: a new lease takes the late mark off the run's wait (the executor it is
-- handed to reads the reply or goal itself, so its own steps must not keep it again); and a ponytail note.
create or replace function public.engine_claim(p_limit int) returns setof public.enrollments
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  v_seen bigint[] := '{}';
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  if not pg_try_advisory_xact_lock(hashtext('engine_claim')) then
    return;
  end if;

  for r in
    select e.*
    from public.enrollments e
    join public.workflows w on w.id = e.workflow_id
    where e.status = 'active' and e.next_run_at <= now() and (e.locked_until is null or e.locked_until < now())
      and (w.enabled or e.test)
      and not exists (select 1 from public.messaging_settings s where s.client_id = e.client_id and s.paused_reason is not null)
      and not exists (select 1 from public.enrollments o where o.client_id = e.client_id and o.contact_id = e.contact_id and o.locked_until > now())
    order by e.next_run_at
    -- ponytail: head-of-line ceiling: a contact with 4 x p_limit or more due runs fills the batch with its own runs, of which one is
    -- leased, and other contacts wait for the next tick; upgrade: pick one due run per contact before the limit
    limit p_limit * 4
    for update of e skip locked
  loop
    continue when coalesce(r.contact_id, -r.id) = any (v_seen);
    v_seen := v_seen || coalesce(r.contact_id, -r.id);
    update public.enrollments e set locked_until = now() + interval '120 seconds', wait = e.wait - 'late' where e.id = r.id returning e.* into r;
    return next r;
    exit when cardinality(v_seen) >= p_limit;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- grants

revoke execute on function private.engine_detail(jsonb), private.engine_lease(bigint, bigint, timestamptz),
  private.engine_loop_pause(public.enrollments), private.engine_start_queued(public.enrollments),
  private.engine_advance(public.enrollments, jsonb), private.engine_effect(public.enrollments, jsonb)
  from public, anon, authenticated, service_role;
revoke execute on function public.engine_apply(bigint, bigint, timestamptz, text, int, jsonb, jsonb),
  public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb),
  public.engine_finish(bigint, bigint, timestamptz, bigint, text, text, text, jsonb),
  public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean),
  public.engine_stop(bigint, bigint, timestamptz, text, text, jsonb),
  public.engine_connection_restored(bigint, text)
  from public, anon, authenticated;
grant execute on function public.engine_apply(bigint, bigint, timestamptz, text, int, jsonb, jsonb),
  public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb),
  public.engine_finish(bigint, bigint, timestamptz, bigint, text, text, text, jsonb),
  public.engine_hold(bigint, bigint, timestamptz, timestamptz, text, jsonb, int, boolean),
  public.engine_stop(bigint, bigint, timestamptz, text, text, jsonb),
  public.engine_connection_restored(bigint, text)
  to service_role;
