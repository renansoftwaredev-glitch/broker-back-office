-- Automation engine Task 6, fix round 1. 20261010194535_engine_events.sql stays as committed; engine_match_events,
-- engine_fire_schedules and engine_claim are re-created from their bodies there (the newest), with only the changes named below.
--  * EN35: the GHL import's own writes (deals, tasks, contact changes) go through sync_import_opportunity, sync_import_task and
--    sync_update_contact, which turn engine.bulk on first, as import_contacts does: an import or a re-import starts no automations.
--  * EN36: a schedule fire (next_fire_at) no longer moves workflows.updated_at, which the builder compares before it saves (Task 13).
--  * One matcher and one claimer at a time (transaction advisory locks; a second tick at the same moment does nothing and the next
--    one goes on). Two matchers could deadlock on two contacts' runs taken in opposite orders, and two claimers could each lease a
--    different run of one contact, since neither sees the other's uncommitted lease. The claim is short (the executor works after it),
--    so one at a time costs nothing that matters.
--  * One bad event or schedule never stops the batch: it is set aside with its code (events: error_code; schedules: next_fire_at
--    null, which a publish or a switch-on sets again) and a warning line with ids and the code only. A transient failure (a deadlock, a
--    serialization or lock timeout, no resources) still stops the batch, which the next tick retries.
--  * The start loop locks the matching workflows first, then reads their current version: a publish the match waited for is seen.
--  * An event's deal, invoice or appointment must be of the event's client before it is a run's subject.
--  * A refused re-entry writes its history line once per run (a contact who keeps getting the trigger tag adds no line each time).

-- ---------------------------------------------------------------- the GHL import's writes (EN35)

-- A deal the import makes. p_row holds pipeline_id, stage_id, contact_id, name, value_cents, status and closed_at; other keys are
-- ignored. Service role only (the sync worker, through scopedDb, which sets p_client_id); security invoker: the service role writes
-- deals itself, so this adds only engine.bulk, for the rest of the request.
create function public.sync_import_opportunity(p_client_id bigint, p_row jsonb) returns bigint
language plpgsql set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform set_config('engine.bulk', 'on', true);
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name, value_cents, status, closed_at)
  select p_client_id, r.pipeline_id, r.stage_id, r.contact_id, r.name, coalesce(r.value_cents, 0), coalesce(r.status, 'open'), r.closed_at
  from jsonb_populate_record(null::public.opportunities, p_row) as r
  returning id into v_id;
  return v_id;
end;
$$;

-- A task the import makes: contact_id, title, due_at, done_at.
create function public.sync_import_task(p_client_id bigint, p_row jsonb) returns bigint
language plpgsql set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform set_config('engine.bulk', 'on', true);
  insert into public.tasks (client_id, contact_id, title, due_at, done_at)
  select p_client_id, r.contact_id, r.title, r.due_at, r.done_at
  from jsonb_populate_record(null::public.tasks, p_row) as r
  returning id into v_id;
  return v_id;
end;
$$;

-- What a re-import fills in on a contact of the client: first_name, last_name, email, phone, source, tags and custom, each only when
-- p_changes has the key (the others keep their values); other keys are ignored.
create function public.sync_update_contact(p_client_id bigint, p_contact_id bigint, p_changes jsonb) returns void
language plpgsql set search_path = ''
as $$
begin
  perform set_config('engine.bulk', 'on', true);
  update public.contacts c
  set (first_name, last_name, email, phone, source, tags, custom) =
      (select r.first_name, r.last_name, r.email, r.phone, r.source, r.tags, r.custom from jsonb_populate_record(c, p_changes) as r)
  where c.client_id = p_client_id and c.id = p_contact_id;
end;
$$;

revoke execute on function public.sync_import_opportunity(bigint, jsonb), public.sync_import_task(bigint, jsonb),
  public.sync_update_contact(bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.sync_import_opportunity(bigint, jsonb), public.sync_import_task(bigint, jsonb),
  public.sync_update_contact(bigint, bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- updated_at is the draft's, not the schedule's (EN36)

-- As in 20261010165720_engine_tables.sql, firing only when something other than next_fire_at (and updated_at itself) changes.
drop trigger set_updated_at on public.workflows;
create trigger set_updated_at before update on public.workflows for each row
  when ((to_jsonb(old) - '{next_fire_at,updated_at}'::text[]) is distinct from (to_jsonb(new) - '{next_fire_at,updated_at}'::text[]))
  execute function private.set_updated_at();

-- ---------------------------------------------------------------- an event set aside

-- The code of the error that set an unmatched event aside (processed_at is set too). Null for every event matched normally.
alter table private.automation_events add column error_code text;

-- ---------------------------------------------------------------- matching

-- As in 20261010194535_engine_events.sql, plus: the matcher lock; each event in its own block (set aside on error); the event's subject
-- checked against its client; the workflows locked before their versions are read; a re-entry refusal written once per run.
-- ponytail: one subtransaction per event; keep p_limit at 50 or less (past 64 in one transaction PostgreSQL's per-session subtransaction
-- cache overflows and other sessions' snapshots slow down while it runs).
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
      -- a transient failure stops the batch (the next tick retries); anything else sets this event aside with its code
      if left(sqlstate, 2) in ('40', '53', '57', '58') or sqlstate = '55P03' then
        raise;
      end if;
      v_started := '{}';
      update private.automation_events a
      set processed_at = now(), error_code = sqlstate, payload = jsonb_build_object('match', coalesce(a.payload -> 'match', '{}'::jsonb))
      where a.id = e.id;
      raise warning 'engine_match_events: event % of client % set aside (%)', e.id, e.client_id, sqlstate;
    end;
    return query select unnest(v_started);
  end loop;
end;
$$;

-- ---------------------------------------------------------------- schedules

-- As in 20261010194535_engine_events.sql, plus: each workflow in its own block (one that cannot fire stops firing: next_fire_at null,
-- with a warning), and the next fire time through private.workflow_next_fire (the client's zone).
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
      if left(sqlstate, 2) in ('40', '53', '57', '58') or sqlstate = '55P03' then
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

-- As in 20261010194535_engine_events.sql, plus the claimer lock: another tick claiming right now returns nothing.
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
