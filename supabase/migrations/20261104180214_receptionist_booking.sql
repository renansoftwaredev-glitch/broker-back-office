-- Task RXb-1 (spec rx-receptionist-spec.md revision 2.2, §8.4, §10.10, §15.3, §15.4; C288, C312, C334, C335; EN514 Q2): booking by voice.
-- Only adds (§15.8: a socket on an older deployment keeps working).
--  * receptionist_sessions.appointment_id: the visit this call booked (one a call, §8.4). Members read it with the session's other columns;
--    only receptionist_book writes it.
--  * private.receptionist_live(client, session, generation): the session a tool runs in, locked: this client's (not in Deleted, EN100), live,
--    not ended, and the generation its socket claimed (C288, NI1), else RC023; never a funding, credit-repair or healthcare client (RC001,
--    as receptionist_session_begin refuses them).
--  * public.receptionist_find_times (service role): free times (private.calendar_slots_for, the booking page's engine) on the owner's
--    allowed calendars of this client only, active, never a class calendar (appointment_book refuses it, BK003; collective is not built),
--    and never one whose service takes a deposit (I6: its booking page takes it); for the service named (a service menu offers it, else the
--    calendar's own). From the day asked, else today (a past day is today; EN547 I1: calendar_slots_for already drops past times and the
--    notice), over 14 days [A], in the client's zone. Up to 3 [A]: the first free time of each morning and afternoon, earliest first
--    ("Tuesday at 9, Tuesday at 2 or Wednesday at 10", §8.4). Each time says whether its service has a price (fee), for the read-back's fee
--    line (EN547 m2).
--  * public.receptionist_book (service role): one time on an owner's calendar, through appointment_book (newest body:
--    20261025213333_round_robin_groups.sql; its slot check under the person's locks, BK001, and its events and alerts, unchanged) with
--    booked_via 'ai'. appointments.booked_via already takes 'ai' (20261022200537_calendars.sql) and appointment_book already lets the
--    service role book with it, so neither is made again. Refused: a second booking on the call (RC026), a calendar not on the list, not
--    this client's, inactive or a class (RC024), a service with a deposit (RC025). The contact is the session's (the call's own, else
--    RC021); a call with none (a withheld caller, C312) takes the number typed on the keypad: the client's oldest contact with it, else a
--    lead made as the voice route's contactFor makes one (import_contacts: source "Phone call", no "Contact created" run), and the call and
--    the session get it, calls.contact_new true only when this call made it (C335). The match runs under import_contacts' own per-client lock
--    (EN547 m6), so a contact another import makes meanwhile is never written to (EN548 N2). The address the caller gave goes into the visit's
--    notes (C334), whitespace and control characters made single spaces, a card or other sensitive number masked before it is cut to 300
--    characters (EN548 N1), never a refusal after the caller's yes (EN547 m1); on a customer-address calendar it is also the visit's place,
--    as the booking page sets it (EN547 m8). Answers the appointment's id.
-- Every refusal raises its code (CODE_MESSAGES) and writes nothing.

-- ---------------------------------------------------------------- the visit a call booked

alter table public.receptionist_sessions
  add column appointment_id bigint,
  add constraint receptionist_sessions_appointment_fkey foreign key (client_id, appointment_id)
    references public.appointments (client_id, id) on delete set null (appointment_id);
create index receptionist_sessions_client_id_appointment_id_idx on public.receptionist_sessions (client_id, appointment_id);
grant select (appointment_id) on public.receptionist_sessions to authenticated;
comment on column public.receptionist_sessions.appointment_id is 'Task RXb-1: the visit this call booked (one a call); written by receptionist_book only.';

-- ---------------------------------------------------------------- the session a tool runs in

create function private.receptionist_live(p_client_id bigint, p_session uuid, p_gen int) returns public.receptionist_sessions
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
  if private.status_only_sms(p_client_id) or private.pack_hipaa(p_client_id) then
    raise exception 'The receptionist isn''t available for this kind of business.' using errcode = 'RC001';
  end if;
  return s;
end;
$$;
revoke execute on function private.receptionist_live(bigint, uuid, int) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- find_times

create function public.receptionist_find_times(p_client_id bigint, p_session uuid, p_gen int, p_service bigint, p_from_day date)
returns table (calendar_id bigint, starts_at timestamptz, service_id bigint, fee boolean)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tz text;
  v_today date;
  v_from date;
begin
  if p_client_id is null or p_session is null or p_gen is null then
    raise exception 'a client, a session and its generation' using errcode = '22023';
  end if;
  perform private.receptionist_live(p_client_id, p_session, p_gen);
  if p_service is not null and not exists (select 1 from public.services x where x.client_id = p_client_id and x.id = p_service and x.active) then
    raise exception 'service not offered' using errcode = 'BK008';
  end if;
  select k.timezone into v_tz from public.clients k where k.id = p_client_id;
  v_today := (now() at time zone v_tz)::date;
  v_from := greatest(p_from_day, v_today); -- EN547 I1: no day or a past day is today
  return query
  with cal as (
    -- the owner's calendars of this client, in the owner's order; the service each would book
    select c.id, case when c.type = 'service_menu' then p_service else c.service_id end as svc, array_position(r.allowed_calendars, c.id) as n
    from public.receptionist_settings r
    join public.calendars c on c.client_id = r.client_id and c.id = any (r.allowed_calendars)
    where r.client_id = p_client_id and c.active and c.type in ('personal', 'round_robin', 'service_menu')
      and (p_service is null or c.type = 'service_menu' or c.service_id = p_service)
  ),
  bookable as (
    select cal.*, coalesce(v.price_cents, 0) > 0 as fee from cal left join public.services v on v.client_id = p_client_id and v.id = cal.svc
    where cal.svc is null or (v.active and v.deposit_cents is null and v.deposit_percent_bp is null)
  ),
  free as (
    -- ponytail: 14 days of every listed calendar's slots; a narrower window per calendar if lists grow long
    select distinct on (f.starts_at) b.id, f.starts_at, b.svc, b.fee
    from bookable b
    cross join lateral private.calendar_slots_for(b.id, v_from::timestamp at time zone v_tz, (v_from + 14)::timestamp at time zone v_tz, v_tz, null, b.svc) f
    where f.reason is null
    order by f.starts_at, b.n
  ),
  spread as (
    select x.*, row_number() over (partition by (x.starts_at at time zone v_tz)::date, extract(hour from x.starts_at at time zone v_tz) < 12
                                   order by x.starts_at) as k
    from free x
  )
  select y.id, y.starts_at, y.svc, y.fee from spread y where y.k = 1 order by y.starts_at limit 3;
end;
$$;
revoke execute on function public.receptionist_find_times(bigint, uuid, int, bigint, date) from public, anon, authenticated;
grant execute on function public.receptionist_find_times(bigint, uuid, int, bigint, date) to service_role;

-- ---------------------------------------------------------------- book

create function public.receptionist_book(p_client_id bigint, p_session uuid, p_gen int, p_calendar bigint, p_starts_at timestamptz,
                                         p_service bigint, p_phone text, p_address text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
  c public.calendars;
  v_call public.calls;
  v_service bigint;
  v_contact bigint;
  v_new boolean := false;
  v_bulk text;
  -- EN547 m1: the caller's own words, whitespace and control characters made single spaces, at most 300 characters. EN548 N1: masked
  -- before the cut, so a card number across character 300 is never kept in part where the notes guard cannot see it
  v_address text := nullif(btrim(left(btrim(private.mask_sensitive(regexp_replace(p_address, '[[:space:][:cntrl:]]+', ' ', 'g'))), 300)), '');
  v_id bigint;
begin
  if p_client_id is null or p_session is null or p_gen is null or p_calendar is null or p_starts_at is null then
    raise exception 'a client, a session and its generation, a calendar and a time' using errcode = '22023';
  end if;
  s := private.receptionist_live(p_client_id, p_session, p_gen);
  -- one booking a call (§8.4), under the session's lock
  if s.appointment_id is not null then
    raise exception 'This call already booked a visit.' using errcode = 'RC026';
  end if;
  select * into c from public.calendars k where k.id = p_calendar and k.client_id = p_client_id;
  if not found or not c.active or c.type not in ('personal', 'round_robin', 'service_menu')
     or not exists (select 1 from public.receptionist_settings r where r.client_id = p_client_id and p_calendar = any (r.allowed_calendars)) then
    raise exception 'That calendar isn''t on the receptionist''s list.' using errcode = 'RC024';
  end if;
  -- I6: a deposit is taken by the service's booking page, never on a call (the service appointment_book would book)
  v_service := case when c.type = 'service_menu' then p_service else coalesce(p_service, c.service_id) end;
  if exists (select 1 from public.services v where v.client_id = p_client_id and v.id = v_service
             and (v.deposit_cents is not null or v.deposit_percent_bp is not null)) then
    raise exception 'A visit with a deposit is booked on the booking page.' using errcode = 'RC025';
  end if;

  -- the call's own contact, which is the session's; a call with none takes the number typed (C312)
  select * into v_call from public.calls k where k.id = s.call_id and k.client_id = p_client_id for update;
  if v_call.contact_id is distinct from s.contact_id then
    raise exception 'The receptionist can''t change this caller''s record.' using errcode = 'RC021';
  end if;
  v_contact := s.contact_id;
  if v_contact is null then
    if p_phone is null or p_phone !~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$' then
      raise exception 'a contact, or the number typed' using errcode = 'BK005';
    end if;
    -- as the voice route's contactFor: the client's oldest contact with the number, never changed; else a lead made by import_contacts
    -- (its per-client lock matches the number again), which starts no "Contact created" run. EN547 m6: that lock is taken before the match, so
    -- a contact another import makes meanwhile is matched here, never filled in by the import (EN548 N2)
    perform pg_advisory_xact_lock(hashtextextended('import_contacts:' || p_client_id, 0));
    select k.id into v_contact from public.contacts k where k.client_id = p_client_id and k.phone = p_phone order by k.id limit 1;
    if v_contact is null then
      v_bulk := current_setting('engine.bulk', true);
      select i.contact_id, i.created into v_contact, v_new
      from public.import_contacts(p_client_id, jsonb_build_array(jsonb_build_object('phone', p_phone, 'source', 'Phone call', 'lead', true)), true) i;
      -- the import turns engine.bulk on for the rest of the transaction; the booking's own events must still fire
      perform set_config('engine.bulk', coalesce(v_bulk, ''), true);
    end if;
  end if;

  v_id := public.appointment_book(c.id, p_starts_at, v_contact, null, v_service, null, 'ai',
                                  case when v_address is not null then 'Address the caller gave: ' || v_address end);
  -- EN547 m8: a customer-address calendar's visit takes place at the caller's address, as booking_page_book sets it
  if c.location_kind = 'customer_address' and v_address is not null then
    update public.appointments a set location_text = v_address where a.id = v_id and a.client_id = p_client_id;
  end if;

  if s.contact_id is null then
    -- C335: the call and the session get the contact; contact_new true only when this call made it
    update public.calls k set contact_id = v_contact, contact_new = v_new where k.id = v_call.id and k.client_id = p_client_id;
    update public.receptionist_sessions x set contact_id = v_contact where x.id = s.id and x.client_id = p_client_id;
    -- the call on the contact's timeline, as call_record puts a call that comes with its contact
    insert into public.activities (client_id, contact_id, type, body) values (p_client_id, v_contact, 'call', jsonb_build_object('call_id', v_call.id));
  end if;
  update public.receptionist_sessions x set appointment_id = v_id where x.id = s.id and x.client_id = p_client_id;
  return v_id;
end;
$$;
revoke execute on function public.receptionist_book(bigint, uuid, int, bigint, timestamptz, bigint, text, text) from public, anon, authenticated;
grant execute on function public.receptionist_book(bigint, uuid, int, bigint, timestamptz, bigint, text, text) to service_role;
