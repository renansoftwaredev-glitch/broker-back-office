-- Engine Task 79, fix round 1. EN13: re-stamped before the engine merges; nothing depends on the stamp.
--  * EN83 (review I1): a workflow switched on after a deal's shared stale event was made still starts for that deal. The shared event
--    (stale:<deal>:<epoch of the clock>:<days>) serves every workflow with those days, but the matcher starts a workflow only on events
--    made after its switch-on (EN39), and maintenance keeps the event for the whole stage visit. So each sweep also adds a catch-up event
--    for such a workflow: stale:<deal>:<epoch of the clock>:<days>:w<workflow>:<epoch of its enabled_at>, once per switch-on, with
--    payload.match.workflow_id. Maintenance keeps it for the stage visit too (its external id starts with the deal's stale:<deal>:<epoch>:).
--  * private.stale_deal_sweep() re-created from its newest body (20261011191726_stale_deals.sql): the same triggers and deals, now kept per
--    workflow, then the shared insert as before and the catch-up insert, in one statement. It returns every event it added. An event
--    that already exists is now skipped before the insert, so the queue's before-insert trigger no longer runs for every stale deal every
--    hour (EXPLAIN in task-79-report.md, fix round 1). Grants restated. Its comment is corrected
--    (review M1): no index on trigger_kinds exists since EN62, and the deals come through opportunities_stage_idx (see by the function).
--  * public.engine_match_events re-created from its newest body (20261011133619_engine_waits.sql). One change, in the two places that pick
--    the workflows an event can start: an opportunity.stale event with match.workflow_id starts only that workflow, the way a manual
--    event always has. Every other event, manual ones included, is picked exactly as before. Grants restated.
--  * private.backfill_stage_entered_at() is dropped (review M5). It ran once, in 20261011191726_stale_deals.sql; run again it would
--    disable two triggers and rewrite every deal's clock from activities.

drop function private.backfill_stage_entered_at();

-- ---------------------------------------------------------------- the sweep

-- For each opportunity.stale trigger of the current version of an enabled, not deleted workflow (clients archived or paused skipped, as
-- before), every open deal of that client (in that pipeline and stage when named) whose clock is at least that many days old:
--  * gets the shared event stale:<deal>:<epoch of the clock>:<days>, once per stage visit and number of days. payload.match always carries
--    the deal's own keys, its stage kind and the days, so containment (params <@ match) starts every workflow with those days that was on
--    when it was made;
--  * and, when that shared event was made before this workflow was switched on (enabled_at), a catch-up event for this workflow only
--    (match.workflow_id; EN83), once per switch-on. Its created_at is never before the switch-on it is for, so the matcher's EN39 check
--    (created_at >= enabled_at) lets it through even for a workflow switched on while this statement ran.
-- One statement, no row locks: deal edits never wait for it. Since EN62 there is no index on workflows.trigger_kinds: the enabled
-- workflows are read and filtered. The deals come through opportunities_stage_idx, each client's stages in turn, with the clock as a
-- filter: the clients and days come from the versions' JSON at run time, so the planner cannot bound stage_entered_at and does not choose
-- opportunities_stale_idx (EXPLAIN in task-79-report.md, first round and fix round 1). That index serves a per-tuple form (execute ...
-- using, one client and days known when planned) if a sweep ever gets slow. The catch-up check is one probe of the events' unique key per
-- workflow and stale deal, and each event already made is skipped by one probe of the same key. ponytail: one sweep an hour across all
-- clients; split it by client if one run gets slow.
create or replace function private.stale_deal_sweep() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_added int;
begin
  with triggers as (
    select distinct wf.id as workflow_id, wf.enabled_at, wf.client_id,
           -- a version holds days as published (a whole number from 1 to 365); anything else is skipped, never cast into an error
           case when tr.value #>> '{params,days}' ~ '^[0-9]{1,3}$' then (tr.value #>> '{params,days}')::int end as days,
           tr.value #>> '{params,pipeline_key}' as pipeline_key,
           tr.value #>> '{params,stage_key}' as stage_key
    from public.workflows wf
    join public.workflow_versions v on v.id = wf.current_version_id
    join public.clients c on c.id = wf.client_id
    cross join lateral jsonb_array_elements(v.definition -> 'triggers') tr (value)
    where wf.enabled and wf.deleted_at is null and wf.trigger_kinds @> array['opportunity.stale']
      and tr.value ->> 'kind' = 'opportunity.stale'
      and c.status = 'active'
      and not exists (select 1 from public.messaging_settings m where m.client_id = wf.client_id and m.paused_reason is not null)
  ),
  stale as (
    -- each workflow's stale deals, with the external ids of the deal's shared event for this stage visit and number of days, and of this
    -- workflow's catch-up event for its current switch-on
    select distinct t.workflow_id, t.enabled_at, o.client_id, o.id, o.contact_id, t.days, p.key as pipeline_key, s.key as stage_key,
           s.kind as stage_kind, format('stale:%s:%s:%s', o.id, extract(epoch from o.stage_entered_at), t.days) as shared_id,
           format('stale:%s:%s:%s:w%s:%s', o.id, extract(epoch from o.stage_entered_at), t.days, t.workflow_id, extract(epoch from t.enabled_at)) as catch_up_id
    from triggers t
    join public.opportunities o
      on o.client_id = t.client_id and o.status = 'open' and o.stage_entered_at <= now() - make_interval(days => t.days)
    join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id
    join public.pipeline_stages s on s.pipeline_id = o.pipeline_id and s.id = o.stage_id
    where t.days between 1 and 365
      and (t.pipeline_key is null or p.key = t.pipeline_key)
      and (t.stage_key is null or s.key = t.stage_key)
  ),
  -- An event that already exists is skipped before the insert, not by the conflict alone: a conflicting row still runs the queue's
  -- before-insert trigger (redact_payload), and the deals of a stage visit are offered again every hour while they sit. The conflict
  -- clause stays for a sweep running at the same time.
  shared as (
    insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
    select d.client_id, 'opportunity.stale', 'db', d.shared_id, 'opportunity', d.id, d.contact_id,
           jsonb_build_object('match', jsonb_build_object('pipeline_key', d.pipeline_key, 'stage_key', d.stage_key, 'stage_kind', d.stage_kind, 'days', d.days))
    from (select distinct client_id, id, contact_id, days, pipeline_key, stage_key, stage_kind, shared_id from stale) d
    where not exists (select 1 from private.automation_events a where a.client_id = d.client_id and a.source = 'db' and a.external_id = d.shared_id)
    on conflict (client_id, source, external_id) do nothing
    returning 1
  ),
  catch_up as (
    insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, created_at)
    select d.client_id, 'opportunity.stale', 'db', d.catch_up_id, 'opportunity', d.id, d.contact_id,
           jsonb_build_object('match', jsonb_build_object('pipeline_key', d.pipeline_key, 'stage_key', d.stage_key, 'stage_kind', d.stage_kind, 'days', d.days,
                                                          'workflow_id', d.workflow_id)),
           greatest(now(), d.enabled_at)
    from stale d
    where exists (select 1 from private.automation_events a
                  where a.client_id = d.client_id and a.source = 'db' and a.external_id = d.shared_id and a.created_at < d.enabled_at)
      and not exists (select 1 from private.automation_events a where a.client_id = d.client_id and a.source = 'db' and a.external_id = d.catch_up_id)
    on conflict (client_id, source, external_id) do nothing
    returning 1
  )
  select (select count(*) from shared) + (select count(*) from catch_up) into v_added;
  return v_added;
end;
$$;
revoke execute on function private.stale_deal_sweep() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the matcher

-- As in 20261011133619_engine_waits.sql, with one change in the two places that pick the workflows an event can start (see the header).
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
        -- a manual start, and a stale deal's catch-up for a workflow switched on later (match.workflow_id, Task 79 EN83), name their workflow
        and ((e.kind <> 'manual' and not (e.kind = 'opportunity.stale' and e.payload #> '{match,workflow_id}' is not null))
             or wf.id::text = e.payload #>> '{match,workflow_id}')
      order by wf.id
      for key share;
      for w in
        select wf.id, v.id as version_id, v.version, v.definition
        from public.workflows wf
        join public.workflow_versions v on v.id = wf.current_version_id
        where wf.client_id = e.client_id and wf.enabled and wf.deleted_at is null and wf.trigger_kinds && v_kinds
          and e.created_at >= wf.enabled_at
          and ((e.kind <> 'manual' and not (e.kind = 'opportunity.stale' and e.payload #> '{match,workflow_id}' is not null))
               or wf.id::text = e.payload #>> '{match,workflow_id}')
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
