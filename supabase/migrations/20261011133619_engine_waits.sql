-- Automation engine Task 74: recurring waits ("every Tuesday at 9:00") and condition waits ("until the deal is won, give up after 30
-- days"). EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * private.local_instant(p_local timestamp, p_tz text): a wall-clock time in a zone as an instant. A time that happens twice (clocks go
--    back) is its first occurrence; a time the clocks skip (spring forward) is the moment they change (2:30 on a night clocks jump from
--    2:00 to 3:00 is 3:00; 2:15 on Lord Howe's half-hour change is 2:30). Postgres's own "at time zone" reads a repeated time as its
--    second occurrence and moves a skipped one ahead by the gap (3:30).
--  * private.next_fire re-created from its only body (20261010173449_workflow_functions.sql): each candidate is local_instant(local date +
--    time). So a recurring wait or a schedule at a skipped time fires at the change, and one at a repeated time fires once, at its first
--    occurrence (a 1:30 that has just fired is next due a week, or a day, later, never again an hour later). Nothing else changed.
--  * public.engine_next_fire(p_client_id, p_params, p_tz, p_after) replaces engine_next_fire(p_params, p_tz, p_after), which had no caller:
--    the executor reaches the database only through scopedDb, which passes the client. p_tz null is the client's own zone (a workflow on
--    the business's zone, or a contact with none). Service role only, as before.
--  * public.engine_match_events re-created from its newest body (20261011122555_engine_tags_on_create.sql). Only the resume changed: a
--    condition wait wakes on any event for its run (contact or subject; before, only by contact, so a deal's run with no contact never
--    woke), also a run claimed at a condition wait whose arrival has not set its wait yet (the definition says the node is one); and a
--    wake on a leased run is marked late, like a goal or a stop (carry 1). Grants restated.

create function private.local_instant(p_local timestamp, p_tz text) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  -- the wall reading as if it were UTC is within 14 hours of the real instant, so a day either side of it is before and after any change
  -- that could touch this time (src/lib/time.ts wallClockToIso reads the offsets the same way)
  v_wall timestamptz := p_local at time zone 'UTC';
  v_before interval := ((v_wall - interval '1 day') at time zone p_tz) - ((v_wall - interval '1 day') at time zone 'UTC');
  v_after interval := ((v_wall + interval '1 day') at time zone p_tz) - ((v_wall + interval '1 day') at time zone 'UTC');
  v_early timestamptz := (p_local - v_before) at time zone 'UTC';
  v_late timestamptz := (p_local - v_after) at time zone 'UTC';
begin
  if (v_early at time zone p_tz) = p_local then
    return v_early;  -- read with the offset from before any change: its first occurrence when it happens twice
  end if;
  if (v_late at time zone p_tz) = p_local then
    return v_late;
  end if;
  -- skipped: the first minute whose local reading is at or after it, which is the change itself (changes fall on whole minutes)
  return coalesce((select min(t) from generate_series(least(v_early, v_late), greatest(v_early, v_late), interval '1 minute') t
                   where (t at time zone p_tz) >= p_local), v_early);
end;
$$;
revoke execute on function private.local_instant(timestamp, text) from public, anon, authenticated, service_role;

create or replace function private.next_fire(p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz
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
  select min(c.at) into v_result
  from generate_series(0, 31) i
  cross join lateral (select private.local_instant(v_local + i + (v_at #>> '{}')::time, p_tz) as at) c
  where (cardinality(v_days) = 0
         or (case when v_weekdays then extract(dow from v_local + i) else extract(day from v_local + i) end)::int = any (v_days))
    and c.at > p_after;
  return v_result;
end;
$$;
revoke execute on function private.next_fire(jsonb, text, timestamptz) from public, anon, authenticated, service_role;

drop function public.engine_next_fire(jsonb, text, timestamptz);
-- For the engine (service role): it has no usage on schema private, so this wrapper is a definer. No zone given (p_tz null): the client's.
create function public.engine_next_fire(p_client_id bigint, p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select private.next_fire(p_params, coalesce(p_tz, c.timezone), p_after) from public.clients c where c.id = p_client_id;
$$;
revoke execute on function public.engine_next_fire(bigint, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.engine_next_fire(bigint, jsonb, text, timestamptz) to service_role;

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
  v_wakes boolean[];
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
      select array_agg(x.id order by x.id), array_agg(x.patch order by x.id), array_agg(x.urgent order by x.id), array_agg(x.wake order by x.id)
        into v_ids, v_patches, v_urgent, v_wakes
      from (
        select r.id,
               case when r.wait ->> 'event' = e.kind or m.goal or m.stop
                    then jsonb_build_object('fired', e.kind, 'event_id', e.id) || case when m.stop then '{"stop": "REPLIED"}'::jsonb else '{}'::jsonb end
               end as patch,
               m.goal or m.stop as urgent,
               -- a condition wait (Task 74) re-checks on any event for its run: one waiting (wait.conditions), or one claimed at a condition
               -- wait whose step has not set its wait yet (its arrival is reading the records right now)
               coalesce(r.wait ? 'conditions'
                        or (r.locked_until is not null
                            and jsonb_path_exists(v.definition, '$.** ? (@.id == $n && @.wait.kind == "conditions")', jsonb_build_object('n', r.node_id))),
                        false) as wake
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
        -- late: read from the row as updated (after waiting for a step that held it), so only a run still leased is marked. A goal, a
        -- stop or a condition wake (Task 74, carry 1) on a leased run is late: the step's own write (engine_advance, engine_hold) then
        -- leaves the run due now instead of at the time the step chose, so its next claim sees the event within a tick
        update public.enrollments r
        set wait = r.wait || coalesce(u.patch, '{}'::jsonb)
                   || case when ((u.patch is not null and u.urgent) or u.wake) and r.locked_until is not null then '{"late": true}'::jsonb
                           else '{}'::jsonb end,
            next_run_at = now()
        from unnest(v_ids, v_patches, v_urgent, v_wakes) as u (id, patch, urgent, wake)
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
