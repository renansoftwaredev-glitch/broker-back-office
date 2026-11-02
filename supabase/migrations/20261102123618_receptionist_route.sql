-- Task RXa-3a (spec rx-receptionist-spec.md revision 2.2, §6 step 1, §7.5 rule 9, §9.1, §9.6; C291, NI1): what the voice route's new steps
-- need from the database. Only functions change; no table or column (§15.8: a socket on an older deployment keeps working).
--  * private.receptionist_refusal(client, number, caller hash): session begin's checks, moved here whole so the `in` step's check and begin
--    never drift (C291): a client in Deleted or a demo agency; the number (calls on, the receptionist not off); the blocked list (RC015,
--    right after the number: a block holds whenever the receptionist is not off, EN536 M2); the settings (live, else not_live or paused);
--    the entitlements (private.receptionist_blocked); the per-caller limit (§9.6). Null when the receptionist may answer. Read only.
--  * public.receptionist_in_check (service role): the `in` step's read-only check through it, before the call row exists (§6 step 1). A
--    blocked number is then answered "not taking calls" with nothing written (§9.6); any other code takes today's path.
--  * public.receptionist_session_begin re-created from its newest body (20261101201147_receptionist_data.sql) to call it; its call checks
--    (another client's call raises, a call answered or ended is call_over) and the session it makes are unchanged. Grants restated.
--  * public.receptionist_key_rotate re-created from its newest body (same file) to count a reconnect in `reconnects`: a rotation after a
--    claimed socket (relay, §7.5 rule 9) is one; the key step's rotation of a key never used (its own stream, §9.2) is not. Grants restated.

-- ---------------------------------------------------------------- the shared checks (C291)

create function private.receptionist_refusal(p_client_id bigint, p_number_id bigint, p_caller bytea) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client public.clients;
  v_status text;
  v_code text;
  v_day timestamptz;
begin
  select * into v_client from public.clients c where c.id = p_client_id;
  if not found or v_client.deleted_at is not null then
    return 'not_live'; -- EN100
  end if;
  if exists (select 1 from public.agencies a where a.id = v_client.agency_id and a.is_demo) then
    return 'demo'; -- a demo agency never answers a real call
  end if;
  if not exists (select 1 from public.phone_numbers n
                 where n.id = p_number_id and n.client_id = p_client_id and n.voice_on and n.receptionist_mode <> 'off') then
    return 'not_live';
  end if;
  -- EN536 (M2): the owner's block holds whenever the number's receptionist is not off, paused or out of minutes included
  if exists (select 1 from private.blocked_callers b where b.client_id = p_client_id and b.number_sha256 = p_caller) then
    return 'RC015';
  end if;
  select s.status into v_status from public.receptionist_settings s where s.client_id = p_client_id;
  if v_status is distinct from 'live' then
    return case when v_status = 'paused' then 'paused' else 'not_live' end;
  end if;
  v_code := private.receptionist_blocked(p_client_id);
  if v_code is not null then
    return v_code;
  end if;
  -- §9.6 [A]: 3 answered calls or 30 minutes a day per caller, from the client's midnight; a call never answered (a hang-up during the
  -- notice) counts for neither.
  -- ponytail: only answered sessions count, and a call is answered at its claim, so calls placed at the same moment from one number all
  -- pass here (the plan's minutes and the 12-minute call still bound them). Upgrade if it is abused: a pg_advisory_xact_lock on (client,
  -- caller hash) in begin that also counts this caller's unclaimed live sessions of the last 15 minutes.
  v_day := date_trunc('day', now() at time zone v_client.timezone) at time zone v_client.timezone;
  if (select count(*) >= 3 or coalesce(sum(s.minutes_taken), 0) >= 30
      from public.receptionist_sessions s
      where s.client_id = p_client_id and s.caller_sha256 = p_caller and s.kind = 'live' and s.started_at >= v_day and s.minutes_taken > 0) then
    return 'caller_limit';
  end if;
  return null;
end;
$$;
revoke execute on function private.receptionist_refusal(bigint, bigint, bytea) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the `in` step's check

create function public.receptionist_in_check(p_client_id bigint, p_number_id bigint, p_from text) returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_client_id is null or p_number_id is null or p_from !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'a client, its number and an E.164 caller (or null for a withheld one)' using errcode = '22023';
  end if;
  return private.receptionist_refusal(p_client_id, p_number_id, private.phone_hash(coalesce(p_from, 'withheld')));
end;
$$;
revoke execute on function public.receptionist_in_check(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.receptionist_in_check(bigint, bigint, text) to service_role;

-- ---------------------------------------------------------------- begin (newest body: 20261101201147_receptionist_data.sql)

-- As before, with its checks in private.receptionist_refusal (C291). The call's own checks come first now (they need the call's number):
-- another client's call raises P0002, and a call answered or ended is call_over, as before.
create or replace function public.receptionist_session_begin(p_client_id bigint, p_call_id bigint, p_from text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_call public.calls;
  v_code text;
  v_caller bytea;
  v_key text;
  v_id uuid;
begin
  if p_client_id is null or p_call_id is null or p_from !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'a client, a call and an E.164 caller (or null for a withheld one)' using errcode = '22023';
  end if;
  select * into v_call from public.calls x where x.id = p_call_id and x.client_id = p_client_id and x.direction = 'in';
  if not found then
    raise exception 'call not found' using errcode = 'P0002';
  end if;
  if v_call.answered or v_call.duration_seconds is not null then
    return jsonb_build_object('handoff', 'call_over'); -- a person took it, or it has ended
  end if;
  v_caller := private.phone_hash(coalesce(p_from, 'withheld'));
  v_code := private.receptionist_refusal(p_client_id, v_call.phone_number_id, v_caller);
  if v_code is not null then
    return jsonb_build_object('handoff', v_code);
  end if;

  v_key := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.receptionist_sessions (client_id, call_id, contact_id, kind, caller_sha256, caller_verified, key_sha256, notice_sent_at)
  values (p_client_id, p_call_id, v_call.contact_id, 'live', v_caller, v_call.caller_verified, sha256(convert_to(v_key, 'UTF8')), now())
  on conflict (call_id) do nothing
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('handoff', 'call_over'); -- the call has its session already (a repeated `after`, a retried request; fix m5)
  end if;
  return jsonb_build_object('session', v_id, 'key', v_key);
end;
$$;
revoke execute on function public.receptionist_session_begin(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.receptionist_session_begin(bigint, bigint, text) to service_role;

-- ---------------------------------------------------------------- the rotation (newest body: 20261101201147_receptionist_data.sql)

-- relay's reconnect (§7.5 rule 9, NI1), and the key step's own stream (§9.2): a new one-time key, the lock cleared and the generation
-- bumped, so the old key is dead and a cut-off socket's writes are refused. A key that a socket claimed makes this a reconnect (relay
-- allows one); a key never used (the key step, whose window came before any stream) does not. Null for a session that has ended or never
-- sent its notice.
create or replace function public.receptionist_key_rotate(p_client_id bigint, p_session uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  update public.receptionist_sessions s
  set key_sha256 = sha256(convert_to(v_key, 'UTF8')), key_used_at = null, socket_open_at = null, socket_gen = s.socket_gen + 1,
      reconnects = s.reconnects + (s.key_used_at is not null)::int
  where s.id = p_session and s.client_id = p_client_id and s.ended_at is null and s.notice_sent_at is not null;
  return case when found then v_key end;
end;
$$;
revoke execute on function public.receptionist_key_rotate(bigint, uuid) from public, anon, authenticated;
grant execute on function public.receptionist_key_rotate(bigint, uuid) to service_role;
