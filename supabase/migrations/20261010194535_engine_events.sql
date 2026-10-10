-- Automation engine Task 6: how things that happen in the CRM become runs.
--  * Capture: after-row triggers on contacts, opportunities and tasks write events into private.automation_events through
--    private.engine_emit (source db). Nothing is emitted while engine.bulk is 'on' in the transaction: import_contacts sets it, so a CSV
--    or GHL import starts no runs, and the parity bulk runs will (GHL row A18). A write the engine makes for a run carries the run's id
--    (engine.enrollment_id, set by Task 7), so that run never starts its own workflow again.
--  * Outside events (webhooks, providers) come in through engine_event_add, once per (client, source, external id).
--  * The tick: engine_match_events resumes waiting runs and starts new ones, engine_fire_schedules starts schedule runs, engine_claim
--    leases due runs to the executor. They and engine_contact_matches are for the service role only, as postgres-owned definers: it has
--    no usage on schema private and no execute on contacts_in_segment (EF12).
--  * Lock order (Task 4): the event's contact (FOR KEY SHARE: a contact delete locks the contact before it deletes the contact's runs),
--    then a workflow (FOR KEY SHARE, or FOR NO KEY UPDATE in the schedule tick) before any of its runs. The claim locks runs only, with
--    SKIP LOCKED.
--  * History reason codes written here: SELF_TRIGGER (a run's own write would start its workflow again: that run pauses, spec §4.6),
--    RUNS_PER_DAY (a workflow started 10 runs for one contact in 24 hours [A]), REENTRY_NEVER (the workflow runs once per subject),
--    REENTRY_LIVE (the subject is already in it). History detail holds ids only.
--  * Engine-written JSON (event payloads, and so run vars) never keeps an SSN, a card number or a /d/ or /p/ link token: they are masked
--    as in a stored message body (EN14), never refused, so an inbound event is never lost.

-- ---------------------------------------------------------------- masking engine JSON (EN14)

-- p_value with every string masked by private.redact_text (Task 5); keys, numbers and the shape are kept, as F's guard checks strings
-- only (private.json_strings). Returns p_value itself when its text holds nothing to mask: anything a string holds shows the same in the
-- JSON text, between quotes.
create function private.redact_json(p_value jsonb) returns jsonb
language plpgsql immutable parallel safe set search_path = ''
as $$
begin
  if private.sensitive_kind(p_value::text) is null and p_value::text !~* '(?:/|%2f)[dp](?:/|%2f)[A-Za-z0-9_-]{43}' then
    return p_value;
  end if;
  return case jsonb_typeof(p_value)
    when 'string' then to_jsonb(private.redact_text(p_value #>> '{}'))
    when 'object' then (select coalesce(jsonb_object_agg(x.k, private.redact_json(x.v)), '{}'::jsonb) from jsonb_each(p_value) as x (k, v))
    when 'array' then (select coalesce(jsonb_agg(private.redact_json(x.v) order by x.i), '[]'::jsonb)
                       from jsonb_array_elements(p_value) with ordinality as x (v, i))
    else p_value
  end;
end;
$$;

-- Every writer of an event payload or a run's vars passes through here (this task, Tasks 7, 11, 33, 77). Security definer, owned by
-- postgres: the engine (service role) writes runs and has no usage on schema private.
create function private.redact_engine_json() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'automation_events' then
    new.payload := private.redact_json(new.payload);
  else
    new.vars := private.redact_json(new.vars);
  end if;
  return new;
end;
$$;

create trigger redact_payload before insert or update of payload on private.automation_events
  for each row execute function private.redact_engine_json();
create trigger redact_vars before insert or update of vars on public.enrollments
  for each row execute function private.redact_engine_json();

-- ---------------------------------------------------------------- capture

-- One event from a database write. Called by the capture triggers below and by the engine's own definers (postgres), never by an API role.
create function private.engine_emit(p_client_id bigint, p_kind text, p_subject_type text, p_subject_id bigint, p_contact_id bigint,
                                    p_payload jsonb) returns void
language plpgsql set search_path = ''
as $$
begin
  if current_setting('engine.bulk', true) = 'on' then
    return;
  end if;
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload,
                                         caused_by_enrollment_id)
  values (p_client_id, p_kind, 'db', gen_random_uuid()::text, p_subject_type, p_subject_id, p_contact_id, p_payload,
          nullif(current_setting('engine.enrollment_id', true), '')::bigint);
end;
$$;

-- contact.created for a contact made by hand or by the engine (an imported one has imported_at); contact.tag_added / tag_removed, one per
-- tag. Security definer, owned by postgres: members fire it, and private is closed to them.
create function private.engine_contact_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.engine_emit(new.client_id, 'contact.created', 'contact', new.id, new.id, '{"match": {}}');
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

create trigger engine_contact_created after insert on public.contacts
  for each row when (new.imported_at is null) execute function private.engine_contact_events();
create trigger engine_contact_tags after update of tags on public.contacts
  for each row when (old.tags is distinct from new.tags) execute function private.engine_contact_events();

-- opportunity.stage_entered when a deal is made or changes stage. Its match keys are the pipeline's and stage's keys and the stage's kind,
-- never names (EN17): a shared template can say "any won stage".
create function private.engine_opportunity_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.engine_emit(new.client_id, 'opportunity.stage_entered', 'opportunity', new.id, new.contact_id,
                              jsonb_build_object('match', jsonb_build_object('pipeline_key', p.key, 'stage_key', s.key, 'stage_kind', s.kind)))
  from public.pipeline_stages s
  join public.pipelines p on p.id = s.pipeline_id
  where s.id = new.stage_id;
  return null;
end;
$$;

create trigger engine_stage_entered after insert on public.opportunities
  for each row execute function private.engine_opportunity_events();
create trigger engine_stage_changed after update of stage_id on public.opportunities
  for each row when (old.stage_id is distinct from new.stage_id) execute function private.engine_opportunity_events();

-- task.completed when a task is marked done. Its subject is its deal, else its contact (the trigger's subjects: contact, opportunity).
create function private.engine_task_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.engine_emit(new.client_id, 'task.completed',
                              case when new.opportunity_id is not null then 'opportunity' when new.contact_id is not null then 'contact' end,
                              coalesce(new.opportunity_id, new.contact_id), new.contact_id, '{"match": {}}');
  return null;
end;
$$;

create trigger engine_task_completed after update of done_at on public.tasks
  for each row when (old.done_at is null and new.done_at is not null) execute function private.engine_task_events();

-- ---------------------------------------------------------------- outside events and filters (service role)

-- An event from outside (a webhook, a provider, Task 11 on). Returns its id, or null when (client, source, external id) came before.
create function public.engine_event_add(p_client_id bigint, p_kind text, p_source text, p_external_id text, p_subject_type text,
                                        p_subject_id bigint, p_contact_id bigint, p_payload jsonb) returns bigint
language sql security definer set search_path = ''
as $$
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values (p_client_id, p_kind, p_source, p_external_id, p_subject_type, p_subject_id, p_contact_id, coalesce(p_payload, '{}'))
  on conflict (client_id, source, external_id) do nothing
  returning id;
$$;

-- Whether one contact is in a saved filter (a trigger's filter; segment filter v1, contacts_in_segment). 22023 for a filter that does
-- not read (a field deleted since).
-- ponytail: scans the segment; add a single-contact predicate when a client passes 10,000 contacts.
create function public.engine_contact_matches(p_client_id bigint, p_contact_id bigint, p_filter jsonb) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.contacts_in_segment(p_client_id, p_filter) c where c.id = p_contact_id);
$$;

-- ---------------------------------------------------------------- matching

-- One history line on run p_run, at its version and step.
create function private.engine_history(p_run bigint, p_kind text, p_reason text, p_actor uuid, p_detail jsonb) returns void
language sql set search_path = ''
as $$
  insert into public.enrollment_events (client_id, enrollment_id, workflow_id, version, node_id, kind, reason_code, actor_user_id, detail, test)
  select r.client_id, r.id, r.workflow_id, v.version, r.node_id, p_kind, p_reason, p_actor, p_detail, r.test
  from public.enrollments r
  left join public.workflow_versions v on v.id = r.version_id
  where r.id = p_run;
$$;

-- The tick's matcher. Takes up to p_limit unprocessed events that are due (not_before null or past; a bulk add's later batches wait,
-- Task 77), oldest first, skipping those another tick holds, and for each:
--  1. Resume: the client's active runs of the event's contact (or subject) that wait for this event, whose version has a goal on it, or
--     (a reply) whose workflow stops on a reply get wait.fired / wait.event_id (and wait.stop = 'REPLIED') and are due now. Any event for a
--     contact also makes that contact's runs waiting on conditions due now (Task 74).
--  2. Start: each enabled workflow of the client with a trigger of this kind (a manual event: only the workflow it names), re-checked
--     under its FOR KEY SHARE lock, so a workflow switched off meanwhile starts nothing (Task 4). Its triggers of this kind are tried in
--     order; the first whose params the event's match keys contain (empty params match any) and whose filter (if any) the contact passes
--     starts at most one run, at the first node, after the guards (self-trigger, runs per day, re-entry). The run's subject is the
--     workflow's settings.subject: the event's contact, the whole client, or the event's own subject of that type (else no run).
--  3. The event is processed and its payload cut to its match keys (spec §4.7).
-- A paused client's events still start runs (GHL row O16): only the claim waits for the pause to lift. Returns the new runs' ids.
-- ponytail: waiting batch events are skipped by the scan; give them their own index if one client queues more than 100,000.
create function public.engine_match_events(p_limit int) returns setof bigint
language plpgsql security definer set search_path = ''
as $$
declare
  e private.automation_events;
  w record;
  v_candidate jsonb;
  v_trigger jsonb;
  v_contact bigint;
  v_ids bigint[];
  v_patches jsonb[];
  v_ok boolean;
  v_subject text;
  v_subject_id bigint;
  v_reentry text;
  v_prev bigint;
  v_run bigint;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;

  for e in
    select a.* from private.automation_events a
    where a.processed_at is null and (a.not_before is null or a.not_before <= now())
    order by a.id
    limit p_limit
    for update skip locked
  loop
    -- the event's contact, if it still exists, locked against a delete until this event is done; a deleted contact counts as none
    v_contact := null;
    if e.contact_id is not null then
      select k.id into v_contact from public.contacts k where k.client_id = e.client_id and k.id = e.contact_id for key share;
    end if;

    -- 1. resume
    select array_agg(x.id order by x.id), array_agg(x.patch order by x.id) into v_ids, v_patches
    from (
      select r.id,
             case when r.wait ->> 'event' = e.kind or m.goal or m.stop
                  then jsonb_build_object('fired', e.kind, 'event_id', e.id) || case when m.stop then '{"stop": "REPLIED"}'::jsonb else '{}'::jsonb end
             end as patch,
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
      update public.enrollments r
      set wait = r.wait || coalesce(u.patch, '{}'::jsonb), next_run_at = now()
      from unnest(v_ids, v_patches) as u (id, patch)
      where r.id = u.id and r.status = 'active';
    end if;

    -- 2. start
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
                                     else case when e.subject_type = v_subject then e.subject_id end end;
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

      -- re-entry: never (any earlier run), after_end (a live run: the unique index), queue (a live run keeps one pending start)
      v_reentry := coalesce(w.definition #>> '{settings,reentry}', 'after_end');
      if v_reentry = 'never' then
        select max(r.id) into v_prev from public.enrollments r
        where r.workflow_id = w.id and r.subject_type = v_subject and r.subject_id = v_subject_id and not r.test;
        if v_prev is not null then
          perform private.engine_history(v_prev, 'blocked', 'REENTRY_NEVER', null, jsonb_build_object('event_id', e.id));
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
        else
          perform private.engine_history(v_prev, 'blocked', 'REENTRY_LIVE', null, jsonb_build_object('event_id', e.id));
        end if;
        continue;
      end if;
      perform private.engine_history(v_run, 'started', null, (select r.started_by from public.enrollments r where r.id = v_run), '{}');
      return next v_run;
    end loop;

    -- 3. processed: the payload keeps only its match keys
    update private.automation_events a
    set processed_at = now(), payload = jsonb_build_object('match', coalesce(a.payload -> 'match', '{}'::jsonb))
    where a.id = e.id;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- schedules

-- Enabled workflows whose schedule is due, earliest first, skipping those a switch or another tick holds: one run about the whole
-- business (subject client), unless one is live, then the next fire time in the client's zone, from now (no catch-up of missed times).
-- A paused client's schedules still fire (GHL row O16).
create function public.engine_fire_schedules(p_limit int) returns setof bigint
language plpgsql security definer set search_path = ''
as $$
declare
  w record;
  v_trigger jsonb;
  v_run bigint;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;

  for w in
    select wf.id, wf.client_id, v.id as version_id, v.definition, c.timezone
    from public.workflows wf
    join public.workflow_versions v on v.id = wf.current_version_id
    join public.clients c on c.id = wf.client_id
    where wf.enabled and wf.deleted_at is null and wf.next_fire_at <= now() and wf.trigger_kinds @> array['schedule']
    order by wf.next_fire_at
    limit p_limit
    for no key update of wf skip locked
  loop
    select t.value into v_trigger from jsonb_array_elements(w.definition -> 'triggers') as t (value) where t.value ->> 'kind' = 'schedule' limit 1;
    insert into public.enrollments (client_id, workflow_id, version_id, subject_type, subject_id, node_id, next_run_at, trigger_id)
    values (w.client_id, w.id, w.version_id, 'client', w.client_id, w.definition #>> '{nodes,0,id}', now(), v_trigger ->> 'id')
    on conflict (workflow_id, subject_type, subject_id) where status in ('active', 'paused', 'failed') and not test do nothing
    returning id into v_run;
    if v_run is not null then
      perform private.engine_history(v_run, 'started', null, null, '{}');
      return next v_run;
    end if;
    update public.workflows wf set next_fire_at = private.next_fire(v_trigger -> 'params', w.timezone, now()) where wf.id = w.id;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- the claim

-- Leases up to p_limit due runs to the executor for 120 seconds [A], at most one per contact (a run with no contact counts alone), and
-- none of a contact whose other run is leased right now. Skipped: runs another claim holds, runs of a paused client (they go on from the
-- node they reached once the pause lifts, with every gate checked again: GHL row O16) and runs of a workflow that is off, test runs
-- aside (a race with the switch; Task 7 carry). DISTINCT ON cannot be combined with FOR UPDATE, so the loop picks one per contact.
-- ponytail: a paused client's due runs are scanned past on every claim; park them (next_run_at null) if one holds thousands.
create function public.engine_claim(p_limit int) returns setof public.enrollments
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  v_seen bigint[] := '{}';
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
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
    limit p_limit * 4
    for update of e skip locked
  loop
    continue when coalesce(r.contact_id, -r.id) = any (v_seen);
    v_seen := v_seen || coalesce(r.contact_id, -r.id);
    update public.enrollments e set locked_until = now() + interval '120 seconds' where e.id = r.id returning e.* into r;
    return next r;
    exit when cardinality(v_seen) >= p_limit;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- indexes

-- A subject's runs: resuming by subject, and re-entry "never" (any earlier run of the workflow for the subject).
create index enrollments_subject_idx on public.enrollments (subject_type, subject_id, workflow_id);
-- the schedule tick
create index workflows_next_fire_idx on public.workflows (next_fire_at) where enabled and next_fire_at is not null;

-- ---------------------------------------------------------------- grants

revoke execute on function private.redact_json(jsonb), private.redact_engine_json(),
  private.engine_emit(bigint, text, text, bigint, bigint, jsonb), private.engine_contact_events(), private.engine_opportunity_events(),
  private.engine_task_events(), private.engine_history(bigint, text, text, uuid, jsonb)
  from public, anon, authenticated, service_role;
revoke execute on function public.engine_event_add(bigint, text, text, text, text, bigint, bigint, jsonb),
  public.engine_contact_matches(bigint, bigint, jsonb), public.engine_match_events(int), public.engine_fire_schedules(int),
  public.engine_claim(int)
  from public, anon, authenticated;
grant execute on function public.engine_event_add(bigint, text, text, text, text, bigint, bigint, jsonb),
  public.engine_contact_matches(bigint, bigint, jsonb), public.engine_match_events(int), public.engine_fire_schedules(int),
  public.engine_claim(int)
  to service_role;

-- ---------------------------------------------------------------- zone names (Task 5 re-review carry)

-- As in 20261010191907_send_gate_zone_names.sql, with every part after the area a name too (a capital, then letters, _ or -): made-up
-- names such as Pst/8 or Xyz/-14 read as fixed offsets in PostgreSQL. Every Area/Location name of pg_timezone_names (518 today) passes.
create or replace function private.is_zone_name(p_zone text) returns boolean
language plpgsql stable set search_path = ''
as $$
begin
  if p_zone is null or p_zone !~ '^[A-Z][A-Za-z_]+(/[A-Z][A-Za-z_-]+)+$' or p_zone ~ '^Etc/' then
    return false;
  end if;
  perform now() at time zone p_zone;
  return true;
exception when others then
  return false;
end;
$$;

-- ---------------------------------------------------------------- imports start no runs

-- import_contacts, sixth version: the body of 20261008143421_contacts_imported_at.sql (the newest, EF17) with one new first statement,
-- engine.bulk on for the rest of the transaction, so the rows it creates or fills start no runs (a CSV or GHL import of 5,000 rows starts
-- none). Signature, security settings and grants as there.
create or replace function public.import_contacts(p_client_id bigint, p_rows jsonb, p_fill_only boolean default false)
returns table (idx int, contact_id bigint, created boolean, tags_dropped int)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_max_tags constant int := 50;
  v_row jsonb;
  v_idx int;
  v_first text;
  v_last text;
  v_email text;
  v_phone text;
  v_source text;
  v_tags text[];
  v_custom jsonb;
  v_blocked boolean;
  v_id bigint;
  v_stored text[];
  v_new text[];
  v_room int;
  v_dropped int;
begin
  perform set_config('engine.bulk', 'on', true);
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a JSON array' using errcode = '22023';
  end if;

  if not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('import_contacts:' || p_client_id, 0));

  for v_row, v_idx in
    select r.value, r.ordinality::int
    from jsonb_array_elements(p_rows) with ordinality as r (value, ordinality)
    order by r.ordinality
  loop
    if jsonb_typeof(v_row) <> 'object' then
      raise exception 'each row must be a JSON object' using errcode = '22023';
    end if;

    v_first := nullif(btrim(v_row ->> 'first_name'), '');
    v_last := nullif(btrim(v_row ->> 'last_name'), '');
    v_email := nullif(btrim(v_row ->> 'email'), '');
    v_phone := nullif(btrim(v_row ->> 'phone'), '');
    v_source := nullif(btrim(v_row ->> 'source'), '');
    v_custom := case when jsonb_typeof(v_row -> 'custom') = 'object' then v_row -> 'custom' else '{}'::jsonb end;
    -- a required field the row has no value for: such a row may update a contact but not create one
    v_blocked := jsonb_typeof(v_row -> 'missing_required') = 'array' and jsonb_array_length(v_row -> 'missing_required') > 0;
    -- trimmed, blanks dropped, repeats removed, first-seen order kept
    v_tags := case
      when jsonb_typeof(v_row -> 'tags') = 'array' then array(
        select btrim(x.t)
        from jsonb_array_elements_text(v_row -> 'tags') with ordinality as x (t, o)
        where btrim(x.t) <> ''
        group by btrim(x.t)
        order by min(x.o))
      else '{}'::text[]
    end;
    v_dropped := 0;

    v_id := null;
    if v_email is not null then
      select c.id into v_id
      from public.contacts c
      where c.client_id = p_client_id and lower(c.email) = lower(v_email)
      order by c.id
      limit 1;
    end if;
    if v_id is null and v_phone is not null then
      select c.id into v_id
      from public.contacts c
      where c.client_id = p_client_id and c.phone = v_phone
      order by c.id
      limit 1;
    end if;

    if v_id is not null then
      -- the stored tags (repeats removed, order kept), locked so that nothing changes them before the update below
      select c.tags into v_stored from public.contacts c where c.client_id = p_client_id and c.id = v_id for update;
      v_stored := array(
        select u.t from unnest(coalesce(v_stored, '{}'::text[])) with ordinality as u (t, o) group by u.t order by min(u.o));
      -- the row's tags the contact does not have, and how many of them still fit
      v_new := array(
        select n.t from unnest(v_tags) with ordinality as n (t, o)
        where not exists (select 1 from unnest(v_stored) s (t) where s.t = n.t)
        order by n.o);
      v_room := greatest(c_max_tags - cardinality(v_stored), 0);
      v_dropped := greatest(cardinality(v_new) - v_room, 0);

      -- imported_at is not touched: a matched contact keeps the value it has (null for one made by hand)
      update public.contacts c
      set first_name = coalesce(c.first_name, v_first),
          last_name = coalesce(c.last_name, v_last),
          email = coalesce(c.email, v_email),
          phone = coalesce(c.phone, v_phone),
          source = coalesce(c.source, v_source),
          tags = v_stored || v_new[1:v_room],
          custom = case
            when p_fill_only then v_custom || jsonb_strip_nulls(c.custom) -- stored keys win; a stored null counts as empty
            else c.custom || v_custom
          end
      where c.client_id = p_client_id and c.id = v_id;
      created := false;
    elsif v_blocked then
      created := false; -- v_id is null: the row comes back as (idx, null, false, 0)
    else
      v_dropped := greatest(cardinality(v_tags) - c_max_tags, 0);
      insert into public.contacts (client_id, first_name, last_name, email, phone, source, tags, custom, imported_at)
      values (p_client_id, v_first, v_last, v_email, v_phone, v_source, v_tags[1:c_max_tags], v_custom, now())
      returning id into v_id;
      created := true;
    end if;

    idx := v_idx;
    contact_id := v_id;
    tags_dropped := v_dropped;
    return next;
  end loop;
end;
$$;

-- Functions are executable by PUBLIC (hence anon) unless revoked here. Signed-in users (CSV import) and the sync worker (GHL import).
revoke execute on function public.import_contacts(bigint, jsonb, boolean) from public, anon;
grant execute on function public.import_contacts(bigint, jsonb, boolean) to authenticated, service_role;
