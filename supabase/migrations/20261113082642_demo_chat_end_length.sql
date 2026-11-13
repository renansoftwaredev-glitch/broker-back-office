-- Task DS-3 (EN812, DS-2 review M2): an end from the saved turns (a typed chat whose tab was closed, ended when Try it opens again) counts
-- the call's length to the session's last write (the last line saved), not to the moment it is ended. An end that hands its own turns (the
-- End button, the brain's end) counts to now, as before. Everything else is 20261113064139_demo_line.sql's body, unchanged.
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
  s := private.receptionist_live(p_client_id, p_session, p_gen);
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
