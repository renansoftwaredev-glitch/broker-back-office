-- Task 101 item 1 (C101, Ruling EN248): a client who switches on the invoice reminders gets them for the invoices already sent and still
-- open, not only for invoices sent from then on.
--  * The "Invoice sent" trigger takes include_open (true): "Also start for invoices already sent and still open". The matcher compares a
--    trigger's params with the event's match keys (params <@ match), so include_open is left out of that comparison: a trigger with it
--    still starts on every invoice.sent as before.
--  * private.invoice_catch_up_sweep() (hourly at :23): for each switched-on workflow for invoices whose current version has an
--    "Invoice sent" trigger with include_open, switched on in the last 2 days [A: a missed hour or day loses nothing], one
--    invoice.catch_up event per invoice (kind invoice: a payment link has no due date, so no reminder to wait for) sent before the
--    switch-on and still open, due today or later in the client's zone, that has no run of that workflow yet (once per invoice and
--    workflow, however often it is switched off and on). The event names its workflow (match.workflow_id), so only that workflow starts on
--    it. Fix round 1: an invoice whose event exists already never holds one of the 500 places (I-1), and a contact takes no more events
--    than its runs of the workflow left under the matcher's 10 a day (EN332), so a later hour takes the rest.
--  * engine_match_events (re-created from its newest body, 20261014041844_review_subject.sql): an invoice.catch_up event starts
--    "Invoice sent" triggers (as lead.received also starts contact.created) and only in the workflow it names; its own kind is no goal and no
--    event wait, so no other run of the invoice or the contact is resumed, ended or stopped by it (a condition wait is re-checked, as on
--    any event, never resumed), and no other invoice.sent workflow starts
--    again (EN248: never a fake invoice.sent). Its sends meet the send gate and quiet hours as any run's.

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
    -- the trigger kinds this event can start (EN51): a delivery that made its contact also starts "Contact created"; Task 101 (C101): an
    -- open invoice's catch-up starts "Invoice sent" (in the one workflow it names, below)
    v_kinds := array[e.kind] || case when e.kind in ('lead.received', 'webhook.received') and e.payload #> '{match,created}' = 'true'::jsonb
                                     then array['contact.created'] else '{}'::text[] end
                             || case when e.kind = 'invoice.catch_up' then array['invoice.sent'] else '{}'::text[] end;
    begin
      -- the event's contact, if it still exists, locked against a delete until this event is done; a deleted contact counts as none
      v_contact := null;
      if e.contact_id is not null then
        select k.id into v_contact from public.contacts k where k.client_id = e.client_id and k.id = e.contact_id for key share;
      end if;
      -- the event's own deal, invoice, appointment or review must be of its client to be a run's subject (a table not made yet: no)
      v_table := case e.subject_type when 'opportunity' then 'opportunities' when 'invoice' then 'invoices' when 'appointment' then 'appointments' when 'review' then 'reviews' end;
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
        -- a manual start, a stale deal's catch-up for a workflow switched on later (match.workflow_id, Task 79 EN83) and an open invoice's
      -- catch-up (Task 101, C101) name their workflow
        and ((e.kind not in ('manual', 'invoice.catch_up') and not (e.kind = 'opportunity.stale' and e.payload #> '{match,workflow_id}' is not null))
             or wf.id::text = e.payload #>> '{match,workflow_id}')
      order by wf.id
      for key share;
      for w in
        select wf.id, v.id as version_id, v.version, v.definition
        from public.workflows wf
        join public.workflow_versions v on v.id = wf.current_version_id
        where wf.client_id = e.client_id and wf.enabled and wf.deleted_at is null and wf.trigger_kinds && v_kinds
          and e.created_at >= wf.enabled_at
          and ((e.kind not in ('manual', 'invoice.catch_up') and not (e.kind = 'opportunity.stale' and e.payload #> '{match,workflow_id}' is not null))
               or wf.id::text = e.payload #>> '{match,workflow_id}')
        order by wf.id
        for key share of wf
      loop
        v_trigger := null;
        for v_candidate in
          select t.value
          from jsonb_array_elements(w.definition -> 'triggers') with ordinality as t (value, o)
          -- Task 101 (C101): include_open says when the trigger also starts (the catch-up), never which invoice.sent events it takes
          where t.value ->> 'kind' = any (v_kinds)
            and (coalesce(t.value -> 'params', '{}'::jsonb) - 'include_open') <@ coalesce(e.payload -> 'match', '{}'::jsonb)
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

-- ---------------------------------------------------------------- the catch-up for invoices already open

create function private.invoice_catch_up_sweep() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_added int;
begin
  with flows as (
    select distinct wf.id as workflow_id, wf.client_id, wf.enabled_at, c.timezone
    from public.workflows wf
    join public.workflow_versions v on v.id = wf.current_version_id
    join public.clients c on c.id = wf.client_id
    cross join lateral jsonb_array_elements(v.definition -> 'triggers') tr (value)
    where wf.enabled and wf.deleted_at is null and wf.trigger_kinds @> array['invoice.sent']
      and wf.enabled_at > now() - interval '2 days'
      and tr.value ->> 'kind' = 'invoice.sent' and tr.value #> '{params,include_open}' = 'true'::jsonb
      and v.definition #>> '{settings,subject}' = 'invoice'
      and c.status = 'active' and c.deleted_at is null
      and not exists (select 1 from public.messaging_settings m where m.client_id = wf.client_id and m.paused_reason is not null)
  ),
  candidates as (
    select f.workflow_id, i.client_id, i.id, i.contact_id, i.provider, i.kind,
           format('invoice_open:%s:w%s:%s', i.id, f.workflow_id, extract(epoch from f.enabled_at)) as catch_up_id
    from flows f
    join public.invoices i
      on i.client_id = f.client_id and i.kind = 'invoice' and i.status in ('open', 'partially_paid')
     and i.sent_at is not null and i.sent_at < f.enabled_at
     and i.due_on >= (now() at time zone f.timezone)::date
    where not exists (select 1 from public.enrollments r
                      where r.workflow_id = f.workflow_id and r.subject_type = 'invoice' and r.subject_id = i.id and not r.test)
  ),
  -- fix round 1 (I-1): an invoice whose event exists already (it started no run: a contact filter, a set-aside event) is out before the
  -- limit, so it never holds a place another invoice needs; (EN332, M-2) a contact takes no more events than its runs of this workflow left
  -- under the matcher's 10 a day (RUNS_PER_DAY), so a later hour inside the window takes the rest instead of losing them
  open_invoices as (
    select c.*,
           row_number() over (partition by c.workflow_id, c.contact_id order by c.id) as n,
           (select count(*) from public.enrollments r
            where r.workflow_id = c.workflow_id and r.contact_id = c.contact_id and not r.test and r.started_at > now() - interval '24 hours') as used
    from candidates c
    where not exists (select 1 from private.automation_events a where a.client_id = c.client_id and a.source = 'db' and a.external_id = c.catch_up_id)
  ),
  picked as (
    select o.workflow_id, o.client_id, o.id, o.contact_id, o.provider, o.kind, o.catch_up_id
    from open_invoices o
    where o.contact_id is null or o.n + o.used <= 10
    order by o.id
    limit 500 -- ponytail: a client with more open invoices gets the rest at the next hours' sweeps (2 days of them)
  ),
  added as (
    insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
    select o.client_id, 'invoice.catch_up', 'db', o.catch_up_id, 'invoice', o.id, o.contact_id,
           jsonb_build_object('match', jsonb_build_object('provider', o.provider, 'kind', o.kind, 'workflow_id', o.workflow_id))
    from picked o
    on conflict (client_id, source, external_id) do nothing
    returning 1
  )
  select count(*) into v_added from added;
  return v_added;
end;
$$;
revoke execute on function private.invoice_catch_up_sweep() from public, anon, authenticated, service_role;

select cron.schedule('invoice-catch-up', '23 * * * *', 'select private.invoice_catch_up_sweep()');
