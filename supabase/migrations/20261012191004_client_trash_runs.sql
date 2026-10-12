-- Delete a client, pre-review fix (rulings EN101, EN102). 20261012170749_client_trash.sql stays as committed.
--  * EN101: no member deletes a client row through the API any more (the clients_delete policy let an owner or an admin do it, skipping
--    the 30 days and the owners-only rule). The policy goes and authenticated loses DELETE on public.clients; a client leaves only through
--    client_delete (into Deleted) and the client-purge job (as the database owner). The service role keeps its grant (server scripts and
--    the test helpers clean up with it; no app code deletes a client).
--  * EN102: no late customer messages after a Restore, as deleting a workflow ends its runs (EN78):
--    - client_delete (re-created from 20261012170749) sets aside the client's unprocessed automation events (CLIENT_DELETED) and pauses its
--      active runs as switching a workflow off pauses them (status paused, CLIENT_DELETED, a "paused" history line by the owner).
--    - client_restore (re-created from 20261012170749) leaves them so: an owner resumes a run from the run log (Retry or Skip), and a
--      schedule that came due while the client was in Deleted moves to its next occurrence instead of firing at once.
--    - engine_match_events sets aside an event of a client in Deleted (one that reached it as the delete committed) instead of keeping it
--      for later, and engine_claim pauses such a run the same way; both re-created from 20261012170749 with that one change.
--    - GHL sync jobs still wait and run after a restore (data only, no customer message).
--    Both delete and restore now lock the client row FOR NO KEY UPDATE: a write that only references the client (a run, an event, a contact)
--    takes FOR KEY SHARE and is not held up; the purge's FOR UPDATE still waits for them, and they for it.
-- Lock order in client_delete: the client row, its queued events, its workflows (FOR KEY SHARE, id order, as enrollments_act takes them),
-- then its runs: the matcher takes events, then workflows, then runs, so the two never wait on each other in a cycle.

-- ---------------------------------------------------------------- EN101: members never delete a client row

drop policy clients_delete on public.clients;
revoke delete on public.clients from authenticated, anon;

-- ---------------------------------------------------------------- EN102: delete and restore

