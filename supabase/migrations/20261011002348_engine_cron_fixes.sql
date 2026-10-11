-- Automation engine Task 10, fix round 1. 20261010235721_engine_cron.sql stays as committed; the three functions below are re-created from
-- their bodies there (the newest), with only the changes named here. Signatures are unchanged, so create or replace keeps their grants.
--  1. Retry and Skip also clear the run's old lease (private.enrollments_act), so an executor that outlived its lease cannot hold a run a
--     person moved on (its lease check no longer matches).
--  2. Maintenance drops old run-history partitions last, under a 5-second lock timeout: dropping one locks enrollment_events against every
--     write, so a busy night skips the drops (lock_not_available) and keeps the rest of the night's work.
--  3. Speed to lead (CW-2.2): engine_match_events counts the events it read, and engine_match_round(p_limit) returns {started, read} so
--     the tick keeps matching while a call read a full batch. Events that start nothing (common since EN39) no longer end the tick before
--     a real lead behind them is matched.
--  4. A run that completes or exits loses its pause mark (enrollments.pause_pending), however it ended (trigger end_clears_pause).
--  EN13: this migration is re-stamped before the engine merges.

-- ---------------------------------------------------------------- 1. Retry and Skip

-- As in 20261010235721_engine_cron.sql, with locked_until = null in the Retry/Skip update.
create or replace function private.enrollments_act(p_ids bigint[], p_act text) returns int
language plpgsql set search_path = ''
as $$
declare
  v_ids bigint[];
  s public.step_runs;
  v_kind text := case p_act when 'retry' then 'retried' when 'skip' then 'skipped' when 'remove' then 'removed' end;
