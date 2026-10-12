-- Delete a client (ruling EN100): owners only, 30 days in Deleted with Restore, then removed for good by a nightly purge.
--  * public.client_delete(p_client_id, p_name): an owner of the client's agency (CR007 for anyone else, then MFA, 42501) types the
--    client's name (CR036 when it does not match; spaces around it do not count, capitals do). The client gets deleted_at, its status
--    becomes 'archived' (the one it had is kept in deleted_from_status) and the delete is audited as client.delete, ids only.
--  * public.client_restore(p_client_id): owners again; deleted_at goes, the status it had comes back (an archived client stays archived),
--    audited as client.restore. A client the purge took while this waited for its lock is 42501, as in workflow_restore.
--  * public.deleted_clients(): the owners' Deleted list (id, name, pack, deleted_at, purge_on, kept_reason); nothing for anyone else.
--    purge_on is the day of the first client-purge run (03:41 UTC) after the 30 days.
--  * Hidden everywhere for members: private.client_ids_of (the root of accessible_client_ids and so of has_client_access,
--    require_client_access, module_client_ids and every policy that reads them) and private.admin_client_ids (which reads public.clients
--    itself, so is_client_admin, require_client_admin and the admin-only policies) leave out a client in Deleted. Both re-created from
--    their only bodies (20261009064258_client_assignments.sql) with that one condition; grants restated. Members write none of the three
--    new columns (private.clients_trash_guard, as tasks_engine_key_guard does for engine_key).
--  * private.replace_assignments (20261009070917_audit_log.sql) keeps a member's assignment to a client in Deleted (the Team page no longer
--    lists it, so saving a member's clients would drop it) and makes none to such a client: a restore brings the client back whole.
--  * Service-role paths: the engine's four claim functions (engine_match_events, engine_fire_schedules, engine_claim_polls, engine_claim),
--    the GHL sync's claim_sync_job, the webhook route's webhook_endpoint_resolve (a delivery to a client in Deleted is the same 404 as an
--    unknown address) and the proposal link's proposal_view each skip a client in Deleted; each is re-created from its newest body with
--    that one condition, grants restated. Nothing is lost: runs, events, schedules, polls and sync jobs wait and go on after a restore.
--    The stale-deal sweep, Agency HQ and Funding HQ's all-clients calls already skip an archived client. The document link's lookup
--    (src/lib/vault/link.ts) filters in the app. The full table is in the EN100 report.
--  * private.purge_deleted_clients(), nightly at 03:41 UTC as client-purge: each client in Deleted for more than 30 days is deleted in a
--    subtransaction of its own, so one refusal never fails the run; it returns a code per client (PURGED, or the refusal's SQLSTATE).
--    A refused client stays in Deleted with kept_reason in words (CR032: authorizations kept 5 years, FR26; 55000: a legal hold) and is
--    tried again each night; a transient failure leaves no reason. The Vault-delete triggers fire as for any client delete (go-live §4).
-- Lock order: delete and restore lock the client row; the purge takes the clients FOR UPDATE SKIP LOCKED, so a restore in progress keeps
-- its client and the purge takes it the next night if it is still in Deleted.

-- ---------------------------------------------------------------- the columns

alter table public.clients
  add column deleted_at timestamptz,
  add column deleted_from_status text,
  add column kept_reason text;
alter table public.clients add constraint clients_deleted_check check (
  (deleted_at is null and deleted_from_status is null and kept_reason is null)
  or (deleted_at is not null and deleted_from_status in ('active', 'archived') and (kept_reason is null or char_length(kept_reason) between 1 and 200)));
create index clients_deleted_at_idx on public.clients (deleted_at) where deleted_at is not null; -- the purge and the Deleted list

-- Security invoker on purpose (as private.tasks_engine_key_guard): current_user is then the role that wrote the row. A member writing
-- directly is 'authenticated'; inside the postgres-owned definers below it is 'postgres'; server code is 'service_role'.
create function private.clients_trash_guard() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.deleted_at, new.deleted_from_status, new.kept_reason) is distinct from (old.deleted_at, old.deleted_from_status, old.kept_reason) then
    raise exception 'Only Delete client and Restore change this' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.clients_trash_guard() from public, anon, authenticated, service_role;

