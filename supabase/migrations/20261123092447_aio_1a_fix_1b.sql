-- Task AIO-1 Part A fix round 1 (EN1009, correctness L7), second migration: the AI switches stop a running call's tools only. 20261123080644
-- put them in private.receptionist_live, which every session step asks, so a call's turns could not be saved, its end not written and a
-- message not taken once AI (or the call's job) was off: the typed demo's code-first lines stopped and a call in progress could not be closed.
-- Now private.receptionist_session_live is the session check (its 20261122104608 body), and private.receptionist_live is that check plus the
-- switches (AI001, AI002), for the tools only: receptionist_find_times, receptionist_book, receptionist_text_begin and receptionist_text_held.
-- Saving a line (receptionist_text_save), ending the call (receptionist_session_end) and taking a message (receptionist_message_take) ask the
-- session check alone. Re-created from their newest bodies with only that change (grants as they are now): receptionist_live
-- (20261123080644_aio_1a_fix_1.sql), receptionist_text_save and receptionist_message_take (20261113064139_demo_line.sql),
-- receptionist_session_end (20261113082642_demo_chat_end_length.sql).

-- The session is this client's live one at this generation, its client not in Deleted, its pack one the receptionist serves.
create function private.receptionist_session_live(p_client_id bigint, p_session uuid, p_gen int) returns public.receptionist_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
begin
  select * into s from public.receptionist_sessions x where x.id = p_session and x.client_id = p_client_id for update;
  if not found or s.kind <> 'live' or s.ended_at is not null or s.key_used_at is null or s.socket_gen is distinct from p_gen
     or exists (select 1 from public.clients x where x.id = p_client_id and x.deleted_at is not null) then
    raise exception 'This call has ended.' using errcode = 'RC023';
  end if;
  if private.ai_off(p_client_id) or private.pack_hipaa(p_client_id) then -- Ruling EN970 (F2-P)
    raise exception 'The receptionist isn''t available for this kind of business.' using errcode = 'RC001';
  end if;
  return s;
end;
$$;
revoke execute on function private.receptionist_session_live(bigint, uuid, int) from public, anon, authenticated, service_role;

-- private.receptionist_live: as in 20261123080644_aio_1a_fix_1.sql (its newest body), the session check moved to receptionist_session_live.
create or replace function private.receptionist_live(p_client_id bigint, p_session uuid, p_gen int) returns public.receptionist_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
begin
  s := private.receptionist_session_live(p_client_id, p_session, p_gen);
  -- AIO-1 fix round 1 (review L7): AI turned off, or this call's job (a typed demo's is the Demo line), while the call runs: no tool runs
  if private.ai_switched_off(p_client_id) then
    raise exception 'AI is off for this client.' using errcode = 'AI001';
  end if;
  if private.ai_job_off(p_client_id, case when exists (select 1 from public.calls c where c.id = s.call_id and c.client_id = p_client_id and c.provider = 'demo')
                                          then 'demo_line' else 'receptionist' end) then
    raise exception 'This AI job is off for this client.' using errcode = 'AI002';
  end if;
  return s;
end;
$$;
revoke execute on function private.receptionist_live(bigint, uuid, int) from public, anon, authenticated, service_role;

