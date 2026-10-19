-- Task R4b-4 fix round 1, I-1 (Ruling EN350): calls go to US and Canada geographic numbers only. call_start (newest body:
-- 20261018012623_calls_browser.sql, re-created here with the same signature, its grants restated, no overload) refuses a contact whose
-- number is not one, with CL010, before anything is written. The list is the dialer's (src/lib/calls/words.ts, REFUSED_AREA_CODES and
-- REFUSED_EXCHANGES; tests/unit/calls/dial.test.ts checks the two match): premium 900 and 976, the N11 codes, the NANP's Caribbean and
-- Atlantic countries, and the non-geographic 5XX and 700 codes; checked 2026-10-19. The US territories (Puerto Rico, the US Virgin
-- Islands, Guam, the Northern Mariana Islands, American Samoa) are US customers and are called (Ruling EN353).
-- A number outside the NANP is refused too. Fix round 2, I-2: the person's own cell (the first leg Twilio rings) is checked at call_start
-- (CL011), and call_connect checks the contact's number again when the call connects (it may have been changed meanwhile).

create function private.call_destination_refused(p_e164 text) returns boolean
language sql immutable set search_path = ''
as $$
  select p_e164 is null
      or p_e164 !~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'
      or substr(p_e164, 3, 3) = any (array['900', '976', '211', '311', '411', '511', '611', '711', '811', '911', '242', '246', '264', '268', '284', '345', '441', '473', '649', '658', '664', '721', '758', '767', '784', '809', '829', '849', '868', '869', '876', '500', '533', '544', '566', '577', '588', '700']) -- refused_area_codes
      or substr(p_e164, 6, 3) = '976';
$$;
revoke execute on function private.call_destination_refused(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- call_start (newest body: 20261018012623), with the destination rule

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
  if private.call_destination_refused(v_phone) then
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

-- ---------------------------------------------------------------- call_connect (newest body: 20261017212339), with the destination rule

-- The person answered their cell and pressed 1 (EN310), or the browser leg connected: as before, with the contact's number checked again
-- (fix round 2, I-2 (a)): a phone changed to one calls do not go to while the cell rang gives null, so the route answers 404 and dials
-- nothing, and the call stays ringing_agent.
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
    and not private.call_destination_refused(k.phone);
  if v_dial is null then
    return null;
  end if;
  update public.calls x set status = 'connecting', provider_call_id = p_call_sid where x.id = c.id;
  return v_dial;
end;
$$;
revoke execute on function public.call_connect(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.call_connect(bigint, bigint, text) to service_role;
