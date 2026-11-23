-- Task AIO-1 Part A fix round 2 (EN1012, correctness F1): the receptionist's start_workflow tool obeys the AI switches as its other tools
-- do. public.receptionist_workflow_start (the model chooses it, and a workflow can send messages) asked only private.receptionist_writer about
-- the session, so it still started a workflow after AI, or the call's job, was turned off mid-call. private.receptionist_live's switch check
-- (20261123092447) moves into private.receptionist_switches_on, which receptionist_live and receptionist_workflow_start now both call.
-- public.receptionist_field_set stays on (its comment says why). Re-created from their newest bodies with only that change (grants as they
-- are now): receptionist_live (20261123092447_aio_1a_fix_1b.sql), receptionist_workflow_start (20261103003543_receptionist_fields.sql).

-- AI turned off for the client (AI001), or this call's job (AI002: the Demo line's for a typed demo, calls.provider 'demo', else the
-- receptionist's): no tool the model asked for runs.
create function private.receptionist_switches_on(p_client_id bigint, p_call_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if private.ai_switched_off(p_client_id) then
    raise exception 'AI is off for this client.' using errcode = 'AI001';
  end if;
  if private.ai_job_off(p_client_id, case when exists (select 1 from public.calls c where c.id = p_call_id and c.client_id = p_client_id and c.provider = 'demo')
                                          then 'demo_line' else 'receptionist' end) then
    raise exception 'This AI job is off for this client.' using errcode = 'AI002';
  end if;
end;
$$;
revoke execute on function private.receptionist_switches_on(bigint, bigint) from public, anon, authenticated, service_role;

-- private.receptionist_live: as in 20261123092447_aio_1a_fix_1b.sql (its newest body), its switch check now the shared one.
create or replace function private.receptionist_live(p_client_id bigint, p_session uuid, p_gen int) returns public.receptionist_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
begin
  s := private.receptionist_session_live(p_client_id, p_session, p_gen);
  -- AIO-1 fix round 1 (review L7): AI turned off, or this call's job (a typed demo's is the Demo line), while the call runs: no tool runs
  perform private.receptionist_switches_on(p_client_id, s.call_id);
  return s;
end;
$$;
revoke execute on function private.receptionist_live(bigint, uuid, int) from public, anon, authenticated, service_role;

-- public.receptionist_workflow_start: as in 20261103003543_receptionist_fields.sql (its newest body), the switches asked after the session.
create or replace function public.receptionist_workflow_start(p_client_id bigint, p_session uuid, p_gen int, p_workflow_id bigint) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  w record;
  f record;
  v_id bigint;
begin
  if p_client_id is null or p_session is null or p_gen is null or p_workflow_id is null then
    raise exception 'a client, a session and its generation, and a workflow' using errcode = '22023';
  end if;
  select * into w from private.receptionist_writer(p_client_id, p_session, p_gen);
  perform private.receptionist_switches_on(p_client_id, w.o_call_id); -- AIO-1 fix round 2 (F1): AI or the call's job off: nothing is started
  if not exists (select 1 from public.receptionist_settings s where s.client_id = p_client_id and p_workflow_id = any (s.allowed_workflows)) then
    raise exception 'That workflow isn''t on the receptionist''s list.' using errcode = 'RC013';
  end if;
  select x.name, x.enabled, x.deleted_at, x.trigger_kinds, v.definition into f
  from public.workflows x left join public.workflow_versions v on v.id = x.current_version_id and v.client_id = x.client_id
  where x.id = p_workflow_id and x.client_id = p_client_id;
  -- this client's, on, started by hand, and on the contact (engine_match_events' subject), so its runs only ever reach the caller's contact
  if not found or not f.enabled or f.deleted_at is not null or not ('manual' = any (f.trigger_kinds))
     or coalesce(f.definition #>> '{settings,subject}', 'contact') <> 'contact' then
    raise exception 'This workflow cannot be started by hand.' using errcode = 'WF004';
  end if;
  -- I3: an unverified caller on a contact that existed before the call: a note for staff instead
  if w.o_existed and not coalesce(w.o_verified, false) then
    perform private.receptionist_note(p_client_id, w.o_contact_id, w.o_call_id,
      format('On a call, the caller asked for "%s". It was not started, because their number could not be confirmed.', f.name));
    return 'note';
  end if;
  -- as enrollment_start_manual queues a member's start (newest body: 20261011050733_workflow_functions.sql), once per workflow and call
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values (p_client_id, 'manual', 'receptionist', 'session:' || p_session || ':' || p_workflow_id, 'contact', w.o_contact_id, w.o_contact_id,
          jsonb_build_object('match', jsonb_build_object('workflow_id', p_workflow_id)))
  on conflict (client_id, source, external_id) do nothing
  returning id into v_id;
  if v_id is not null then
    perform private.audit(c.agency_id, c.id, 'runs.started', 'workflow', p_workflow_id::text, null,
                          jsonb_build_object('contact_id', w.o_contact_id, 'call_id', w.o_call_id, 'by', 'receptionist'), null)
    from public.clients c where c.id = p_client_id;
  end if;
  return 'started';
end;
$$;
revoke execute on function public.receptionist_workflow_start(bigint, uuid, int, bigint) from public, anon, authenticated;
grant execute on function public.receptionist_workflow_start(bigint, uuid, int, bigint) to service_role;

-- receptionist_field_set is left as it is, and says why
comment on function public.receptionist_field_set(bigint, uuid, int, text, jsonb) is
  'AIO-1 fix round 2 (F1): not stopped by the AI switches, as a call''s lines are not: code saves the caller''s confirmed address with it (brain.ts), it writes only what the caller said to their own record, and it sends nothing. start_workflow, which can send messages, stops (private.receptionist_switches_on).';
