-- Automation engine Task 28b, fix round 1 (review I1, M1, M2; rulings EN129, EN130). EN13: re-stamped before the engine merges; nothing
-- depends on the stamp. 20261013045153_contact_dnd.sql and 20261013050848_contact_dnd_step.sql stay as committed.
--  * EN129: the email unsubscribe link never turns a switch on (it records the revoked marketing consent only, Task 21). Rows it made are
--    removed and the source leaves the table's check; contact_dnd_auto (newest body: 20261013045153) takes ghl and workflow only;
--    engine_effect (newest body: 20261013050848) no longer names it among the opt-outs a workflow removed.
--  * EN130: a STOP or a carrier opt-out never takes over a row anyone set: private.dnd_on (newest body: 20261013045153) leaves an
--    existing row as it is. START still removes only the rows a STOP or a carrier opt-out made, so a member's own switch survives.
--  * M2: contact_dnd_set gains p_confirmed (default false). Without it, removing a row the contact made by opting out (sms_stop,
--    carrier_opt_out) is refused with CR037, so the page asks first even when the STOP came after it loaded. Same body otherwise
--    (20261013045153); the three-argument form is dropped (a default would make a call ambiguous). Workflows go through contact_dnd_auto,
--    which may remove them (EN128).
--  * M1: public.contact_texts_stopped(contact): the STOP (or carrier opt-out) in force for the contact's number and when it came, for the
--    card's notes; a member with access, after MFA. private.sms_suppressions gains stopped_at (when it last became active: a STOP after a
--    START is dated anew); public.sms_opt_out (newest body: 20261013045153) sets it. Grants restated.

-- ---------------------------------------------------------------- EN129: no switch from the unsubscribe link

delete from public.contact_dnd where source = 'unsubscribe_link';
alter table public.contact_dnd drop constraint contact_dnd_source_check;
alter table public.contact_dnd add constraint contact_dnd_source_check
  check (source in ('manual', 'sms_stop', 'carrier_opt_out', 'ghl', 'workflow'));

-- ---------------------------------------------------------------- EN130: on never takes a row over

-- As in 20261013045153_contact_dnd.sql, with a row that is there left as it is, whoever set it.
create or replace function private.dnd_on(p_client_id bigint, p_contact_ids bigint[], p_channels text[], p_source text, p_by uuid)
returns table (contact_id bigint, channel text)
language sql set search_path = ''
as $$
  insert into public.contact_dnd as d (client_id, contact_id, channel, source, set_by)
  select p_client_id, k, c, p_source, p_by
  from (select distinct unnest(p_contact_ids) as k) ks, (select distinct unnest(p_channels) as c) cs
  order by k, c
  on conflict (client_id, contact_id, channel) do nothing
  returning d.contact_id, d.channel;