create trigger clients_trash_guard before insert or update of deleted_at, deleted_from_status, kept_reason on public.clients
  for each row execute function private.clients_trash_guard();

-- ---------------------------------------------------------------- hidden for members

-- As in 20261009064258_client_assignments.sql, leaving out clients in Deleted.
create or replace function private.client_ids_of(p_user uuid) returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select c.id
  from public.clients c
  join public.agency_members m on m.agency_id = c.agency_id
  where m.user_id = p_user and m.role in ('owner', 'admin') and c.deleted_at is null
  union
  select a.client_id
  from public.client_assignments a
  join public.clients c on c.id = a.client_id
  where a.user_id = p_user and c.deleted_at is null;
$$;
revoke execute on function private.client_ids_of(uuid) from public, anon, authenticated;

-- As in 20261009064258_client_assignments.sql, leaving out clients in Deleted.
create or replace function private.admin_client_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select c.id
  from public.clients c
  where c.agency_id in (select private.admin_agency_ids()) and c.deleted_at is null;
$$;
revoke execute on function private.admin_client_ids() from public, anon, authenticated;
grant execute on function private.admin_client_ids() to authenticated; -- policies run as the caller

-- As in 20261009070917_audit_log.sql, except that an assignment to a client in Deleted stays and none is made to one.
create or replace function private.replace_assignments(p_agency_id bigint, p_user_id uuid, p_client_ids bigint[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[] := coalesce(p_client_ids, '{}');
begin
  if array_position(v_ids, null) is not null then
    raise exception 'client ids must not be null' using errcode = '22023';
  end if;

  delete from public.client_assignments a
  where a.agency_id = p_agency_id and a.user_id = p_user_id and a.client_id <> all (v_ids)
    and not exists (select 1 from public.clients c where c.id = a.client_id and c.deleted_at is not null);

  insert into public.client_assignments (agency_id, client_id, user_id)
  select distinct p_agency_id, c, p_user_id from unnest(v_ids) c
  where not exists (select 1 from public.clients x where x.id = c and x.deleted_at is not null)
  on conflict (client_id, user_id) do nothing;
end;
$$;
revoke execute on function private.replace_assignments(bigint, uuid, bigint[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- delete, restore and the Deleted list (owners)

-- CR007 unless the caller is an owner of the client's agency (a client of another agency, or one that does not exist, is refused alike),
-- then MFA. Reads the agency_members row itself: admin_client_ids no longer sees a client in Deleted, which restore must reach.
create function private.require_client_owner(p_client_id bigint) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.clients c join public.agency_members m on m.agency_id = c.agency_id
                 where c.id = p_client_id and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception 'Only an owner can delete or restore a client.' using errcode = 'CR007';
  end if;
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function private.require_client_owner(bigint) from public, anon, authenticated, service_role;

create function public.client_delete(p_client_id bigint, p_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.clients;
begin
  perform private.require_client_owner(p_client_id);
  select * into v_c from public.clients c where c.id = p_client_id for update;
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
end;
$$;
revoke execute on function public.client_delete(bigint, text) from public, anon;
grant execute on function public.client_delete(bigint, text) to authenticated;

create function public.client_restore(p_client_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.clients;
begin
  perform private.require_client_owner(p_client_id);
  select * into v_c from public.clients c where c.id = p_client_id for update;
  if not found then
    raise exception 'client not found' using errcode = '42501';  -- the purge took it while this waited for the lock
  end if;
  if v_c.deleted_at is null then
    return;  -- not in Deleted
  end if;
  update public.clients c
  set status = c.deleted_from_status, deleted_at = null, deleted_from_status = null, kept_reason = null
  where c.id = p_client_id;
  perform private.audit(v_c.agency_id, v_c.id, 'client.restore', 'client', v_c.id::text, null, null, (select auth.uid()));
end;
$$;
revoke execute on function public.client_restore(bigint) from public, anon;
grant execute on function public.client_restore(bigint) to authenticated;

-- The clients in Deleted of the agencies the caller owns (after MFA), newest first. purge_on: the first 03:41 UTC (client-purge) after
-- the 30 days; a kept client's has passed, and its kept_reason says why it is still here.
create function public.deleted_clients()
returns table (id bigint, name text, pack text, deleted_at timestamptz, purge_on date, kept_reason text)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.name, c.pack_key, c.deleted_at,
         case when ((c.deleted_at at time zone 'UTC') + interval '30 days')::time <= time '03:41'
              then ((c.deleted_at at time zone 'UTC') + interval '30 days')::date
              else ((c.deleted_at at time zone 'UTC') + interval '30 days')::date + 1 end,
         c.kept_reason
  from public.clients c
  where c.deleted_at is not null and c.agency_id in (select private.agency_ids_with_role(array['owner']))
  order by c.deleted_at desc, c.id desc;
$$;
revoke execute on function public.deleted_clients() from public, anon;
grant execute on function public.deleted_clients() to authenticated;

-- ---------------------------------------------------------------- service-role paths skip a client in Deleted

-- As in 20261011201030_stale_deals_catch_up.sql (the newest), skipping the events of a client in Deleted.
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
      -- EN100: a client in Deleted matches nothing; its events wait, unread, until it is restored (or go with it after 30 days)
      and not exists (select 1 from public.clients c where c.id = a.client_id and c.deleted_at is not null)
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

-- As in 20261011050741_engine_steps.sql (the newest), skipping the schedules of a client in Deleted.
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
  p_limit := least(p_limit, 50);

  for w in
    select wf.id, wf.client_id, v.id as version_id, v.definition
    from public.workflows wf
    join public.workflow_versions v on v.id = wf.current_version_id
    where wf.enabled and wf.deleted_at is null and wf.next_fire_at <= now() and wf.trigger_kinds @> array['schedule']
      -- EN100: a client in Deleted fires no schedule; one that came due meanwhile fires once it is restored
      and not exists (select 1 from public.clients c where c.id = wf.client_id and c.deleted_at is not null)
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
      if left(sqlstate, 2) in ('40', '53', '57', '58', '42', 'XX', '0A') or sqlstate = '55P03' then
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
revoke execute on function public.engine_fire_schedules(int) from public, anon, authenticated;
grant execute on function public.engine_fire_schedules(int) to service_role;

-- As in 20261012050308_oauth_and_polls.sql, skipping the connections of a client in Deleted.
create or replace function public.engine_claim_polls(p_limit int) returns setof public.connections
language plpgsql security definer set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  return query
  update public.connections c set poll_locked_until = now() + interval '120 seconds'
  where c.id in (select x.id
                 from public.connections x
                 join public.clients cl on cl.id = x.client_id
                 join public.agencies a on a.id = cl.agency_id
                 where x.status = 'connected' and x.next_poll_at <= now()
                   and (x.poll_locked_until is null or x.poll_locked_until <= now())
                   and not a.is_demo
                   and cl.deleted_at is null  -- EN100: a client in Deleted is not polled
                 order by x.next_poll_at, x.id
                 limit least(p_limit, 50)
                 for update of x skip locked)
  returning c.*;
end;
$$;
revoke execute on function public.engine_claim_polls(int) from public, anon, authenticated;
grant execute on function public.engine_claim_polls(int) to service_role;

-- As in 20261011050745_engine_cron.sql (the newest), skipping the runs of a client in Deleted.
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
      -- EN100: nothing of a client in Deleted runs; its due runs wait until it is restored (or go with it after 30 days)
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

-- As in 20261008050126_worker_batch_state.sql, skipping the jobs of a client in Deleted.
create or replace function public.claim_sync_job() returns setof public.sync_jobs
language plpgsql security definer set search_path = ''
as $$
declare
  v_job public.sync_jobs;
begin
  select j.* into v_job
  from public.sync_jobs j
  join public.ghl_connections c on c.client_id = j.client_id and c.status = 'connected'
  where j.status in ('queued', 'running')
    and (j.locked_until is null or j.locked_until < now())
    -- EN100: a client in Deleted does not sync; its job waits until it is restored (or goes with it after 30 days)
    and not exists (select 1 from public.clients cl where cl.id = j.client_id and cl.deleted_at is not null)
  order by j.last_batch_at nulls first, j.id
  limit 1
  for update of j skip locked;

  if not found then
    return;
  end if;

  update public.sync_jobs
  set status = 'running',
      started_at = coalesce(started_at, now()),
      locked_until = now() + interval '180 seconds'
  where id = v_job.id
  returning * into v_job;
  return next v_job;
end;
$$;
revoke execute on function public.claim_sync_job() from public, anon, authenticated;
grant execute on function public.claim_sync_job() to service_role;

-- As in 20261009031131_proposal_functions_hardening.sql, opening nothing for a client in Deleted.
create or replace function public.proposal_view(p_token text, p_record boolean) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_hash bytea;
  v_proposal_id bigint;
  v_client_id bigint;
  v_opportunity_id bigint;
  v_version int;
  v_content jsonb;
  v_valid_until date;
  v_sent_by uuid;
  v_contact_id bigint;
  v_owner_user_id uuid;
  v_tz text;
  v_last_viewed_at timestamptz;
  v_followup_task_id bigint;
  v_visit_count int;
  v_task_id bigint;
begin
  -- 43 base64url characters (32 random bytes); anything else, null included, is not a link.
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  v_hash := sha256(convert_to(p_token, 'UTF8'));

  select p.id, p.client_id, p.opportunity_id, v.version, v.content, v.valid_until, v.sent_by, o.contact_id, o.owner_user_id, c.timezone,
         p.last_viewed_at
    into v_proposal_id, v_client_id, v_opportunity_id, v_version, v_content, v_valid_until, v_sent_by, v_contact_id, v_owner_user_id, v_tz,
         v_last_viewed_at
  from public.proposals p
  join public.proposal_versions v on v.client_id = p.client_id and v.proposal_id = p.id
  join public.opportunities o on o.client_id = p.client_id and o.id = p.opportunity_id
  join public.clients c on c.id = p.client_id and c.deleted_at is null  -- EN100: a link of a client in Deleted opens nothing
  where p.link_token_hash = v_hash
    and p.link_revoked_at is null
    and p.link_expires_at > now()
  order by v.version desc
  limit 1;
  if not found then
    return null;
  end if;

  -- An open more than 30 minutes [assumption, spec §8] after the previous one is a visit. A repeat inside the window
  -- returns here, with no lock and no write.
  if p_record and (v_last_viewed_at is null or v_last_viewed_at <= now() - interval '30 minutes') then
    -- Lock, then check again: the link may have been turned off, replaced or expired, or another open counted, since the read.
    select p.last_viewed_at, p.followup_task_id into v_last_viewed_at, v_followup_task_id
    from public.proposals p
    where p.id = v_proposal_id
      and p.link_token_hash = v_hash
      and p.link_revoked_at is null
      and p.link_expires_at > now()
    for update;
    if not found then
      return null;
    end if;

    if v_last_viewed_at is null or v_last_viewed_at <= now() - interval '30 minutes' then
      update public.proposals
      set visit_count = visit_count + 1,
          first_viewed_at = coalesce(first_viewed_at, now()),
          last_viewed_at = now()
      where id = v_proposal_id
      returning visit_count into v_visit_count;

      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (v_client_id, v_contact_id, v_opportunity_id, 'system',
              jsonb_build_object('text', format('Proposal v%s opened (visit %s)', v_version, v_visit_count)), null);

      -- One open follow-up at a time: a new task only when the last one is done or gone.
      if not exists (select 1 from public.tasks t
                     where t.client_id = v_client_id and t.id = v_followup_task_id and t.done_at is null) then
        insert into public.tasks (client_id, contact_id, opportunity_id, title, due_at, assignee_user_id)
        values (v_client_id, v_contact_id, v_opportunity_id, 'Proposal opened: follow up',
                ((now() at time zone v_tz)::date + time '23:59') at time zone v_tz, -- today, 23:59 client-local
                coalesce(v_owner_user_id, v_sent_by))
        returning id into v_task_id;

        update public.proposals set followup_task_id = v_task_id where id = v_proposal_id;
      end if;
    end if;
  end if;

  return jsonb_build_object('content', v_content, 'valid_until', v_valid_until);
end;
$$;
revoke execute on function public.proposal_view(text, boolean) from public, authenticated;
grant execute on function public.proposal_view(text, boolean) to anon;

-- As in 20261011050747_webhook_endpoints.sql, skipping a client in Deleted.
create or replace function public.webhook_endpoint_resolve(p_public_id text)
returns table (id bigint, client_id bigint, enabled boolean, auth_mode text, header_name text, payload_key_path text, id_path text, mapping jsonb,
               preset text, name text, lead_source boolean)
language sql stable set search_path = ''
as $$
  select e.id, e.client_id, e.enabled, e.auth_mode, e.header_name, e.payload_key_path, e.id_path, e.mapping, e.preset, e.name, e.lead_source
  from public.webhook_endpoints e
  where e.public_id = p_public_id and e.direction = 'in'
    -- EN100: a delivery to a client in Deleted gets the same 404 as an unknown address
    and not exists (select 1 from public.clients c where c.id = e.client_id and c.deleted_at is not null);
$$;
revoke execute on function public.webhook_endpoint_resolve(text) from public, anon, authenticated;
grant execute on function public.webhook_endpoint_resolve(text) to service_role;

-- ---------------------------------------------------------------- the purge, 30 days after a delete

-- Run by the cron job as the database owner; no API role executes it. The clients are locked first, and one a person holds right now (a
-- restore in progress) is left for the next night. Each delete is a subtransaction of its own: a refusal rolls back that client only.
create function private.purge_deleted_clients() returns table (client_id bigint, code text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids bigint[];
  v_id bigint;
  v_reason text;
begin
  v_ids := array(select c.id from public.clients c where c.deleted_at < now() - interval '30 days' order by c.id for update skip locked);
  foreach v_id in array v_ids loop
    client_id := v_id;
    begin
      delete from public.clients c where c.id = v_id;
      code := 'PURGED';
    exception when others then
      code := sqlstate;
      -- a transient failure (serialization, resources, a lock) is tried again tomorrow and says nothing; a refusal says why, in words
      if not (left(sqlstate, 2) in ('40', '53', '57', '58') or sqlstate = '55P03') then
        v_reason := case sqlstate
                      when 'CR032' then 'Kept: it holds signed authorizations that are kept on purpose'
                      when '55000' then 'Kept: it holds vault items under a legal hold'
                      else 'Kept: it could not be removed yet, and is tried again each night' end;
        update public.clients c set kept_reason = v_reason where c.id = v_id and c.kept_reason is distinct from v_reason;
      end if;
      raise warning 'purge_deleted_clients: client % kept (%)', v_id, sqlstate;
    end;
    return next;
  end loop;
end;
$$;
revoke execute on function private.purge_deleted_clients() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('client-purge', '41 3 * * *', 'select private.purge_deleted_clients()');