begin
  -- Retry and skip choose active or paused by workflows.enabled. Without a lock, under READ COMMITTED, a retry racing a switch-off
  -- reads "on" and leaves an active run in a workflow that is off (the engine would then send), and a retry racing a switch-on
  -- leaves a run paused with WORKFLOW_OFF in a workflow that is on. FOR KEY SHARE on the runs' workflows conflicts with the FOR UPDATE
  -- that workflow_set_enabled, workflow_move_runs and workflow_publish take first (not with a draft save, FOR NO KEY UPDATE): a
  -- switch in progress makes this wait, and the update below (a new statement, so a new snapshot) reads the committed value; a
  -- switch that comes later waits for this transaction, then (again a new statement) sees and pauses or resumes these runs.
  -- ORDER BY runs before the locking clause, so the workflows are locked in id order. Every other function here locks its one
  -- workflow before any of its runs, so no lock cycle forms between them (nor with a concurrent move: this takes no run lock until
  -- it holds every workflow lock it needs).
  perform 1
  from public.workflows w
  where w.id in (select e.workflow_id from public.enrollments e
                 where e.id = any (p_ids) and e.client_id = any (array(select private.admin_client_ids())))
  order by w.id
  for key share;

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
    -- EN46: a step that ran or may have is never run again by a person. The runs are locked (after their workflows, as every engine
    -- function takes them); a send begun and never recorded is recorded as unknown first (it may have gone out), as engine_finish would;
    -- then Retry moves past a step that is done or unknown, as Skip does. A step that failed (or never began) runs again.
    v_ids := array(select e.id from public.enrollments e
                   where e.id = any (p_ids)
                     and e.client_id = any (array(select private.admin_client_ids()))
                     and (e.status = 'failed' or (e.status = 'paused' and e.error_code is distinct from 'WORKFLOW_OFF'))
                   order by e.id
                   for update);
    for s in
      update public.step_runs x set status = 'unknown', error_code = 'INTERRUPTED'
      from public.enrollments e
      where e.id = any (v_ids) and x.client_id = e.client_id and x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no
        and x.status = 'started'
      returning x.*
    loop
      update public.messages m set status = 'unknown', error_code = 'INTERRUPTED' where m.client_id = s.client_id and m.id = s.message_id;
      perform private.engine_history(s.enrollment_id, 'step_unknown', 'INTERRUPTED', (select auth.uid()),
                                     jsonb_strip_nulls(jsonb_build_object('step_run_id', s.id, 'message_id', s.message_id)));
    end loop;

    with changed as (
      update public.enrollments e
      set status = case when w.enabled or e.test then 'active' else 'paused' end,
          error_code = case when w.enabled or e.test then null else 'WORKFLOW_OFF' end,
          attempt = 0,
          first_failed_at = null,
          visit_no = e.visit_no + 1,
          next_run_at = now(),
          locked_until = null,  -- an executor that outlived its lease cannot hold the run a person moved on
          wait = case when p_act = 'skip'
                        or exists (select 1 from public.step_runs x
                                   where x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no and x.status in ('done', 'unknown'))
                      then '{"skip": true}'::jsonb else e.wait end,
          pause_pending = null
      from public.workflows w
      where w.client_id = e.client_id and w.id = e.workflow_id
        and e.id = any (v_ids)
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

-- ---------------------------------------------------------------- 2. maintenance

-- As in 20261010235721_engine_cron.sql, with the partition drop moved last, under a lock timeout.
create or replace function private.engine_maintenance() returns void
language plpgsql set search_path = ''
as $$
declare
  v_name text;
  v_timeout text := current_setting('lock_timeout');
begin
  perform private.ensure_event_partitions(2);

  -- run history, 13 months (Decision 5): rows that landed in the default partition (a month that had none yet) go by their own date;
  -- whole monthly partitions go last (below)
  delete from private.enrollment_events_default d where d.created_at < now() - interval '13 months';

  -- messages, 13 months; a status-only (funding, credit-repair) client's, 5 years
  delete from public.messages m
  where m.created_at < now() - interval '13 months'
    and (m.created_at < now() - interval '5 years' or not private.status_only_sms(m.client_id));

  -- the event queue (spec §4.7): matched or set-aside events go 7 days after; one still waiting keeps only its match keys after 7 days
  delete from private.automation_events a where a.processed_at < now() - interval '7 days';
  update private.automation_events a set payload = jsonb_build_object('match', coalesce(a.payload -> 'match', '{}'::jsonb))
  where a.processed_at is null and a.created_at < now() - interval '7 days' and a.payload - 'match' <> '{}'::jsonb;

  -- pg_cron's own run history, which it never cleans (a 30-second tick adds 2,880 rows a day)
  delete from cron.job_run_details d where d.end_time < now() - interval '7 days';

  -- Last, so its lock is held for the shortest time: a monthly partition goes once its whole month is older than 13 months. Dropping one
  -- takes an ACCESS EXCLUSIVE lock on enrollment_events, which every step's history line needs; when the table is busy for 5 seconds the
  -- drops wait for the next night and the work above is kept.
  perform set_config('lock_timeout', '5s', true);
  begin
    for v_name in
      select c.relname
      from pg_catalog.pg_inherits i
      join pg_catalog.pg_class c on c.oid = i.inhrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where i.inhparent = 'public.enrollment_events'::regclass and n.nspname = 'private' and c.relname ~ '^enrollment_events_[0-9]{4}_[0-9]{2}$'
        and ((to_date(right(c.relname, 7), 'YYYY_MM') + interval '1 month') at time zone 'UTC') <= now() - interval '13 months'
    loop
      execute format('drop table private.%I', v_name);
    end loop;
  exception when lock_not_available then
    raise warning 'engine_maintenance: run history was busy; old partitions are dropped another night';
  end;
  perform set_config('lock_timeout', v_timeout, true);
end;
$$;

-- ---------------------------------------------------------------- 3. the matcher reports what it read

-- As in 20261010235721_engine_cron.sql, with a count of the events read, left in the transaction-local setting engine.match_read.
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
      where wf.client_id = e.client_id and wf.enabled and wf.deleted_at is null and wf.trigger_kinds @> array[e.kind]
        and e.created_at >= wf.enabled_at
        and (e.kind <> 'manual' or wf.id::text = e.payload #>> '{match,workflow_id}')
      order by wf.id
      for key share;
      for w in
        select wf.id, v.id as version_id, v.version, v.definition
        from public.workflows wf
        join public.workflow_versions v on v.id = wf.current_version_id
        where wf.client_id = e.client_id and wf.enabled and wf.deleted_at is null and wf.trigger_kinds @> array[e.kind]
          and e.created_at >= wf.enabled_at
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
                reentry_vars = private.redact_json(case when jsonb_typeof(e.payload -> 'vars') = 'object' then e.payload -> 'vars' else '{}'::jsonb end)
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

-- One matching call for the tick: the runs it started and how many events it read (at most 50; a full batch means more may wait). The
-- count is reset first, so a call that did not get the matcher's lock reads 0.
create function public.engine_match_round(p_limit int) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_started jsonb;
begin
  perform set_config('engine.match_read', '0', true);
  select coalesce(jsonb_agg(s.id order by s.id), '[]'::jsonb) into v_started from public.engine_match_events(p_limit) as s (id);
  return jsonb_build_object('started', v_started, 'read', current_setting('engine.match_read')::int);
end;
$$;
revoke execute on function public.engine_match_round(int) from public, anon, authenticated;
grant execute on function public.engine_match_round(int) to service_role;

-- ---------------------------------------------------------------- 4. an ended run keeps no pause mark

-- Invoker: it only clears the new row's mark. Every way a run ends (engine_advance, engine_stop, a person's Remove, another workflow's
-- runs_exit) sets its status, so one trigger covers them.
create function private.enrollments_end_clears_pause() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.pause_pending := null;
  return new;
end;
$$;
revoke execute on function private.enrollments_end_clears_pause() from public, anon, authenticated, service_role;

create trigger end_clears_pause before update of status on public.enrollments
  for each row when (new.status in ('completed', 'exited') and new.pause_pending is not null)
  execute function private.enrollments_end_clears_pause();
