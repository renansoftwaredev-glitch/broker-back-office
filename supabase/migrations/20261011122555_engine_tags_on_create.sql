-- Automation engine Task 73. EN13: this migration is re-stamped before the engine merges; nothing depends on the stamp.
--  * EN69 (GoHighLevel parity): a contact CREATED with tags emits one contact.tag_added per tag, after its contact.created, so a "Tag
--    added" workflow starts for a new contact that arrives tagged (made by hand, by a member's action, or by a webhook delivery);
--    imports and syncs (engine.bulk, EN35; a contact written as imported) still emit nothing.
--    - private.engine_contact_events is re-created from its only body (20261010194535_engine_events.sql); the INSERT branch adds the
--      tags, each once, in the order of the contact's tags. Its triggers are unchanged (engine_contact_created fires only when
--      imported_at is null, so an import's contacts emit neither event).
--    - public.webhook_delivery is re-created from its newest body (20261011062525_connections_fixes.sql): its import runs with
--      engine.bulk, so a delivery that MADE its contact adds the tag events itself, after its own lead event. A lead matched to a contact
--      the client had adds none.
--  * "Workflow trigger is" reads enrollments.trigger_id. A queued re-entry (reentry 'queue') used to start with the ended run's trigger;
--    it now starts with the trigger whose event queued it: enrollments.reentry_trigger_id, set beside reentry_pending and reentry_vars
--    by engine_match_events (re-created from its newest body, 20261011084116_apply_pack_workflows.sql; only the queue branch's update
--    changed) and read by private.engine_start_queued (from 20261010224111_engine_reentry_vars.sql; only the insert's trigger changed).
--    A pending start queued before this migration keeps the ended run's trigger.
--  Signatures are unchanged, so create or replace keeps every grant; the grants the newest bodies state are restated here.

alter table public.enrollments add column reentry_trigger_id text check (reentry_trigger_id ~ '^t_[a-z0-9]{6,16}$');
comment on column public.enrollments.reentry_trigger_id is
  'With reentry_pending: the id of the trigger whose event queued the next run; that run records it as its trigger_id (Task 73).';

-- ---------------------------------------------------------------- EN69: a new contact's tags

-- As in 20261010194535_engine_events.sql, with the new contact's tags.
create or replace function private.engine_contact_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.engine_emit(new.client_id, 'contact.created', 'contact', new.id, new.id, '{"match": {}}');
    -- EN69: a contact made with tags has each of them added, once, in the order of its tags
    perform private.engine_emit(new.client_id, 'contact.tag_added', 'contact', new.id, new.id,
                                jsonb_build_object('match', jsonb_build_object('tag', t.tag)))
    from (select u.tag, min(u.n) as n from unnest(new.tags) with ordinality as u (tag, n) where u.tag is not null group by u.tag order by min(u.n)) as t;
  else
    perform private.engine_emit(new.client_id, 'contact.tag_added', 'contact', new.id, new.id,
                                jsonb_build_object('match', jsonb_build_object('tag', t.tag)))
    from (select unnest(new.tags) except select unnest(old.tags)) as t (tag)
    where t.tag is not null;
    perform private.engine_emit(new.client_id, 'contact.tag_removed', 'contact', new.id, new.id,
                                jsonb_build_object('match', jsonb_build_object('tag', t.tag)))
    from (select unnest(old.tags) except select unnest(new.tags)) as t (tag)
    where t.tag is not null;
  end if;
  return null;
end;
$$;
revoke execute on function private.engine_contact_events() from public, anon, authenticated, service_role;

-- As in 20261011062525_connections_fixes.sql, with the tags of a contact the delivery made.
create or replace function public.webhook_delivery(p_client_id bigint, p_endpoint_id bigint, p_external_id text, p_row jsonb, p_consents jsonb)
returns table (contact_id bigint, event_id bigint, duplicate boolean, warnings text[])
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
  v_lead boolean;
  v_source text := 'hook:' || p_endpoint_id;
  v_contact bigint;
  v_created boolean;
  v_phone text;
  v_email text;
  v_consent jsonb;
  v_channel text;
  v_warnings text[] := '{}';
  v_event bigint;
begin
  select e.name, e.lead_source into v_name, v_lead
  from public.webhook_endpoints e
  where e.id = p_endpoint_id and e.client_id = p_client_id and e.direction = 'in' and e.enabled;
  if not found or p_external_id is null or char_length(p_external_id) not between 1 and 200 then
    raise exception 'not a delivery to an inbound endpoint of this client' using errcode = '22023';
  end if;

  -- one delivery of an id at a time: a redelivery waits for the first, then finds its event and writes nothing (EN47)
  perform pg_advisory_xact_lock(hashtextextended('webhook_delivery:' || p_client_id || ':' || v_source || ':' || p_external_id, 0));
  if exists (select 1 from private.automation_events a where a.client_id = p_client_id and a.source = v_source and a.external_id = p_external_id) then
    return query select null::bigint, null::bigint, true, v_warnings;
    return;
  end if;

  select r.contact_id, r.created into v_contact, v_created
  from public.import_contacts(p_client_id, jsonb_build_array(p_row), true) r;
  if v_contact is null then
    raise exception 'the lead was not saved' using errcode = '22023';
  end if;
  -- a contact the delivery made is a new lead on the dashboard and HQ; an update, so it emits no contact.created (EN35)
  if v_created and v_lead then
    update public.contacts c set imported_at = null where c.client_id = p_client_id and c.id = v_contact;
  end if;

  -- EN48: consent for the address the lead gave, never for one the contact already had (fill-only keeps a stored phone or email)
  select c.phone, c.email into v_phone, v_email from public.contacts c where c.client_id = p_client_id and c.id = v_contact;
  for v_consent in select x.value from jsonb_array_elements(coalesce(p_consents, '[]'::jsonb)) x loop
    v_channel := v_consent ->> 'channel';
    if v_channel = 'sms' then
      if nullif(btrim(p_row ->> 'phone'), '') is null or v_phone is distinct from btrim(p_row ->> 'phone') then
        v_warnings := array_append(v_warnings, 'SMS consent not recorded: the contact''s number is not the one sent');
        continue;
      end if;
    elsif v_channel = 'email' then
      if nullif(btrim(p_row ->> 'email'), '') is null or lower(v_email) is distinct from lower(btrim(p_row ->> 'email')) then
        v_warnings := array_append(v_warnings, 'Email consent not recorded: the contact''s email is not the one sent');
        continue;
      end if;
    else
      raise exception 'consent is for sms or email' using errcode = '22023';
    end if;
    -- EN52, EN52b, EN58: evidence, when there is any, must be a yes (every kind of whitespace around it trimmed); marketing consent needs
    -- it. The evidence kept is what the form sent (redacted by the route), not the yes word alone.
    if (v_consent ->> 'purpose' = 'marketing' or coalesce(v_consent ->> 'evidence', '') <> '')
       and lower(btrim(coalesce(v_consent ->> 'evidence', ''), E' \t\r\n\f\v')) not in ('true', 'yes', 'on', '1', 'checked', 'agree', 'agreed') then
      v_warnings := array_append(v_warnings, 'Consent not recorded: the payload did not show it was given');
      continue;
    end if;
    insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
    values (p_client_id, v_contact, v_channel, v_consent ->> 'purpose', 'granted', 'webhook:' || v_name, nullif(v_consent ->> 'evidence', ''));
  end loop;

  v_event := public.engine_event_add(
    p_client_id, case when v_lead then 'lead.received' else 'webhook.received' end, v_source, p_external_id, 'contact', v_contact, v_contact,
    jsonb_build_object('match', jsonb_build_object('source', 'webhook', 'endpoint_id', p_endpoint_id)
                                || case when v_created then '{"created": true}'::jsonb else '{}'::jsonb end));
  if v_event is null then
    -- only a writer outside this lock could have added it; roll the delivery back, and the sender's retry is answered as a duplicate
    raise exception 'delivery already recorded' using errcode = '40001';
  end if;
  -- EN69: a contact the delivery made with tags has each tag added, once, after the lead (the import inside emits nothing, EN35)
  if v_created then
    perform public.engine_event_add(p_client_id, 'contact.tag_added', 'db', gen_random_uuid()::text, 'contact', v_contact, v_contact,
                                    jsonb_build_object('match', jsonb_build_object('tag', t.tag)))
    from (select u.tag, min(u.n) as n from public.contacts c cross join unnest(c.tags) with ordinality as u (tag, n)
          where c.client_id = p_client_id and c.id = v_contact and u.tag is not null group by u.tag order by min(u.n)) as t;
  end if;
  return query select v_contact, v_event, false, v_warnings;
end;
$$;
revoke execute on function public.webhook_delivery(bigint, bigint, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.webhook_delivery(bigint, bigint, text, jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------- a queued re-entry starts as the trigger that queued it

-- As in 20261010224111_engine_reentry_vars.sql, with the queuing trigger.
create or replace function private.engine_start_queued(r public.enrollments) returns void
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
                                  trigger_id, vars)
  values (r.client_id, r.workflow_id, v_version, r.contact_id, r.subject_type, r.subject_id, v_first, 1, now(), coalesce(r.reentry_trigger_id, r.trigger_id),
          coalesce(r.reentry_vars, '{}'::jsonb))
  on conflict (workflow_id, subject_type, subject_id) where status in ('active', 'paused', 'failed') and not test do nothing
  returning id into v_run;
  if v_run is not null then
    perform private.engine_history(v_run, 'started', null, null, '{}');
  end if;
end;
$$;
revoke execute on function private.engine_start_queued(public.enrollments) from public, anon, authenticated, service_role;

-- As in 20261011084116_apply_pack_workflows.sql, with reentry_trigger_id in the queue branch.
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
  v_status text;
  v_read int := 0;
  v_kinds text[];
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
    v_read := v_read + 1;
    v_started := '{}';
    -- the trigger kinds this event can start (EN51): a delivery that made its contact also starts "Contact created"
    v_kinds := array[e.kind] || case when e.kind in ('lead.received', 'webhook.received') and e.payload #> '{match,created}' = 'true'::jsonb
                                     then array['contact.created'] else '{}'::text[] end;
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
      -- version, so a publish committed meanwhile is seen and a switch-off starts nothing. Only a workflow switched on before the event
      -- was made starts on it (EN39): an event from before the switch-on, or from while it was off, starts nothing.
      perform 1 from public.workflows wf
      where wf.client_id = e.client_id and wf.enabled and wf.deleted_at is null and wf.trigger_kinds && v_kinds
        and e.created_at >= wf.enabled_at
        and (e.kind <> 'manual' or wf.id::text = e.payload #>> '{match,workflow_id}')
      order by wf.id
      for key share;
      for w in
        select wf.id, v.id as version_id, v.version, v.definition
        from public.workflows wf
        join public.workflow_versions v on v.id = wf.current_version_id
        where wf.client_id = e.client_id and wf.enabled and wf.deleted_at is null and wf.trigger_kinds && v_kinds
          and e.created_at >= wf.enabled_at
          and (e.kind <> 'manual' or wf.id::text = e.payload #>> '{match,workflow_id}')
        order by wf.id
        for key share of wf
      loop
        v_trigger := null;
        for v_candidate in
          select t.value
          from jsonb_array_elements(w.definition -> 'triggers') with ordinality as t (value, o)
          where t.value ->> 'kind' = any (v_kinds) and coalesce(t.value -> 'params', '{}'::jsonb) <@ coalesce(e.payload -> 'match', '{}'::jsonb)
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

        -- self-trigger: the run whose write made this event pauses (if it is still active); the workflow stays on. A run whose lease is
        -- live may be mid-send, and a pause now would leave its send recorded but the run still at it, for a person's Retry to send again
        -- (EN46): it is marked instead, and engine_claim pauses it once its step has ended; its history says the start was refused.
        if e.caused_by_enrollment_id is not null
           and exists (select 1 from public.enrollments r where r.id = e.caused_by_enrollment_id and r.workflow_id = w.id) then
          update public.enrollments r
          set status = case when r.locked_until > now() then r.status else 'paused' end,
              error_code = case when r.locked_until > now() then r.error_code else 'SELF_TRIGGER' end,
              pause_pending = case when r.locked_until > now() then 'SELF_TRIGGER' end
          where r.id = e.caused_by_enrollment_id and r.status = 'active'
          returning r.status into v_status;
          perform private.engine_history(e.caused_by_enrollment_id, case when v_status = 'paused' then 'paused' else 'blocked' end, 'SELF_TRIGGER',
                                         null, jsonb_build_object('event_id', e.id));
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
            update public.enrollments r
            set reentry_pending = true,
                -- the queuing event's values, so its {{event.<name>}} placeholders render in the run it starts (the latest one wins)
                reentry_vars = private.redact_json(case when jsonb_typeof(e.payload -> 'vars') = 'object' then e.payload -> 'vars' else '{}'::jsonb end),
                -- and its trigger, so "workflow trigger is" reads the trigger whose event started that run (Task 73)
                reentry_trigger_id = v_trigger ->> 'id'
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
  -- how many events this call read, for engine_match_round (a full batch means more may be waiting)
  perform set_config('engine.match_read', v_read::text, true);
end;
$$;
revoke execute on function public.engine_match_events(int) from public, anon, authenticated;
grant execute on function public.engine_match_events(int) to service_role;