-- As in 20261012170749_client_trash.sql, plus: the row lock is FOR NO KEY UPDATE; the client's queued events are set aside and its active
-- runs paused (CLIENT_DELETED), each with its history line.
create or replace function public.client_delete(p_client_id bigint, p_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.clients;
  v_ids bigint[];
begin
  perform private.require_client_owner(p_client_id);
  select * into v_c from public.clients c where c.id = p_client_id for no key update;
  if not found then
    raise exception 'client not found' using errcode = '42501';  -- the purge took it while this waited for the lock
  end if;
  if v_c.deleted_at is not null then
    return;  -- already in Deleted
  end if;
  if p_name is null or btrim(p_name) <> btrim(v_c.name) then
    raise exception 'type the client''s name to confirm' using errcode = 'CR036';
  end if;
  update public.clients c
  set deleted_at = now(), deleted_from_status = c.status, status = 'archived'
  where c.id = p_client_id;
  perform private.audit(v_c.agency_id, v_c.id, 'client.delete', 'client', v_c.id::text, null, null, (select auth.uid()));

  -- EN102: what was queued for the client starts nothing, now or after a restore (an event the matcher holds right now is waited for,
  -- and the runs it starts are paused below, in a later statement that sees them)
  update private.automation_events a set processed_at = now(), error_code = 'CLIENT_DELETED'
  where a.client_id = p_client_id and a.processed_at is null;
  -- its live runs pause as switching their workflow off would pause them; a switch in progress is waited for (its workflow lock)
  perform 1 from public.workflows w where w.client_id = p_client_id order by w.id for key share;
  with paused as (
    update public.enrollments e
    set status = 'paused', error_code = 'CLIENT_DELETED'
    where e.client_id = p_client_id and e.status = 'active' and not e.test
    returning e.id)
  select array_agg(id) into v_ids from paused;
  perform private.enrollment_events_add(v_ids, 'paused');
end;
$$;
revoke execute on function public.client_delete(bigint, text) from public, anon;
grant execute on function public.client_delete(bigint, text) to authenticated;

-- As in 20261012170749_client_trash.sql, plus: the row lock is FOR NO KEY UPDATE, and a schedule that came due while the client was in
-- Deleted moves to its next occurrence (as engine_fire_schedules would after firing it), so the restore fires nothing at once. A schedule
-- that no longer reads stops, as engine_fire_schedules stops it. Paused runs and set-aside events stay as they are (EN102).
create or replace function public.client_restore(p_client_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.clients;
  w record;
begin
  perform private.require_client_owner(p_client_id);
  select * into v_c from public.clients c where c.id = p_client_id for no key update;
  if not found then
    raise exception 'client not found' using errcode = '42501';  -- the purge took it while this waited for the lock
  end if;
  if v_c.deleted_at is null then
    return;  -- not in Deleted
  end if;
  update public.clients c
  set status = c.deleted_from_status, deleted_at = null, deleted_from_status = null, kept_reason = null
  where c.id = p_client_id;

  for w in
    select wf.id, v.definition
    from public.workflows wf
    join public.workflow_versions v on v.id = wf.current_version_id
    where wf.client_id = p_client_id and wf.enabled and wf.deleted_at is null and wf.next_fire_at <= now()
      and wf.trigger_kinds @> array['schedule']
    order by wf.id
    for no key update of wf
  loop
    begin
      update public.workflows wf set next_fire_at = private.workflow_next_fire(w.definition, p_client_id, now()) where wf.id = w.id;
    exception when invalid_parameter_value then
      update public.workflows wf set next_fire_at = null where wf.id = w.id;
    end;
  end loop;

  perform private.audit(v_c.agency_id, v_c.id, 'client.restore', 'client', v_c.id::text, null, null, (select auth.uid()));
end;
$$;
revoke execute on function public.client_restore(bigint) from public, anon;
grant execute on function public.client_restore(bigint) to authenticated;

-- ---------------------------------------------------------------- EN102: the engine sets aside and pauses what slips in

-- As in 20261012170749_client_trash.sql (the newest), except that an event of a client in Deleted is set aside (CLIENT_DELETED) instead of
-- waiting unread.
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
    -- EN102: an event of a client in Deleted is set aside, never matched later (client_delete sets aside the ones already queued)
    if exists (select 1 from public.clients c where c.id = e.client_id and c.deleted_at is not null) then
      update private.automation_events a set processed_at = now(), error_code = 'CLIENT_DELETED' where a.id = e.id;
      continue;
    end if;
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

-- As in 20261012170749_client_trash.sql (the newest), plus the loop that pauses an active run of a client in Deleted (CLIENT_DELETED).
create or replace function public.engine_claim(p_limit int) returns setof public.enrollments
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  v_seen bigint[] := '{}';
  v_run bigint;
  v_reason text;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  if not pg_try_advisory_xact_lock(hashtext('engine_claim')) then
    return;
  end if;

  -- EN46: a run the matcher marked while its lease was live pauses now that its step has ended (or its lease ran out). A run another
  -- transaction holds is skipped here and by the claim below (it is never handed out while marked), and paused by a later tick.
  for v_run, v_reason in
    select e.id, e.pause_pending from public.enrollments e
    where e.pause_pending is not null and e.status = 'active' and (e.locked_until is null or e.locked_until < now())
    order by e.id
    for update skip locked
  loop
    update public.enrollments e set status = 'paused', error_code = v_reason, pause_pending = null, locked_until = null where e.id = v_run;
    perform private.engine_history(v_run, 'paused', v_reason, null, '{}');
  end loop;

  -- EN102: a run of a client in Deleted that is still active (one that started as the delete committed) pauses as client_delete paused
  -- the others, once no executor holds it, so it never runs late after a restore
  for v_run in
    select e.id from public.enrollments e
    join public.clients c on c.id = e.client_id
    where c.deleted_at is not null and e.status = 'active' and not e.test and (e.locked_until is null or e.locked_until < now())
    order by e.id
    for update of e skip locked
  loop
    update public.enrollments e set status = 'paused', error_code = 'CLIENT_DELETED', pause_pending = null, locked_until = null where e.id = v_run;
    perform private.engine_history(v_run, 'paused', 'CLIENT_DELETED', null, '{}');
  end loop;

  for r in
    select e.*
    from public.enrollments e
    join public.workflows w on w.id = e.workflow_id
    where e.status = 'active' and e.next_run_at <= now() and (e.locked_until is null or e.locked_until < now()) and e.pause_pending is null
      and (w.enabled or e.test)
      -- EN100: nothing of a client in Deleted runs (EN102: the delete pauses its runs, and the loop above pauses any that slip in)
      and not exists (select 1 from public.clients c where c.id = e.client_id and c.deleted_at is not null)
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
    -- EN43: a lease still set here ran out before its step ended (a step that keeps re-throwing, or an executor that died); a step that
    -- ended cleared it, which starts the count again
    update public.enrollments e
    set locked_until = now() + interval '120 seconds', wait = e.wait - 'late',
        expired_leases = case when e.locked_until is null then 0 else e.expired_leases + 1 end
    where e.id = r.id returning e.* into r;
    return next r;
    exit when cardinality(v_seen) >= p_limit;
  end loop;
end;
$$;
revoke execute on function public.engine_claim(int) from public, anon, authenticated;
grant execute on function public.engine_claim(int) to service_role;
