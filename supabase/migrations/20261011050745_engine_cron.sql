-- Automation engine Task 10: the engine tick on pg_cron, the nightly maintenance and retention, and three fixes from earlier reviews.
--  * private.call_engine_tick(), job engine-tick: as private.call_sync_worker (20261008053927_worker_cron_trim.sql), with the address from
--    the Vault secret engine_url and the existing worker_secret, both trimmed the same way; nothing is called while either is missing.
--    Locally engine_url stays unset (EN6); a manual check uses http://host.docker.internal:<this checkout's PORT>/api/engine. The job runs
--    every 30 seconds where pg_cron has second schedules ('[1-59] seconds', README; "Adds the possibility of scheduling a job with a 1-59
--    second interval", CHANGELOG v1.5.0), else every minute; the version installed when this migration runs decides (EN44). POST
--    /api/engine runs one tick; the kick (src/lib/automation/kick.ts) runs a short one after an intake. The claim lock makes the two, or
--    two ticks, harmless together (spec §4.2).
--  * private.engine_maintenance(), job engine-maintenance at 03:17 UTC: run-history partitions ahead; run history and messages kept 13
--    months (Decision 5), a status-only client's messages 5 years (F's retention table: "call and text records, 5 years", TSR 310.5);
--    events cut to their match keys after 7 days and removed 7 days after they were matched or set aside (spec §4.7); pg_cron's own run
--    history kept 7 days (pg_cron does not clean it). Consents and SMS suppressions are never touched.
--  * EN39: a workflow starts only for events made after it was switched on, as in GoHighLevel. workflows.enabled_at is set by a trigger
--    whenever enabled turns true (the switch, a direct write, a template installed on), back-filled for workflows that are on now, and
--    engine_match_events skips an older event for that workflow. The demo seed's queued events never start a workflow switched on later.
--  * EN46: (a) the matcher never pauses a run whose lease is live (it may be mid-send): it marks it (enrollments.pause_pending), and
--    engine_claim pauses it once its step has ended; (b) a person's Retry or Skip never runs again a step that ran or may have: a send
--    begun and never recorded is first recorded as unknown (INTERRUPTED), and Retry moves past a step that is done or unknown, as Skip does.
--  * EN43: engine_claim counts the leases in a row that ran out before their step ended (enrollments.expired_leases);
--    private.engine_stalled_runs lists the runs past 5 (a step that keeps re-throwing stalls on purpose; this makes it visible).
--  Re-created from their newest bodies, with only the lines these fixes need: engine_match_events (20261010224111_engine_reentry_vars.sql),
--  engine_claim (20261010205103_engine_steps.sql), private.enrollments_act (20261010175504_workflow_functions_locks.sql). Their signatures
--  are unchanged, so create or replace keeps their grants. EN13: this migration is re-stamped before the engine merges.

-- ---------------------------------------------------------------- EN39: when a workflow was switched on

alter table public.workflows add column enabled_at timestamptz;
comment on column public.workflows.enabled_at is
  'When the workflow was last switched on (trigger enabled_at). It starts only for events made since then (EN39).';
update public.workflows set enabled_at = now() where enabled;
alter table public.workflows add constraint workflows_enabled_at_check check (not enabled or enabled_at is not null);

-- Invoker: it only sets the new row's value. Members cannot write enabled (column grants); the switch, the engine and seeds can.
create function private.workflows_enabled_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.enabled and (tg_op = 'INSERT' or not old.enabled) then
    new.enabled_at := now();
  end if;
  return new;
end;
$$;
revoke execute on function private.workflows_enabled_at() from public, anon, authenticated, service_role;

create trigger enabled_at before insert or update of enabled on public.workflows
  for each row execute function private.workflows_enabled_at();

-- ---------------------------------------------------------------- EN46 and EN43: two run columns

alter table public.enrollments
  add column pause_pending text check (pause_pending is null or pause_pending ~ '^[A-Z0-9_]{1,64}$'),
  add column expired_leases int not null default 0;
comment on column public.enrollments.pause_pending is
  'A pause the matcher could not make while the run was leased (SELF_TRIGGER); engine_claim makes it once the step has ended (EN46).';
comment on column public.enrollments.expired_leases is
  'Leases in a row that ran out before their step ended (a step that re-throws, or an executor that died); counted by engine_claim (EN43).';
create index enrollments_pause_pending on public.enrollments (id) where pause_pending is not null;

-- Runs whose last 6 or more leases ran out: a step that keeps failing loudly (EN43) or keeps being cut off. Read by HQ (Task 16) through
-- its definer; no API role reads it. ponytail: a scan of enrollments; add a partial index (where expired_leases > 5) if it gets slow.
create view private.engine_stalled_runs with (security_invoker = true) as
  select e.client_id, e.id as enrollment_id, e.workflow_id, e.node_id, e.expired_leases, e.locked_until
  from public.enrollments e
  where e.status = 'active' and e.expired_leases > 5 and e.locked_until is not null;
revoke all on private.engine_stalled_runs from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the matcher (EN39, EN46 a)

-- As in 20261010224111_engine_reentry_vars.sql, with the switch-on time in both reads of the workflows and the self-trigger mark.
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
end;
$$;

-- ---------------------------------------------------------------- the claim (EN46 a, EN43)

-- As in 20261010205103_engine_steps.sql, pausing the marked runs first (and never handing one out), and counting leases that ran out.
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

  for r in
    select e.*
    from public.enrollments e
    join public.workflows w on w.id = e.workflow_id
    where e.status = 'active' and e.next_run_at <= now() and (e.locked_until is null or e.locked_until < now()) and e.pause_pending is null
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

-- ---------------------------------------------------------------- Retry and Skip (EN46 b)

-- As in 20261010175504_workflow_functions_locks.sql, with the runs locked first, an interrupted send recorded as unknown, and Retry moving
-- past a step that is done or unknown.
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

revoke execute on function private.enrollments_act(bigint[], text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the tick

-- Returns the pg_net request id, or null when nothing was called. pg_net sends the request after the transaction commits. The timeout
-- covers a tick (ENGINE_BUDGET_MS = 35 s, then the steps in flight; the route's maxDuration is 60 s).
create function private.call_engine_tick() returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select btrim(d.decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets d where d.name = 'engine_url';
  select btrim(d.decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
end;
$$;
revoke execute on function private.call_engine_tick() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule(
  'engine-tick',
  case when (select string_to_array(extversion, '.')::int[] from pg_extension where extname = 'pg_cron') >= '{1,5}' then '30 seconds' else '* * * * *' end,
  'select private.call_engine_tick()');

-- ---------------------------------------------------------------- nightly maintenance

-- Run by the cron job as the database owner; no API role executes it. ponytail: one statement per table, each a scan of rows older than
-- its limit; batch the deletes if a night's share ever takes long.
create function private.engine_maintenance() returns void
language plpgsql set search_path = ''
as $$
declare
  v_name text;
begin
  perform private.ensure_event_partitions(2);

  -- run history, 13 months (Decision 5): a monthly partition goes once its whole month is older; rows that landed in the default
  -- partition (a month that had none yet) go by their own date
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
end;
$$;
revoke execute on function private.engine_maintenance() from public, anon, authenticated, service_role;

select cron.schedule('engine-maintenance', '17 3 * * *', 'select private.engine_maintenance()');
