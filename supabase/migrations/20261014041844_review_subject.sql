-- Automation engine Task 31b (ruling EN183; Task 31 review I1 and M1, re-review 1's carries): each review gets its own run.
--  * The engine's subject types gain `review` (SUBJECT_TYPES, src/lib/automation/registry.ts): the enrollments check, and workflow_publish
--    (re-created from its newest body, 20261011185029_workflow_trash_guards.sql) lets a draft run for reviews.
--  * engine_match_events (re-created from its newest body, 20261012191004_client_trash_runs.sql) checks that a review subject is a review of the
--    event's client, as it does for a deal, an invoice or an appointment. Nothing else changes: the review goal (Task 23) still matches its
--    runs by contact, as Task 31 built it.
--  * reviews_record (re-created from its newest body, 20261014031601_reviews_fixes.sql) emits review.received with the review as its subject
--    (subject_id = reviews.id), so a workflow keeps one live run per review and a second review in the same poll starts its own run.
--  * M1: a Google disconnect deletes the client's review_locations (their reviews cascade), by a delete trigger on connections as Twilio's
--    disconnect does (connection_disconnect is not re-created); the daily purge (re-created from 20261014031600_reviews.sql) also clears
--    Google's rating snapshot where the location was not polled for 30 days.
-- A run whose review was purged is left as it was: its reply step ends "skipped" (REVIEW_GONE) and the run log names the review as no longer
-- kept, never by the reviewer's name. Grants restated; no overloads.

-- ---------------------------------------------------------------- the subject type

alter table public.enrollments drop constraint enrollments_subject_type_check;
alter table public.enrollments add constraint enrollments_subject_type_check
  check (subject_type in ('contact', 'opportunity', 'invoice', 'appointment', 'client', 'review'));

-- ---------------------------------------------------------------- workflow_publish: a workflow may run for reviews

create or replace function public.workflow_publish(p_workflow_id bigint, p_expected_updated_at timestamptz, p_needs text[]) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_w public.workflows;
  v_ok boolean;
  v_next timestamptz;
  v_version int;
  v_version_id bigint;
begin
  select w.client_id into v_client_id from public.workflows w where w.id = p_workflow_id;
  perform private.require_client_admin(v_client_id); -- null (no such workflow) is refused like a client out of reach
  select * into v_w from public.workflows w where w.id = p_workflow_id for update;
  if v_w.deleted_at is not null then
    raise exception 'restore this workflow first' using errcode = 'WF007';  -- Task 78: a workflow in the trash is not published
  end if;
  if v_w.updated_at is distinct from p_expected_updated_at then
    raise exception 'the draft changed after it was checked' using errcode = 'WF001';
  end if;

  v_ok := jsonb_typeof(v_w.draft -> 'triggers') = 'array' and jsonb_typeof(v_w.draft -> 'nodes') = 'array'
          and v_w.draft -> 'schema' = '1'::jsonb
          and coalesce(v_w.draft #>> '{settings,subject}', 'contact') in ('contact', 'opportunity', 'invoice', 'appointment', 'client', 'review');
  if v_ok then
    select count(*) between 1 and 10
           and count(distinct t ->> 'id') = count(*)
           and count(*) filter (where t ->> 'kind' = 'schedule') <= 1
           and bool_and(coalesce(jsonb_typeof(t) = 'object' and jsonb_typeof(t -> 'kind') = 'string' and t ->> 'id' ~ '^t_[a-z0-9]{6,16}$', false))
    into v_ok
    from jsonb_array_elements(v_w.draft -> 'triggers') t;
  end if;
  if v_ok then
    begin
      v_next := private.workflow_next_fire(v_w.draft, v_w.client_id, now());
    exception when invalid_parameter_value then
      v_ok := false;
    end;
  end if;
  if not coalesce(v_ok, false) then
    raise exception 'this draft cannot be published' using errcode = 'WF002';
  end if;

  select coalesce(max(v.version), 0) + 1 into v_version from public.workflow_versions v where v.workflow_id = p_workflow_id;
  insert into public.workflow_versions (client_id, workflow_id, version, definition, needs, published_by)
  values (v_w.client_id, p_workflow_id, v_version, v_w.draft, coalesce(p_needs, '{}'), (select auth.uid()))
  returning id into v_version_id;
  update public.workflows w
  set current_version_id = v_version_id,
      trigger_kinds = array(select t ->> 'kind' from jsonb_array_elements(v_w.draft -> 'triggers') t),
      next_fire_at = v_next
  where w.id = p_workflow_id;

  perform private.audit(c.agency_id, c.id, 'workflow.published', 'workflow', p_workflow_id::text, null,
                        jsonb_build_object('version', v_version), (select auth.uid()))
  from public.clients c where c.id = v_w.client_id;
  return v_version;
end;
$$;
revoke execute on function public.workflow_publish(bigint, timestamptz, text[]) from public, anon;
grant execute on function public.workflow_publish(bigint, timestamptz, text[]) to authenticated;

-- ---------------------------------------------------------------- engine_match_events: a review subject is a review of the client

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


-- ---------------------------------------------------------------- reviews_record: the review is the subject

create or replace function public.reviews_record(p_client_id bigint, p_location_ref text, p_reviews jsonb, p_after timestamptz) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  x jsonb;
  v_id bigint;
  v_new boolean;
  v_at timestamptz;
  v_name text;
  v_anonymous boolean;
  v_contacts bigint[];
  v_owner uuid;
  v_title text;
  v_user uuid;
  v_emitted integer := 0;
  v_added integer;
begin
  if jsonb_typeof(p_reviews) is distinct from 'array' or jsonb_array_length(p_reviews) > 50 then
    raise exception 'a page of at most 50 reviews' using errcode = '22023';
  end if;
  if not exists (select 1 from public.review_locations l where l.client_id = p_client_id and l.location_ref = p_location_ref) then
    raise exception 'location not found' using errcode = 'P0002';
  end if;
  for x in select value from jsonb_array_elements(p_reviews) loop
    v_name := nullif(btrim(x ->> 'reviewer_name'), '');
    v_anonymous := coalesce((x ->> 'anonymous')::boolean, false);
    v_at := (x ->> 'reviewed_at')::timestamptz;
    insert into public.reviews as r (client_id, location_ref, review_ref, rating, reviewer_name, anonymous, comment, reviewed_at, review_updated_at,
                                     reply_text, replied_at, reply_state, fetched_at)
    values (p_client_id, p_location_ref, x ->> 'ref', (x ->> 'rating')::int, v_name, v_anonymous, x ->> 'comment', v_at,
            (x ->> 'updated_at')::timestamptz, x ->> 'reply_text', (x ->> 'replied_at')::timestamptz, x ->> 'reply_state', now())
    on conflict (client_id, review_ref) do update set
      rating = excluded.rating, reviewer_name = excluded.reviewer_name, anonymous = excluded.anonymous, comment = excluded.comment,
      reviewed_at = excluded.reviewed_at, review_updated_at = excluded.review_updated_at, reply_text = excluded.reply_text,
      replied_at = excluded.replied_at, reply_state = excluded.reply_state, fetched_at = now()
    returning r.id, (r.xmax = 0) into v_id, v_new;
    continue when not v_new or p_after is null or v_at is null or v_at <= p_after;

    -- the contacts of the live runs waiting for a review whose full name is the reviewer's (never an anonymous one)
    v_contacts := '{}';
    if v_name is not null and not v_anonymous then
      select coalesce(array_agg(distinct k.id), '{}') into v_contacts
      from public.enrollments e
      join public.workflow_versions w on w.id = e.version_id
      join public.contacts k on k.client_id = e.client_id and k.id = e.contact_id
      where e.client_id = p_client_id and e.status = 'active' and not e.test
        and (jsonb_path_exists(w.definition, '$.goals[*] ? (@.on == "review.received")') or e.wait ->> 'event' = 'review.received')
        and lower(regexp_replace(btrim(concat_ws(' ', btrim(k.first_name), btrim(k.last_name))), '\s+', ' ', 'g'))
            = lower(regexp_replace(v_name, '\s+', ' ', 'g'));
    end if;

    insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
    values (p_client_id, 'review.received', 'google', 'review:' || (x ->> 'ref'), 'review', v_id,
            case when cardinality(v_contacts) = 1 then v_contacts[1] end,
            jsonb_build_object('match', '{}'::jsonb, 'vars', jsonb_build_object('review_id', v_id)))
    on conflict (client_id, source, external_id) do nothing;
    get diagnostics v_added = row_count;
    v_emitted := v_emitted + v_added;

    -- two or more fit: no run ends; the owner gets one task and each owner and admin an alert
    if cardinality(v_contacts) > 1 then
      v_title := 'Who left this review? The reviewer''s name matches ' || cardinality(v_contacts) || ' customers';
      select m.user_id into v_owner
      from public.agency_members m join public.clients c on c.agency_id = m.agency_id
      where c.id = p_client_id and m.role = 'owner'
      order by m.user_id limit 1;
      insert into public.tasks (client_id, title, due_at, assignee_user_id, engine_key)
      values (p_client_id, v_title, now(), v_owner, 'review_match:' || v_id)
      on conflict (client_id, engine_key) do nothing;
      for v_user in select u from public.engine_owners_and_admins(p_client_id) u loop
        perform public.notification_add(p_client_id, v_user, v_title, '/clients/' || p_client_id || '/reviews', 'review_match:' || v_id || ':' || v_user);
      end loop;
    end if;
  end loop;
  return v_emitted;
end;
$$;
revoke execute on function public.reviews_record(bigint, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.reviews_record(bigint, text, jsonb, timestamptz) to service_role;

-- ---------------------------------------------------------------- the daily purge (EN172; M1)

-- As in 20261014031600_reviews.sql, plus: Google's average rating and review count are cleared where the location was not polled for 30
-- days (a disconnect, or a location Google keeps refusing), so no stale Google numbers show past 30 days.
create or replace function private.reviews_purge() returns void
language sql set search_path = ''
as $$
  delete from public.reviews r where r.fetched_at < now() - interval '30 days';
  update public.review_locations l set average_rating = null, total_reviews = null
  where l.polled_at < now() - interval '30 days' and (l.average_rating is not null or l.total_reviews is not null);
$$;
revoke execute on function private.reviews_purge() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a Google disconnect (M1)

-- The client's Business Profile locations go with its Google connection, and their reviews with them (on delete cascade). The switch
-- "Let workflows post review replies" stays: it is the owner's choice, not Google's content.
create function private.google_disconnected() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.review_locations l where l.client_id = old.client_id;
  return old;
end;
$$;
revoke execute on function private.google_disconnected() from public, anon, authenticated, service_role;

create trigger google_disconnected after delete on public.connections
  for each row when (old.provider = 'google') execute function private.google_disconnected();
