-- Task R4b-2 (Ruling EN257): calls in the browser.
--  * calls.way: how a call out was made, 'phone' (ring-my-phone, R4b-1) or 'browser' (the app's own dialer); null for calls in. Every call
--    out made so far was by phone. calls.answered_by: the person who answered a call in, in the browser (the inbound Dial's <Client> leg);
--    no foreign key, as placed_by (a call outlives the account of the person who took it).
--  * public.call_start re-created from its newest body (20261017212339_calls_outbound.sql) with p_way: 'phone' needs the person's cell
--    (mode phone or both; CL002), as before; 'browser' needs mode browser or both (CL009) and gives back no cell. A demo agency needs
--    neither. One signature (the 5-argument one is dropped); grants restated.
--  * public.call_browser_members (service role): the people a call to the client's number rings in the browser, alongside its forward
--    numbers: those who reach the client (its agency's owners and admins, its assigned staff; never a client in Deleted) whose mode is
--    browser or both, at most 10 [A] (Twilio's <Dial> rings up to ten nouns).
--  * The client's calling key and app (an API key and a TwiML App in its own Twilio account, made once on first need, kept in Vault as
--    conn_twilio_voice_<client>): public.call_voice_claim and public.call_voice_store (service role) make that once per client. Under an
--    advisory lock per client, claim re-reads Vault: 'ready' when the secret is there; 'busy' while another request's lease (60 s [A])
--    runs; else the caller takes the lease, 'mine', makes the key and app at Twilio, and store keeps them only while it holds the lease
--    and the client is still connected. p_gone: the key Twilio said is gone, whose secret is dropped first (so the next is made), unless
--    another request already replaced it.
--  * private.twilio_disconnected re-created from its newest body (20261013071004_a2p_fixes.sql): Disconnect (the connection's delete)
--    also drops the calling key's secret and its lease, in the same transaction, under the calling key's per-client lock. Revoke restated.

alter table public.calls
  add column way text check (way is null or way in ('phone', 'browser')),
  add column answered_by uuid;

update public.calls set way = 'phone' where direction = 'out';

-- ---------------------------------------------------------------- call_start (newest body: 20261017212339)

drop function public.call_start(bigint, bigint, bigint, text, boolean);

-- As before, with p_way. 'browser' returns {call_id, demo} (no cell): the browser connects the call itself, through the client's TwiML App.
create function public.call_start(p_client_id bigint, p_contact_id bigint, p_phone_number_id bigint, p_key_sha256 text,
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

-- ---------------------------------------------------------------- the people a call in rings in the browser

-- The reach rule of private.client_ids_of, read from the client's side (its owners and admins, and its assigned staff; a client in Deleted
-- has none), limited to people whose mode is browser or both. Ruling EN316: the people assigned to the client first, then the others, each
-- by most recently active (their last sign-in; never signed in last), then by id, so the same ten are rung each time.
create function public.call_browser_members(p_client_id bigint) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  with reach as (
    select m.user_id, false as assigned
    from public.clients c
    join public.agency_members m on m.agency_id = c.agency_id
    where c.id = p_client_id and c.deleted_at is null and m.role in ('owner', 'admin')
    union all
    select a.user_id, true
    from public.client_assignments a
    join public.clients c on c.id = a.client_id
    where a.client_id = p_client_id and c.deleted_at is null
  )
  select s.user_id
  from public.user_call_settings s
  join (select r.user_id, bool_or(r.assigned) as assigned from reach r group by r.user_id) r on r.user_id = s.user_id
  left join auth.users u on u.id = s.user_id
  where s.mode in ('browser', 'both')
  order by r.assigned desc, u.last_sign_in_at desc nulls last, s.user_id
  limit 10;
$$;
revoke execute on function public.call_browser_members(bigint) from public, anon, authenticated;
grant execute on function public.call_browser_members(bigint) to service_role;

-- ---------------------------------------------------------------- the client's calling key and app, made once

create table private.voice_leases (
  client_id bigint primary key references public.clients (id) on delete cascade,
  lease uuid not null,
  until timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on private.voice_leases for each row execute function private.set_updated_at();
alter table private.voice_leases enable row level security;

create function public.call_voice_claim(p_client_id bigint, p_lease uuid, p_gone text default null) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := 'conn_twilio_voice_' || p_client_id;
begin
  if p_client_id is null or p_lease is null then
    raise exception 'not a lease' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('call_voice:' || p_client_id, 0));
  if p_gone is not null then
    delete from vault.secrets s
    where s.name = v_name and (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.id)::jsonb ->> 'api_key_sid' = p_gone;
  end if;
  if exists (select 1 from vault.secrets s where s.name = v_name) then
    return 'ready';
  end if;
  if exists (select 1 from private.voice_leases l where l.client_id = p_client_id and l.lease <> p_lease and l.until > now()) then
    return 'busy';
  end if;
  insert into private.voice_leases (client_id, lease, until) values (p_client_id, p_lease, now() + interval '60 seconds')
  on conflict (client_id) do update set lease = excluded.lease, until = excluded.until;
  return 'mine';
end;
$$;
revoke execute on function public.call_voice_claim(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.call_voice_claim(bigint, uuid, text) to service_role;

-- No p_secret: the holder failed to make the key and app, and lets its lease go so the next request tries at once (fix round 1, N-4)
create function public.call_voice_store(p_client_id bigint, p_lease uuid, p_secret text default null) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('call_voice:' || p_client_id, 0));
  if p_secret is null then
    delete from private.voice_leases l where l.client_id = p_client_id and l.lease = p_lease;
    return false;
  end if;
  if not exists (select 1 from private.voice_leases l where l.client_id = p_client_id and l.lease = p_lease)
     or not exists (select 1 from public.connections c where c.client_id = p_client_id and c.provider = 'twilio') then
    return false;
  end if;
  perform public.connection_secret_store(p_client_id, 'conn_twilio_voice_' || p_client_id, p_secret);
  delete from private.voice_leases l where l.client_id = p_client_id;
  return true;
end;
$$;
revoke execute on function public.call_voice_store(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.call_voice_store(bigint, uuid, text) to service_role;

-- ---------------------------------------------------------------- Disconnect (newest body: 20261013071004)

create or replace function private.twilio_disconnected() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.provider = 'twilio' then
    delete from public.phone_numbers n where n.client_id = old.client_id and n.provider = 'twilio';
    update public.messaging_settings s
    set twilio_account_sid = null,
        messaging_service_sid = null
    where s.client_id = old.client_id;
    -- Task R4b-2: the calling key and app's secret and lease go too (the app deletes them at Twilio first, when it can). Under the same
    -- per-client lock as call_voice_store (fix round 1, M-1): a store that committed first is seen and deleted here; one that waits finds
    -- no connection and stores nothing
    perform pg_advisory_xact_lock(hashtextextended('call_voice:' || old.client_id, 0));
    delete from vault.secrets v where v.name = 'conn_twilio_voice_' || old.client_id;
    delete from private.voice_leases l where l.client_id = old.client_id;
    -- a live client is told through a2p_status_set (it emits to the client and its onboarding deal); a client being deleted, or in
    -- Deleted, is reset directly (nothing may be emitted for a client on its way out)
    if exists (select 1 from public.clients c where c.id = old.client_id and c.deleted_at is null) then
      if exists (select 1 from public.messaging_settings s where s.client_id = old.client_id and s.a2p_provider = 'twilio') then
        perform public.a2p_status_set(old.client_id, 'not_started', 'Not started');
      end if;
    else
      update public.messaging_settings s set a2p_status = 'not_started' where s.client_id = old.client_id and s.a2p_provider = 'twilio';
    end if;
  end if;
  return old;
end;
$$;
revoke execute on function private.twilio_disconnected() from public, anon, authenticated, service_role;