-- public.receptionist_text_save: as in 20261113064139_demo_line.sql (its newest body), with the session check only.
create or replace function public.receptionist_text_save(p_client_id bigint, p_session uuid, p_gen int, p_turns jsonb, p_brain jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_client_id is null or p_session is null or p_gen is null then
    raise exception 'a client, a session and its generation' using errcode = '22023';
  end if;
  perform private.receptionist_session_live(p_client_id, p_session, p_gen); -- AIO-1: a line is saved whatever the switches
  update public.receptionist_sessions s set turns = private.receptionist_turns(p_turns), brain = p_brain
  where s.id = p_session and s.client_id = p_client_id;
end;
$$;
revoke execute on function public.receptionist_text_save(bigint, uuid, int, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.receptionist_text_save(bigint, uuid, int, jsonb, jsonb) to service_role;

-- public.receptionist_message_take: as in 20261113064139_demo_line.sql (its newest body), with the session check only.
create or replace function public.receptionist_message_take(p_client_id bigint, p_session uuid, p_gen int, p_value text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
  v_to uuid;
  v_name text;
  v_value text := nullif(btrim(left(btrim(private.mask_sensitive(regexp_replace(coalesce(p_value, ''), '[[:space:][:cntrl:]]+', ' ', 'g'))), 300)), '');
  v_task bigint;
begin
  if p_client_id is null or p_session is null or p_gen is null then
    raise exception 'a client, a session and its generation' using errcode = '22023';
  end if;
  s := private.receptionist_session_live(p_client_id, p_session, p_gen); -- AIO-1: a message is taken whatever the switches
  -- message_to while they still reach the client, else the agency's first owner (as receptionist_gap_add picks one)
  select r.message_to into v_to from public.receptionist_settings r
  where r.client_id = p_client_id and p_client_id in (select private.client_ids_of(r.message_to));
  if v_to is null then
    select m.user_id into v_to from public.clients c join public.agency_members m on m.agency_id = c.agency_id and m.role = 'owner'
    where c.id = p_client_id order by m.created_at, m.id limit 1;
  end if;
  select k.first_name into v_name from public.contacts k where k.id = s.contact_id and k.client_id = p_client_id;
  insert into public.tasks (client_id, contact_id, title, assignee_user_id, engine_key)
  values (p_client_id, s.contact_id, format('Call back %s: left a message with the receptionist', coalesce(nullif(btrim(v_name), ''), 'the caller')),
          v_to, 'receptionist_message:' || p_session)
  on conflict (client_id, engine_key) do nothing
  returning id into v_task;
  if v_task is null then
    raise exception 'This call already took a message.' using errcode = 'DM003';
  end if;
  if v_value is not null and s.contact_id is not null then
    perform private.receptionist_note(p_client_id, s.contact_id, s.call_id, 'Message for the team: ' || v_value);
  end if;
  -- shortcut: past the session's 15 actions the action is not listed (the task still is); RXa-4 records actions in one place
  update public.receptionist_sessions x
  set actions = x.actions || jsonb_build_array(jsonb_build_object('tool', 'take_message', 'ok', true, 'at', now(), 'ids', jsonb_build_object('task_id', v_task)))
  where x.id = s.id and jsonb_array_length(x.actions) < 15;
  return v_task;
end;
$$;
revoke execute on function public.receptionist_message_take(bigint, uuid, int, text) from public, anon, authenticated;
grant execute on function public.receptionist_message_take(bigint, uuid, int, text) to service_role;

-- public.receptionist_session_end: as in 20261113082642_demo_chat_end_length.sql (its newest body), with the session check only.
create or replace function public.receptionist_session_end(p_client_id bigint, p_session uuid, p_gen int, p_end jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
  v_turns jsonb;
  v_seconds int;
  v_outcome text := coalesce(p_end ->> 'outcome', 'answered');
  v_saved boolean := nullif(p_end -> 'turns', 'null'::jsonb) is null;
begin
  if p_client_id is null or p_session is null or p_gen is null or jsonb_typeof(p_end) is distinct from 'object' then
    raise exception 'a client, a session and its generation, and the end' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients x where x.id = p_client_id and x.deleted_at is not null) then
    return null; -- EN100
  end if;
  select * into s from public.receptionist_sessions x where x.id = p_session and x.client_id = p_client_id for update;
  if s.ended_at is not null then
    return null; -- once: the End button, the brain's end and a resumed tab may all ask
  end if;
  s := private.receptionist_session_live(p_client_id, p_session, p_gen); -- AIO-1: a call is closed whatever the switches
  v_turns := private.receptionist_turns(coalesce(nullif(p_end -> 'turns', 'null'::jsonb), s.turns));
  v_seconds := greatest(0, floor(extract(epoch from (case when v_saved then s.updated_at else now() end) - s.started_at)))::int;

  update public.receptionist_sessions x set
    ended_at = now(), seconds = v_seconds, outcome = v_outcome, next = nullif(p_end -> 'next', 'null'::jsonb),
    handover_reason = p_end ->> 'handover_reason', life_safety = coalesce((p_end ->> 'life_safety')::boolean, false), turns = v_turns,
    actions = coalesce(nullif(p_end -> 'actions', 'null'::jsonb), x.actions),
    ai_cost_microcents = coalesce((p_end ->> 'ai_cost_microcents')::bigint, 0), brain = null
  where x.id = s.id;
  update public.calls c set outcome = v_outcome, duration_seconds = v_seconds where c.id = s.call_id and c.client_id = p_client_id;
  insert into public.call_transcripts (call_id, client_id, origin, status, source_ref, body)
  select s.call_id, p_client_id, 'receptionist', 'done', null,
         left(coalesce(string_agg(case t ->> 'who' when 'caller' then 'Caller: ' else 'Receptionist: ' end || (t ->> 'text'), E'\n' order by n), ''), 60000)
  from jsonb_array_elements(v_turns) with ordinality x (t, n)
  on conflict (call_id) do nothing;
  return s.call_id;
end;
$$;
revoke execute on function public.receptionist_session_end(bigint, uuid, int, jsonb) from public, anon, authenticated;
grant execute on function public.receptionist_session_end(bigint, uuid, int, jsonb) to service_role;