$$;
revoke execute on function private.dnd_on(bigint, bigint[], text[], text, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- M2: an opt-out's row goes off only when confirmed

drop function public.contact_dnd_set(bigint, text[], boolean);

-- As in 20261013045153_contact_dnd.sql, with p_confirmed: off refuses (CR037) to remove a row the contact made by opting out unless the
-- member confirmed it.
create function public.contact_dnd_set(p_contact_id bigint, p_channels text[], p_on boolean, p_confirmed boolean default false) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_agency bigint;
  v_user uuid := (select auth.uid());
  r record;
begin
  if p_on is null or not private.dnd_channels_ok(p_channels) then
    raise exception 'choose texts, email or calls' using errcode = '22023';
  end if;
  select k.client_id into v_client from public.contacts k where k.id = p_contact_id;
  if v_client is null then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  select c.agency_id into strict v_agency from public.clients c where c.id = v_client;
  if p_on then
    for r in select * from private.dnd_on(v_client, array[p_contact_id], p_channels, 'manual', v_user) loop
      perform private.audit(v_agency, v_client, 'contact.dnd_on', 'contact', p_contact_id::text, null,
        jsonb_build_object('channel', r.channel, 'source', 'manual'), v_user);
    end loop;
  else
    if not coalesce(p_confirmed, false) and exists (
      select 1 from public.contact_dnd d
      where d.client_id = v_client and d.contact_id = p_contact_id and d.channel = any (p_channels) and d.source in ('sms_stop', 'carrier_opt_out')) then
      raise exception 'They opted out themselves. Confirm to turn this off.' using errcode = 'CR037';
    end if;
    for r in select * from private.dnd_off(v_client, p_contact_id, p_channels) loop
      perform private.audit(v_agency, v_client, 'contact.dnd_off', 'contact', p_contact_id::text,
        jsonb_build_object('channel', r.channel, 'source', r.source), null, v_user);
    end loop;
  end if;
end;
$$;
revoke execute on function public.contact_dnd_set(bigint, text[], boolean, boolean) from public, anon, authenticated, service_role;
grant execute on function public.contact_dnd_set(bigint, text[], boolean, boolean) to authenticated;

-- ---------------------------------------------------------------- EN129: the service role's switch, for the import and workflows

-- As in 20261013045153_contact_dnd.sql, with on from the GoHighLevel import and workflows only.
create or replace function public.contact_dnd_auto(p_client_id bigint, p_contact_id bigint, p_channels text[], p_on boolean, p_source text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_changed jsonb := '[]';
  r record;
begin
  if p_on is null or not private.dnd_channels_ok(p_channels)
     or (p_on and p_source is distinct from 'ghl' and p_source is distinct from 'workflow')
     or (not p_on and p_source is distinct from 'workflow') then
    raise exception 'not a known do not disturb change' using errcode = '22023';
  end if;
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  if p_on then
    for r in select * from private.dnd_on(p_client_id, array[p_contact_id], p_channels, p_source, null) loop
      v_changed := v_changed || jsonb_build_array(jsonb_build_object('channel', r.channel, 'source', p_source));
      if p_source = 'workflow' then
        perform private.audit(v_agency, p_client_id, 'contact.dnd_on', 'contact', p_contact_id::text, null,
          jsonb_build_object('channel', r.channel, 'source', p_source), null);
      end if;
    end loop;
  else
    for r in select * from private.dnd_off(p_client_id, p_contact_id, p_channels) loop
      v_changed := v_changed || jsonb_build_array(jsonb_build_object('channel', r.channel, 'source', r.source));
      perform private.audit(v_agency, p_client_id, 'contact.dnd_off', 'contact', p_contact_id::text,
        jsonb_build_object('channel', r.channel, 'source', r.source), null, null);
    end loop;
  end if;
  return v_changed;
end;
$$;
revoke execute on function public.contact_dnd_auto(bigint, bigint, text[], boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.contact_dnd_auto(bigint, bigint, text[], boolean, text) to service_role;

-- ---------------------------------------------------------------- M1: when a STOP came, for the card

alter table private.sms_suppressions add column stopped_at timestamptz;
update private.sms_suppressions set stopped_at = created_at;
alter table private.sms_suppressions alter column stopped_at set default now(), alter column stopped_at set not null;

-- As in 20261013045153_contact_dnd.sql, with stopped_at set again when a lifted suppression becomes active.
create or replace function public.sms_opt_out(p_client_id bigint, p_phone text, p_source text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_active boolean;
begin
  if p_source is null or p_source not in ('stop', 'opt_out_phrase', '21610', 'ghl_dnd') or p_phone is null or p_phone !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'an opt-out needs an E.164 number and a known source' using errcode = '22023';
  end if;
  insert into private.sms_suppressions as s (client_id, phone_sha256, source)
  values (p_client_id, private.phone_hash(p_phone), p_source)
  on conflict (client_id, phone_sha256) do update set source = excluded.source, lifted_at = null, stopped_at = now()
    where s.lifted_at is not null
  returning true into v_active;

  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select p_client_id, k.id, 'sms', p.purpose, 'revoked',
         case p_source when '21610' then 'carrier_opt_out' when 'ghl_dnd' then 'ghl_dnd' else 'sms_stop' end,
         case p_source when '21610' then 'Twilio error 21610' when 'ghl_dnd' then 'GoHighLevel do not disturb' else 'Inbound opt-out' end
  from public.contacts k
  cross join (values ('marketing'), ('transactional')) as p (purpose)
  where k.client_id = p_client_id and k.phone = p_phone
    and (select c.status from public.consents c
         where c.client_id = p_client_id and c.contact_id = k.id and c.channel = 'sms' and c.purpose = p.purpose
         order by c.captured_at desc, c.id desc limit 1) is distinct from 'revoked';

  perform private.dnd_on(p_client_id, array(select k.id from public.contacts k where k.client_id = p_client_id and k.phone = p_phone),
    array['sms'], case p_source when '21610' then 'carrier_opt_out' when 'ghl_dnd' then 'ghl' else 'sms_stop' end, null);
  return coalesce(v_active, false);
end;
$$;
revoke execute on function public.sms_opt_out(bigint, text, text) from public, anon, authenticated;
grant execute on function public.sms_opt_out(bigint, text, text) to service_role;

-- The opt-out in force for the contact's number, if any: sms_stop (STOP or a plain-language opt-out), carrier_opt_out (21610), ghl (GHL's
-- DND) or manual, and when it last became active. A member with access to the contact's client, after MFA; the number itself never
-- leaves. No row: texts are not suppressed.
create function public.contact_texts_stopped(p_contact_id bigint) returns table (source text, stopped_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_client bigint;
  v_phone text;
begin
  select k.client_id, k.phone into v_client, v_phone from public.contacts k where k.id = p_contact_id;
  if v_client is null then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  return query
    select case s.source when '21610' then 'carrier_opt_out' when 'ghl_dnd' then 'ghl' when 'manual' then 'manual' else 'sms_stop' end, s.stopped_at
    from private.sms_suppressions s
    where v_phone is not null and s.client_id = v_client and s.phone_sha256 = private.phone_hash(v_phone) and s.lifted_at is null;
end;
$$;
revoke execute on function public.contact_texts_stopped(bigint) from public, anon, authenticated, service_role;
grant execute on function public.contact_texts_stopped(bigint) to authenticated;

-- ---------------------------------------------------------------- EN129: the workflow step's history

-- As in 20261013050848_contact_dnd_step.sql, with the unsubscribe link no longer among the opt-outs a workflow may name as removed.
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
                      where (p_effect ->> 'on')::boolean is false and x ->> 'source' in ('sms_stop', 'carrier_opt_out')
                      limit 1)));

  else
    raise exception 'unknown effect' using errcode = '22023';
  end case;
end;
$$;

revoke execute on function private.engine_effect(public.enrollments, jsonb) from public, anon, authenticated, service_role;
