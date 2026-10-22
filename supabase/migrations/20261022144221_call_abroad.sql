-- Task C174 (C169; Rulings EN350, EN353; the R4b-4 re-review's n4). Calls go only to US and Canada geographic numbers and the US
-- territories (call_destinations, 20261019221923). Two carries:
--  (a) Forward numbers. Every number in phone_numbers.forward_to is checked by the same rule when it is saved: number_calls_set (newest
--      body: 20261018184723_call_transcripts_switch.sql, re-created with the same signature, its grants restated, no overload) refuses one
--      with CL013. A number stored before this rule stays stored, and is not rung: public.ring_to(phone_numbers), a computed field the
--      inbound route reads as the number's forward list, leaves out every number the rule refuses at the time of the call. Settings, Phone
--      numbers says which stored number is not rung and why.
--  (b) A per-client switch, "Allow calls to other countries": messaging_settings.calls_abroad, off by default. Only an owner changes it,
--      through public.calls_abroad_set (CL012 for anyone else; no column grant, so no member writes it directly), which audits a change
--      in its own words in the owner's name: messaging.calls_abroad_on and messaging.calls_abroad_off ("Allowed calls to other countries",
--      "Stopped calls to other countries"). private.audit_settings (newest body: 20261009085602_team_audit_gaps.sql, re-created with its
--      revoke and comment) leaves an update of that column alone, so the switch does not read "Changed the sending rules" as well. On, a number outside the +1 area is called too. Ruling EN361: every +1 number keeps the
--      list, on or off: the Caribbean and Pacific codes (876, 809, 829, 849, 284, 268 and the rest) are the known one-ring and toll-fraud
--      numbers and look like domestic ones, and premium, N11 and non-geographic codes are never called. The client's own Twilio account
--      pays for these calls, and Twilio's Geo Permissions must allow the country too.
--  * private.call_refused(p_e164, p_abroad): the rule with the switch. A +1 number, or the switch off: private.call_destination_refused,
--    unchanged. The switch on: any other E.164 number (7 to 15 digits) is allowed (src/lib/calls/words.ts, callableE164, is the same rule).
--  * call_start and call_connect (newest bodies: 20261019221923_call_destinations.sql) are re-created with the same signatures, their grants
--    restated, no overloads: the contact's number is checked by private.call_refused with the client's switch. The person's own cell (CL011)
--    stays a US or Canada number (My calls is the person's, on every client).

alter table public.messaging_settings add column calls_abroad boolean not null default false;
comment on column public.messaging_settings.calls_abroad is
  'Task C174 (C169): "Allow calls to other countries" (numbers outside the +1 area). Owners only (calls_abroad_set). +1 numbers keep the US and Canada list.';

create function private.call_refused(p_e164 text, p_abroad boolean) returns boolean
language sql immutable set search_path = ''
as $$
  select case
    when coalesce(p_abroad, false) and p_e164 ~ '^\+[2-9][0-9]{6,14}$' then false -- outside the +1 area: the client allows other countries
    else private.call_destination_refused(p_e164) -- every +1 number, on or off (EN361)
  end;
$$;
revoke execute on function private.call_refused(text, boolean) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- (b) the switch

create function public.calls_abroad_set(p_client_id bigint, p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_on is null then
    raise exception 'on or off' using errcode = '22023';
  end if;
  perform private.require_client_admin(p_client_id);
  if (select c.agency_id from public.clients c where c.id = p_client_id) not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only an owner can change calls to other countries.' using errcode = 'CL012';
  end if;
  update public.messaging_settings s set calls_abroad = p_on where s.client_id = p_client_id and s.calls_abroad is distinct from p_on;
  if found then
    -- in its own words, in the caller's name (the settings trigger leaves this column alone)
    perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id,
                          case when p_on then 'messaging.calls_abroad_on' else 'messaging.calls_abroad_off' end, 'calls_abroad',
                          p_client_id::text, null, null, (select auth.uid()));
  elsif not exists (select 1 from public.messaging_settings s where s.client_id = p_client_id) then
    raise exception 'no messaging settings' using errcode = 'P0002'; -- Twilio connected makes the row: the page offers the switch only then
  end if;
end;
$$;
revoke execute on function public.calls_abroad_set(bigint, boolean) from public, anon;
grant execute on function public.calls_abroad_set(bigint, boolean) to authenticated;

-- As in 20261009085602_team_audit_gaps.sql, except: an update that changes calls_abroad alone writes nothing here (calls_abroad_set audits
-- it in its own words). A table without that column is as before.
create or replace function private.audit_settings() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_client_id bigint;
  v_agency_id bigint;
  v_action text;
begin
  if tg_op = 'UPDATE' and v_old - array['updated_at', 'calls_abroad'] = v_new - array['updated_at', 'calls_abroad'] then
    return null;
  end if;

  if tg_table_name = 'clients' then
    if tg_op = 'UPDATE' then
      if old.created_at = now() then
        return null;
      end if;
    end if;
    v_client_id := (v_row ->> 'id')::bigint;
    v_agency_id := (v_row ->> 'agency_id')::bigint;
    v_action := 'client.' || case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
  else
    v_client_id := (v_row ->> 'client_id')::bigint;
    select c.agency_id into v_agency_id from public.clients c where c.id = v_client_id and c.created_at <> now();
    if not found then
      return null;
    end if;
    v_action := 'settings.' || tg_table_name || '.' || lower(tg_op);
  end if;

  if not exists (select 1 from public.agencies a where a.id = v_agency_id) then
    return null;
  end if;

  -- Never contact values (a location's address and phone).
  perform private.audit(v_agency_id, v_client_id, v_action, tg_table_name, v_row ->> 'id',
    v_old - array['address', 'phone', 'email'], v_new - array['address', 'phone', 'email'], (select auth.uid()));
  return null;
end;
$$;

revoke execute on function private.audit_settings() from public, anon, authenticated, service_role;

comment on function private.audit_settings() is
  'Audits a row of clients or of a client settings table. Attach it only to clients and to tables with client_id whose columns hold no '
  'secrets or contact values (address, phone and email are dropped, nothing else is). On an agency-level table (no client_id) it '
  'silently writes nothing. An update of messaging_settings.calls_abroad alone is left to calls_abroad_set (Task C174).';

-- ---------------------------------------------------------------- (a) forward numbers: rung only when the rule allows them now

-- The number's forward list as a call rings it (PostgREST reads it as a column: forward_to:ring_to), in its order.
create function public.ring_to(n public.phone_numbers) returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(f order by o), '{}')
  from unnest(n.forward_to) with ordinality as u (f, o)
  where not private.call_refused(f, coalesce((select s.calls_abroad from public.messaging_settings s where s.client_id = n.client_id), false));
$$;
revoke execute on function public.ring_to(public.phone_numbers) from public, anon, authenticated;
grant execute on function public.ring_to(public.phone_numbers) to service_role;

-- As in 20261018184723_call_transcripts_switch.sql, except: every forward number passes the call rule with the client's switch (CL013).
create or replace function public.number_calls_set(p_client_id bigint, p_phone_number_id bigint, p_voice_on boolean, p_forward_to text[], p_ring_seconds int,
                                        p_greeting text, p_before jsonb, p_actor uuid,
                                        p_record_calls boolean default null, p_record_notice text default null,
                                        p_transcribe_calls boolean default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- Task C174 (C169, n4): a forward number is a call too (EN350), checked with the client's switch when it is saved
  if exists (select 1 from unnest(coalesce(p_forward_to, '{}')) f
             where private.call_refused(f, coalesce((select s.calls_abroad from public.messaging_settings s where s.client_id = p_client_id), false))) then
    raise exception 'not a number calls go to' using errcode = 'CL013';
  end if;
  update public.phone_numbers n
  set voice_on = p_voice_on, forward_to = coalesce(p_forward_to, '{}'), ring_seconds = p_ring_seconds, voicemail_greeting = p_greeting,
      record_calls = coalesce(p_record_calls, n.record_calls), record_notice = coalesce(p_record_notice, n.record_notice),
      transcribe_calls = coalesce(p_transcribe_calls, n.transcribe_calls)
  where n.id = p_phone_number_id and n.client_id = p_client_id;
  if not found then
    raise exception 'number not found' using errcode = 'P0002';
  end if;
  if p_voice_on and p_before is not null then
    insert into private.number_voice_before (phone_number_id, before) values (p_phone_number_id, p_before) on conflict (phone_number_id) do nothing;
  elsif not p_voice_on then
    delete from private.number_voice_before b where b.phone_number_id = p_phone_number_id;
  end if;
  perform private.audit(c.agency_id, c.id, 'messaging.number_calls_set', 'phone_number', p_phone_number_id::text, null, null, p_actor)
  from public.clients c
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean) to service_role;

-- ---------------------------------------------------------------- call_start and call_connect, with the client's switch

-- As in 20261019221923_call_destinations.sql, except: the contact's number is checked with the client's switch (private.call_refused).
create or replace function public.call_start(p_client_id bigint, p_contact_id bigint, p_phone_number_id bigint, p_key_sha256 text,
                                  p_anyway boolean default false, p_way text default 'phone') returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text;
  v_zone text;
  v_first text;
  v_demo boolean;
  v_cell text;
  v_gate jsonb;
  v_closed boolean := false;
  v_quiet boolean := false;
  v_s public.messaging_settings;
  v_local timestamp;
  v_why text;
  v_call bigint;
begin
  select k.phone, k.timezone, k.first_name into v_phone, v_zone, v_first from public.contacts k
  where k.id = p_contact_id and k.client_id = p_client_id and k.client_id = any (array(select private.accessible_client_ids()));
  if not found then
    raise exception 'contact not found' using errcode = 'CL001';
  end if;
  -- one ringing call per person (fix round 1, M-1): two tabs, Call and Call back, or a retry wait for each other here
  perform pg_advisory_xact_lock(hashtextextended('call_start:' || (select auth.uid())::text, 0));
  if exists (select 1 from public.calls x
             where x.placed_by = (select auth.uid()) and x.direction = 'out' and x.status in ('ringing_agent', 'connecting')
               and x.created_at > now() - interval '45 seconds') then
    raise exception 'a call is ringing' using errcode = 'CL008';
  end if;
  if v_phone is null then
    raise exception 'no phone' using errcode = 'CL003';
  end if;
  -- Task R4b-4 fix round 1 (Ruling EN350): US and Canada geographic numbers only
  -- Task C174 (C169): with the client's switch (outside the +1 area once an owner allows it; every +1 number keeps the list, EN361)
  if private.call_refused(v_phone, coalesce((select s.calls_abroad from public.messaging_settings s where s.client_id = p_client_id), false)) then
    raise exception 'not a number calls go to' using errcode = 'CL010';
  end if;
  if p_key_sha256 is null or p_key_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'not a call key' using errcode = '22023';
  end if;
  if p_way is null or p_way not in ('phone', 'browser') then
    raise exception 'not a way to call' using errcode = '22023';
  end if;
  select coalesce(a.is_demo, false) into v_demo from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id;
  if p_way = 'phone' then
    select s.cell_e164 into v_cell from public.user_call_settings s where s.user_id = (select auth.uid()) and s.mode in ('phone', 'both');
    if v_cell is null and not v_demo then
      raise exception 'no cell' using errcode = 'CL002';
    end if;
    -- fix round 2, I-2 (b): the person's own cell is the first leg Twilio rings, so it is a call too (EN350)
    if v_cell is not null and not v_demo and private.call_destination_refused(v_cell) then
      raise exception 'not a cell calls go to' using errcode = 'CL011';
    end if;
  elsif not v_demo and not exists (select 1 from public.user_call_settings s where s.user_id = (select auth.uid()) and s.mode in ('browser', 'both')) then
    raise exception 'no calls in the browser' using errcode = 'CL009';
  end if;
  if not v_demo and not exists (select 1 from public.phone_numbers n where n.id = p_phone_number_id and n.client_id = p_client_id and n.provider = 'twilio') then
    raise exception 'number not found' using errcode = 'CL004';
  end if;
  -- every gate runs for a demo agency too (EN283); "Call anyway" skips only the closed-day hold, as a member's own text does (EN187)
  v_gate := private.send_gate(p_client_id, p_contact_id, 'voice', 'transactional', null, 'call', null, coalesce(p_anyway, false), now());
  if v_gate ->> 'reason' = 'CLOSED_DAY' then
    v_closed := true;
  elsif v_gate ->> 'decision' is distinct from 'send' then
    return jsonb_strip_nulls(jsonb_build_object('refused', coalesce(v_gate ->> 'reason', 'GATE_ERROR'), 'until', v_gate -> 'until'));
  end if;
  if not coalesce(p_anyway, false) then
    select * into v_s from public.messaging_settings m where m.client_id = p_client_id;
    if found then -- a client with no texting window asks nothing
      begin
        v_quiet := private.quiet_until(v_zone, v_phone, now(), v_s) is not null;
      exception when sqlstate 'ZN001' then
        v_quiet := false; -- a number whose zone cannot be told (outside North America) and no zone set: nothing to ask (fix round 2, N-9)
      end;
    end if;
    if v_quiet and private.is_zone_name(v_zone) then
      v_local := now() at time zone v_zone;
      v_why := case when v_local::time >= v_s.quiet_end then 'after' when extract(isodow from v_local) = 7 then 'sunday' else 'before' end;
    end if;
    if v_closed or v_quiet then
      return jsonb_build_object('ask', true, 'closed', v_closed, 'quiet', v_quiet, 'first_name', v_first,
                                'local', to_char(v_local, 'FMHH12:MI AM'), 'why', v_why);
    end if;
  end if;
  insert into public.calls (client_id, contact_id, phone_number_id, provider, provider_call_id, direction, started_at, placed_by, status, out_key_sha256, way)
  values (p_client_id, p_contact_id, case when v_demo then null else p_phone_number_id end, case when v_demo then 'demo' else 'twilio' end,
          'pending-' || gen_random_uuid()::text, 'out', now(), (select auth.uid()), case when v_demo then 'demo' else 'ringing_agent' end,
          case when v_demo then null else p_key_sha256 end, p_way)
  returning id into v_call;
  insert into public.activities (client_id, contact_id, type, body) values (p_client_id, p_contact_id, 'call', jsonb_build_object('call_id', v_call));
  return jsonb_build_object('call_id', v_call, 'demo', v_demo) || case when p_way = 'phone' then jsonb_build_object('cell', v_cell) else '{}'::jsonb end;
end;
$$;
revoke execute on function public.call_start(bigint, bigint, bigint, text, boolean, text) from public, anon;
grant execute on function public.call_start(bigint, bigint, bigint, text, boolean, text) to authenticated;

-- As in 20261019221923_call_destinations.sql, except: the contact's number is checked with the client's switch (private.call_refused).
create or replace function public.call_connect(p_client_id bigint, p_call_id bigint, p_call_sid text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calls;
  v_dial jsonb;
begin
  if p_call_sid is null or p_call_sid !~ '^CA[0-9a-f]{32}$' then
    raise exception 'not a call' using errcode = '22023';
  end if;
  select * into c from public.calls x where x.id = p_call_id and x.client_id = p_client_id and x.direction = 'out' for update;
  if c.id is null or c.status is distinct from 'ringing_agent' or (c.provider_call_id not like 'pending-%' and c.provider_call_id <> p_call_sid) then
    return null;
  end if;
  select jsonb_build_object('to', k.phone, 'first_name', k.first_name, 'from', n.e164, 'record_calls', n.record_calls, 'record_notice', n.record_notice)
  into v_dial
  from public.contacts k
  join public.phone_numbers n on n.id = c.phone_number_id and n.client_id = c.client_id
  where k.id = c.contact_id and k.client_id = c.client_id and k.phone is not null
    and not private.call_refused(k.phone, coalesce((select s.calls_abroad from public.messaging_settings s where s.client_id = c.client_id), false));
  if v_dial is null then
    return null;
  end if;
  update public.calls x set status = 'connecting', provider_call_id = p_call_sid where x.id = c.id;
  return v_dial;
end;
$$;
revoke execute on function public.call_connect(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.call_connect(bigint, bigint, text) to service_role;
