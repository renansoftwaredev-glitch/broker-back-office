-- Task R5a-3: the Calendar page and Book from a record (spec R5a; Rulings EN368, EN372, EN373; carry C181).
--  1. Members lose the UPDATE grant on appointments.status (C181: a direct update could set a cancelled appointment back to booked over a
--     time booked again since). Every member's status change goes through appointment_status_set, which locks the person's bookings and
--     refuses that revival (BK019); notes through appointment_notes_set. The service role (Google's poll, Calendly and Cal.com, the C and R
--     text replies, the engine) keeps its table grants: each of those writes only cancels or confirms a booked or confirmed appointment
--     (never a revival), so none needs the check.
--  2. Staff (not owners or admins) book only on calendars they are on, and change only appointments of those calendars, their own, and
--     those with no calendar and no person (made before calendars); CR007 (booking) or BK022 (a change) otherwise. Owners and admins
--     reach every calendar of the client.
--  3. EN373 "Book anyway": appointment_book takes p_anyway. A member's time that the calendar does not offer is named, with its own code:
--     outside the person's hours (BK014), a closed day (BK015), sooner than the notice (BK016), further ahead than the calendar books
--     (BK017), a day at its cap (BK018). With p_anyway the member books it all the same. A time that overlaps another appointment of the
--     person is never booked (BK001 SLOT_TAKEN), nor a time that has passed (BK020). A time inside the hours between the calendar's start
--     times is booked as it is. The service role (the booking page, R5b) never books anyway and gets no reasons: only free starts, BK001.
--  4. Fix round 1 (Ruling EN387): members no longer delete or insert appointments directly (review I1, EN386 (4)); they only read them.
--     A cancelled appointment set on again emits appointment.booked, writes a timeline line and tells its person (EN386 (2)):
--     private.engine_appointment_events and private.appointment_alerts re-created from their newest bodies.
--     Staff record a past visit again with appointment_record (EN386 (1)): completed, theirs, no slot checks, no workflow, audit-logged.
-- appointment_book is re-created from its newest body (20261022200537_calendars.sql) with one parameter more, so the old one is dropped
-- first (no overload); private.appointment_for_change likewise (same signature). Grants restated.

-- ---------------------------------------------------------------- 1. the grant

revoke update (status) on public.appointments from authenticated;
-- Fix round 1, review I1: nor do members delete an appointment directly (that skipped the staff gate, appointment_cancel's locks, its
-- appointment.cancelled event and the person's alert). No app path deletes one; a contact's delete still takes its appointments (the
-- foreign key's cascade runs as the table's owner).
revoke delete on public.appointments from authenticated;
drop policy appointments_delete on public.appointments;
-- Fix round 1, Ruling EN386 (4): nor insert one (R5a-1 left the old form's columns; the form is gone, and a direct insert skipped every
-- check). Revoking the table privilege takes its column grants with it. Members now only read appointments: every write goes through
-- appointment_book, _move, _cancel, _status_set, _notes_set and _record, so the insert and update policies go too.
revoke insert on public.appointments from authenticated;
drop policy appointments_insert on public.appointments;
drop policy appointments_update on public.appointments;

-- ---------------------------------------------------------------- helpers

-- Another appointment of p_member (of the client, any calendar or none, not cancelled) overlaps [p_start, p_start + p_len], each widened by
-- the buffers: the slot engine's own "taken" test (private.calendar_slots_for), for one start.
create function private.appointment_taken(p_client_id bigint, p_member uuid, p_start timestamptz, p_len interval, p_before interval,
                                          p_after interval, p_ignore bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.appointments a
                 where a.client_id = p_client_id and a.assigned_user_id = p_member and a.status <> 'cancelled'
                   and a.id is distinct from p_ignore
                   and a.starts_at > p_start - interval '2 days' and a.starts_at < p_start + p_len + p_after + p_before
                   and a.ends_at > p_start - p_before - p_after);
$$;
revoke execute on function private.appointment_taken(bigint, uuid, timestamptz, interval, interval, interval, bigint) from public, anon, authenticated, service_role;

-- Why the calendar does not offer p_start for p_member (who is on it and free then), as the code the screen asks "Book anyway?" with:
-- BK015 a client closed day (its zone), BK016 sooner than the notice, BK017 further ahead than the calendar books, BK018 the calendar's or
-- the person's day at its cap, BK014 outside the person's hours (their schedule's weekly hours or a special date's, with the buffers);
-- null when none applies (a time between the calendar's start times).
create function private.calendar_rule_broken(c public.calendars, p_member uuid, p_start timestamptz, p_len interval) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client_tz text;
  v_tz text;
  v_schedule bigint;
  v_cap int;
  v_day date;
  v_before interval := make_interval(mins => c.buffer_before_min);
  v_after interval := make_interval(mins => c.buffer_after_min);
begin
  select k.timezone into v_client_tz from public.clients k where k.id = c.client_id;
  select s.timezone, cm.schedule_id, coalesce(cm.daily_max, c.daily_cap) into v_tz, v_schedule, v_cap
  from public.calendar_members cm join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
  where cm.client_id = c.client_id and cm.calendar_id = c.id and cm.user_id = p_member;
  if private.closed_until(c.client_id, ((p_start at time zone v_client_tz)::date + time '12:00') at time zone v_client_tz) is not null then
    return 'BK015';
  end if;
  if p_start < now() + make_interval(mins => c.min_notice_min) then
    return 'BK016';
  end if;
  if p_start > now() + make_interval(days => c.max_days_ahead) then
    return 'BK017';
  end if;
  if (c.daily_cap is not null and (select count(*) from public.appointments a
                                   where a.client_id = c.client_id and a.calendar_id = c.id and a.status <> 'cancelled'
                                     and a.starts_at > p_start - interval '2 days' and a.starts_at < p_start + interval '2 days'
                                     and (a.starts_at at time zone v_client_tz)::date = (p_start at time zone v_client_tz)::date) >= c.daily_cap)
     or (v_cap is not null and (select count(*) from public.appointments a
                                where a.client_id = c.client_id and a.calendar_id = c.id and a.assigned_user_id = p_member and a.status <> 'cancelled'
                                  and a.starts_at > p_start - interval '2 days' and a.starts_at < p_start + interval '2 days'
                                  and (a.starts_at at time zone v_tz)::date = (p_start at time zone v_tz)::date) >= v_cap) then
    return 'BK018';
  end if;
  v_day := (p_start at time zone v_tz)::date;
  if not exists (
    with ov as (
      select o.closed, o.opens, o.closes from public.availability_overrides o
      where o.client_id = c.client_id and o.schedule_id = v_schedule and v_day between o.starts_on and o.ends_on
        and (o.weekday is null or o.weekday = extract(dow from v_day)) and (not o.every_2_weeks or (v_day - o.starts_on) % 14 = 0)
    ),
    w as (
      select ov.opens, ov.closes from ov where not ov.closed and not exists (select 1 from ov x where x.closed)
      union all
      select r.opens, r.closes from public.availability_rules r
      where r.client_id = c.client_id and r.schedule_id = v_schedule and r.weekday = extract(dow from v_day) and not exists (select 1 from ov)
    )
    select 1 from w
    where p_start - v_before >= (v_day + w.opens) at time zone v_tz and p_start + p_len + v_after <= (v_day + w.closes) at time zone v_tz
  ) then
    return 'BK014';
  end if;
  return null;
end;
$$;
revoke execute on function private.calendar_rule_broken(public.calendars, uuid, timestamptz, interval) from public, anon, authenticated, service_role;

-- Whether the caller may change appointment v: the service role, an owner or admin of its client, its person, someone on its calendar,
-- or anyone on the client for one with no calendar and no person (made before calendars). Staff otherwise not (BK022).
create function private.appointment_may_change(v public.appointments) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(current_setting('role', true), '') <> 'authenticated'
      or private.is_client_admin(v.client_id)
      or v.assigned_user_id = (select auth.uid())
      or (v.calendar_id is null and v.assigned_user_id is null)
      or exists (select 1 from public.calendar_members cm
                 where cm.client_id = v.client_id and cm.calendar_id = v.calendar_id and cm.user_id = (select auth.uid()));
$$;
revoke execute on function private.appointment_may_change(public.appointments) from public, anon, authenticated, service_role;

-- An appointment of a client the caller reaches (members) or of any client (the service role), locked for the change; BK006 for any other,
-- the same as one that does not exist; BK022 when staff may not change it (appointment_may_change).
create function private.appointment_for_member(p_id bigint) returns public.appointments
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments;
begin
  select * into v from public.appointments a where a.id = p_id for update;
  if not found or (current_setting('role', true) = 'authenticated' and not private.has_client_access(v.client_id)) then
    raise exception 'appointment not found' using errcode = 'BK006';
  end if;
  if not private.appointment_may_change(v) then
    raise exception 'not an appointment this member may change' using errcode = 'BK022'; -- fix round 1 (M6): its own words, not CR007's
  end if;
  return v;
end;
$$;
revoke execute on function private.appointment_for_member(bigint) from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261022200537_calendars.sql): the same, through appointment_for_member (so staff move and cancel only
-- what they may change), and still BK006 unless it is booked or confirmed.
create or replace function private.appointment_for_change(p_id bigint) returns public.appointments
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments := private.appointment_for_member(p_id);
begin
  if v.status not in ('booked', 'confirmed') then
    raise exception 'appointment not found' using errcode = 'BK006';
  end if;
  return v;
end;
$$;
revoke execute on function private.appointment_for_change(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 2. status and notes (members)

-- Sets how an appointment went or that it is on again: booked, confirmed, completed or no_show (cancelling is appointment_cancel's, with
-- its reason). Members only; staff as appointment_may_change says. The same status changes nothing. A cancelled appointment set to any of
-- them takes its person's time again, so it is checked under the person's booking lock, as a booking is: another appointment of theirs that
-- overlaps it now (with the calendar's buffers) is BK019, and nothing changes (C181). Its cancel reason goes when it is on again. The
-- appointments triggers emit the status's event and write the timeline line, as before.
create function public.appointment_status_set(p_id bigint, p_status text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments;
  c public.calendars;
begin
  if p_status is null or p_status not in ('booked', 'confirmed', 'completed', 'no_show') then
    raise exception 'not a status this sets' using errcode = '22023';
  end if;
  v := private.appointment_for_member(p_id);
  if v.status = p_status then
    return;
  end if;
  if v.status = 'cancelled' and v.assigned_user_id is not null then
    select * into c from public.calendars k where k.client_id = v.client_id and k.id = v.calendar_id;
    perform private.booking_locks(c, array[v.assigned_user_id], v.starts_at);
    if private.appointment_taken(v.client_id, v.assigned_user_id, v.starts_at, v.ends_at - v.starts_at,
                                 make_interval(mins => coalesce(c.buffer_before_min, 0)), make_interval(mins => coalesce(c.buffer_after_min, 0)), v.id) then
      raise exception 'that time is taken now' using errcode = 'BK019';
    end if;
  end if;
  update public.appointments a
  set status = p_status, cancel_reason = case when v.status = 'cancelled' then null else a.cancel_reason end
  where a.id = p_id;
end;
$$;

-- The team's notes on an appointment (any status); empty clears them. The sensitive-number guard on notes still applies (CR020).
create function public.appointment_notes_set(p_id bigint, p_notes text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments := private.appointment_for_member(p_id);
begin
  update public.appointments a set notes = nullif(btrim(p_notes), '') where a.id = v.id;
end;
$$;

-- ---------------------------------------------------------------- 3. booking: staff calendars and Book anyway

drop function public.appointment_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, text, bigint, text);

-- Books p_starts_at on a calendar; returns the appointment's id. Members (booked_via 'staff') on a calendar of a client they reach, staff
-- only on one they are on (CR007); the service role ('booking_page' or 'ai'). The contact: p_contact of the client, or p_new {name, phone
-- (E.164), email} matched in the client by phone or email (never changed: a timeline note lists what differs) or made with source
-- 'booking'. A personal or service-menu calendar books p_member, or its first member free then (by priority); round robin and class come
-- later (BK003). Inside the locks the slot is checked again with private.calendar_slots_for. When no member is free then, a member's
-- booking is looked at again (EN373): a time that has passed is BK020; each member in turn who has no appointment overlapping it is booked
-- when the calendar's rules allow it (a time between its start times), else the first one's reason is raised (BK014 to BK018), or booked
-- with p_anyway; nobody free is BK001 'SLOT_TAKEN', and nothing is written. The title is the service's name, else the calendar's; p_deal
-- links the deal (the client's).
create function public.appointment_book(p_calendar bigint, p_starts_at timestamptz, p_contact bigint default null, p_new jsonb default null,
                                        p_service bigint default null, p_member uuid default null, p_booked_via text default 'staff',
                                        p_notes text default null, p_deal bigint default null, p_timezone text default null,
                                        p_anyway boolean default false)
returns bigint
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  c public.calendars;
  v_role text := coalesce(current_setting('role', true), '');
  v_service public.services;
  v_len interval;
  v_members uuid[];
  v_member uuid;
  v_chosen uuid;
  v_tz text;
  v_name text;
  v_phone text;
  v_email text;
  v_first text;
  v_contact bigint;
  v_match public.contacts;
  v_diff text[];
  v_id bigint;
  v_rule text;
  v_why text;
  v_anyone uuid;
begin
  select * into c from public.calendars k where k.id = p_calendar;
  if not found or not c.active or (v_role = 'authenticated' and not private.has_client_access(c.client_id)) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if (v_role = 'authenticated' and p_booked_via is distinct from 'staff')
     or (v_role <> 'authenticated' and coalesce(p_booked_via, '') not in ('staff', 'booking_page', 'ai'))
     or (v_role <> 'authenticated' and coalesce(p_anyway, false)) then
    raise exception 'not a way this app books' using errcode = '22023';
  end if;
  if v_role = 'authenticated' and not private.is_client_admin(c.client_id)
     and not exists (select 1 from public.calendar_members cm where cm.client_id = c.client_id and cm.calendar_id = c.id and cm.user_id = (select auth.uid())) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  if c.type in ('round_robin', 'class') then
    raise exception 'round robin and class bookings come later' using errcode = 'BK003';
  end if;
  if p_starts_at is null then
    raise exception 'choose a time' using errcode = 'BK001';
  end if;
  if p_timezone is not null then
    perform now() at time zone p_timezone;
  end if;

  -- the service and the length
  if c.type <> 'service_menu' then
    p_service := coalesce(p_service, c.service_id);
  end if;
  if p_service is not null then
    select * into v_service from public.services s
    where s.client_id = c.client_id and s.id = p_service and s.active and (c.type = 'service_menu' or s.id = c.service_id);
    if not found then
      raise exception 'service not offered' using errcode = 'BK008';
    end if;
  end if;
  v_len := make_interval(mins => coalesce(v_service.duration_min, c.duration_min));

  -- the contact, checked before anything is locked or written
  if (p_contact is null) = (p_new is null) then
    raise exception 'a contact, or a new one' using errcode = 'BK005';
  end if;
  if p_contact is not null then
    if not exists (select 1 from public.contacts k where k.client_id = c.client_id and k.id = p_contact) then
      raise exception 'contact not found' using errcode = 'BK005';
    end if;
  else
    if jsonb_typeof(p_new) is distinct from 'object' then
      raise exception 'a new contact is an object' using errcode = 'BK005';
    end if;
    v_name := nullif(regexp_replace(btrim(p_new ->> 'name'), '\s+', ' ', 'g'), '');
    v_phone := nullif(btrim(p_new ->> 'phone'), '');
    v_email := nullif(btrim(p_new ->> 'email'), '');
    if v_name is null or char_length(v_name) > 200 or (v_phone is null and v_email is null)
       or coalesce(v_phone ~ '^\+[1-9][0-9]{1,14}$', true) is false
       or coalesce(char_length(v_email) <= 254 and v_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$', true) is false then
      raise exception 'a name, and a phone or an email' using errcode = 'BK005';
    end if;
  end if;

  -- who: the named member, or each member in turn
  if p_member is not null then
    if not exists (select 1 from public.calendar_members cm where cm.client_id = c.client_id and cm.calendar_id = c.id and cm.user_id = p_member) then
      raise exception 'not a member of this calendar' using errcode = 'BK007';
    end if;
    v_members := array[p_member];
  else
    v_members := array(select cm.user_id from public.calendar_members cm where cm.client_id = c.client_id and cm.calendar_id = c.id
                       order by cm.priority, cm.id);
  end if;
  perform private.booking_locks(c, v_members, p_starts_at);
  foreach v_member in array v_members loop
    select s.timezone into v_tz from public.calendar_members cm join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
    where cm.client_id = c.client_id and cm.calendar_id = c.id and cm.user_id = v_member;
    if exists (select 1 from private.calendar_slots_for(c.id, p_starts_at, p_starts_at + interval '1 minute', v_tz, v_member, null, null, v_len) f
               where f.starts_at = p_starts_at and f.member = v_member) then
      v_chosen := v_member;
      exit;
    end if;
  end loop;
  -- EN373: a member's time the calendar does not offer, looked at again under the same locks
  if v_chosen is null and v_role = 'authenticated' then
    if p_starts_at <= now() then
      raise exception 'that time has passed' using errcode = 'BK020';
    end if;
    foreach v_member in array v_members loop
      continue when private.appointment_taken(c.client_id, v_member, p_starts_at, v_len, make_interval(mins => c.buffer_before_min),
                                              make_interval(mins => c.buffer_after_min), null);
      v_rule := private.calendar_rule_broken(c, v_member, p_starts_at, v_len);
      if v_rule is null then
        v_chosen := v_member;
        exit;
      end if;
      if v_why is null then
        v_why := v_rule;
        v_anyone := v_member;
      end if;
    end loop;
    if v_chosen is null and v_why is not null then
      if not coalesce(p_anyway, false) then
        raise exception 'outside what the calendar offers' using errcode = v_why;
      end if;
      v_chosen := v_anyone;
    end if;
  end if;
  if v_chosen is null then
    raise exception 'SLOT_TAKEN' using errcode = 'BK001';
  end if;

  -- the contact (EN368 #4): matched in the client by phone or email and never changed, or made
  if p_contact is not null then
    v_contact := p_contact;
  else
    select * into v_match from public.contacts k
    where k.client_id = c.client_id and ((v_phone is not null and k.phone = v_phone) or (v_email is not null and k.email_key = lower(v_email)))
    order by k.id limit 1;
    if found then
      v_contact := v_match.id;
      v_diff := array_remove(array[
        case when lower(v_name) is distinct from lower(nullif(btrim(concat_ws(' ', v_match.first_name, v_match.last_name)), '')) then format('name %s', v_name) end,
        case when v_phone is distinct from v_match.phone and v_phone is not null then format('phone %s', v_phone) end,
        case when lower(v_email) is distinct from v_match.email_key and v_email is not null then format('email %s', v_email) end], null);
      if cardinality(v_diff) > 0 then
        insert into public.activities (client_id, contact_id, type, body)
        values (c.client_id, v_contact, 'system', jsonb_build_object('text', 'Booked with details that differ: ' || array_to_string(v_diff, ', ')));
      end if;
    else
      v_first := split_part(v_name, ' ', 1);
      insert into public.contacts (client_id, first_name, last_name, phone, email, source)
      values (c.client_id, v_first, nullif(btrim(substr(v_name, char_length(v_first) + 1)), ''), v_phone, v_email, 'booking')
      returning id into v_contact;
    end if;
  end if;

  insert into public.appointments (client_id, contact_id, opportunity_id, title, starts_at, ends_at, calendar_id, assigned_user_id, service_id,
                                   location_text, notes, timezone, booked_via)
  values (c.client_id, v_contact, p_deal, coalesce(v_service.name, c.name), p_starts_at, p_starts_at + v_len, c.id, v_chosen, v_service.id,
          c.location_text, nullif(btrim(p_notes), ''), p_timezone, p_booked_via)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- 5. fix round 1: an appointment set on again (Ruling EN386 (2))

-- Re-created from its newest body (20261018184727_appointment_cancelled_late.sql). New: a cancelled appointment set on again (booked or
-- confirmed, through appointment_status_set) emits appointment.booked, so the reminder workflows start again, and its timeline says
-- "Appointment "<title>" booked again" (EN386 (2)); an appointment inserted already over (completed, no-show or cancelled: a recorded
-- past visit, EN386 (1)) emits nothing, so it starts no reminders. Every other event and line is unchanged.
create or replace function private.engine_appointment_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_words text;
begin
  if tg_op = 'INSERT' then
    if new.status in ('booked', 'confirmed') then
      perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {}}');
    end if;
    return null;
  end if;
  if new.starts_at is distinct from old.starts_at then
    perform private.engine_emit(new.client_id, 'appointment.changed', 'appointment', new.id, new.contact_id, '{"match": {}}');
  end if;
  if old.status = 'cancelled' and new.status in ('booked', 'confirmed') then
    -- fix round 2 (m4): marked again, so lead scoring (private.apply_scoring) does not count the booking twice; a trigger with no params
    -- still matches it
    perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {"again": true}}');
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (new.client_id, new.contact_id, new.opportunity_id, 'system',
            jsonb_build_object('text', format('Appointment "%s" booked again%s', new.title, case when new.status = 'confirmed' then ' and confirmed' end)),
            (select auth.uid()));
  end if;
  if new.status is distinct from old.status and new.status <> 'booked' then
    perform private.engine_emit(new.client_id, 'appointment.' || new.status, 'appointment', new.id, new.contact_id,
                                case when new.status = 'cancelled'
                                     then jsonb_build_object('match', jsonb_build_object('late', new.starts_at > now() and new.starts_at <= now() + interval '48 hours'))
                                     else '{"match": {}}'::jsonb end);
    v_words := case new.status when 'no_show' then 'no-show' else new.status end;
    if not (old.status = 'cancelled' and new.status = 'confirmed') then -- that change's one line is "booked again and confirmed" (m4)
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (new.client_id, new.contact_id, new.opportunity_id, 'system',
              jsonb_build_object('text', format('Appointment "%s" marked %s', new.title, v_words)), (select auth.uid()));
    end if;
  end if;
  return null;
end;
$$;
revoke execute on function private.engine_appointment_events() from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261015084337_lead_scoring_rule_lock.sql). New (fix round 2, m4): an appointment set on again
-- ("again" in its event) scores nothing, so a cancel and revive never adds the booking's points twice.
create or replace function private.apply_scoring() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_rule_id bigint;
  v_points int;
  v_old int;
  v_new int;
begin
  if new.kind = 'appointment.booked' and new.payload -> 'match' ->> 'again' = 'true' then
    return null;
  end if;
  select r.id, r.points into v_rule_id, v_points
  from public.scoring_rules r
  where r.client_id = new.client_id and r.event_kind = new.kind and r.enabled
  for key share;
  if not found then
    return null;
  end if;
  -- a contact deleted since scores nothing (the matcher holds the contact it found for this event)
  if not exists (select 1 from public.contacts k where k.client_id = new.client_id and k.id = new.contact_id) then
    return null;
  end if;
  -- once per event: a re-processed event finds its row and adds nothing
  insert into public.score_events (client_id, contact_id, rule_id, event_kind, points, automation_event_id)
  values (new.client_id, new.contact_id, v_rule_id, new.kind, v_points, new.id)
  on conflict (client_id, automation_event_id, event_kind) do nothing;
  if not found then
    return null;
  end if;
  -- the contact's score, made and locked first so two events never lose each other's points
  insert into public.contact_scores (client_id, contact_id) values (new.client_id, new.contact_id)
  on conflict (client_id, contact_id) do nothing;
  select s.score into v_old from public.contact_scores s where s.client_id = new.client_id and s.contact_id = new.contact_id for update;
  v_new := greatest(v_old + v_points, 0); -- never below 0 [A]
  if v_new = v_old then
    return null;
  end if;
  update public.contact_scores s set score = v_new where s.client_id = new.client_id and s.contact_id = new.contact_id;
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values (new.client_id, 'contact.score_changed', 'scoring', 'score:' || new.id, 'contact', new.contact_id, new.contact_id, '{"match": {}}')
  on conflict (client_id, source, external_id) do nothing;
  return null;
end;
$$;
revoke execute on function private.apply_scoring() from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261022200537_calendars.sql). New: an appointment set on again tells its person ("Appointment booked
-- again: ..."), unless they did it themselves.
create or replace function private.appointment_alerts() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_kind text;
  v_tz text;
  v_who text;
  v_when text;
begin
  if new.assigned_user_id is null or new.assigned_user_id is not distinct from (select auth.uid()) then
    return null;
  end if;
  if tg_op = 'INSERT' then
    v_kind := 'booked';
  elsif new.assigned_user_id is distinct from old.assigned_user_id then
    v_kind := 'booked';
  elsif old.status = 'cancelled' and new.status in ('booked', 'confirmed') then
    v_kind := 'again';
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    v_kind := 'cancelled';
  elsif new.starts_at is distinct from old.starts_at then
    v_kind := 'moved';
  else
    return null;
  end if;
  select coalesce((select s.timezone from public.calendar_members cm
                   join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
                   where cm.client_id = new.client_id and cm.calendar_id = new.calendar_id and cm.user_id = new.assigned_user_id),
                  k.timezone)
  into v_tz from public.clients k where k.id = new.client_id;
  select coalesce(nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''), k.phone, k.email, 'a contact') into v_who
  from public.contacts k where k.client_id = new.client_id and k.id = new.contact_id;
  v_when := to_char(new.starts_at at time zone v_tz, 'Dy Mon FMDD, FMHH12:MI AM');
  perform public.notification_add(new.client_id, new.assigned_user_id,
    case v_kind when 'booked' then format('New booking: %s, %s, %s', new.title, v_who, v_when)
                when 'again' then format('Appointment booked again: %s, %s, %s', new.title, v_who, v_when)
                when 'moved' then format('Appointment moved: %s, %s, now %s', new.title, v_who, v_when)
                else format('Appointment cancelled: %s, %s, %s', new.title, v_who, v_when) end,
    '/clients/' || new.client_id || '/contacts/' || new.contact_id,
    'appointment:' || new.id || ':' || v_kind || ':' || new.assigned_user_id || ':' || (extract(epoch from clock_timestamp()) * 1000000)::bigint);
  return null;
end;
$$;
revoke execute on function private.appointment_alerts() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 6. fix round 1: record a past visit (Ruling EN386 (1))

-- A visit that already happened, recorded by a member for a contact of a client they reach (the old form's ability, which Book replaced):
-- the recorder's own, status completed, no calendar, no slot checks, booked_via staff, with its deal and notes. One that has not ended is BK021
-- (book it instead); 5 to 720 minutes (22023). It starts no workflow (engine_appointment_events emits nothing for an appointment inserted
-- already over, so no reminders), writes a timeline line ("Visit recorded: "<title>", <when>") and an audit row (appointment.recorded,
-- through calendar_audit). Returns its id.
create function public.appointment_record(p_client_id bigint, p_contact bigint, p_title text, p_starts_at timestamptz, p_minutes int,
                                          p_deal bigint default null, p_notes text default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_title text := nullif(regexp_replace(btrim(p_title), '\s+', ' ', 'g'), '');
  v_tz text;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  if v_title is null or p_minutes is null or p_minutes not between 5 and 720 then
    raise exception 'a title and 5 to 720 minutes' using errcode = '22023';
  end if;
  if p_starts_at is null or p_starts_at + make_interval(mins => p_minutes) > now() then -- fix round 2 (m1): it has ended
    raise exception 'a past visit has ended' using errcode = 'BK021';
  end if;
  if not exists (select 1 from public.contacts k where k.client_id = p_client_id and k.id = p_contact) then
    raise exception 'contact not found' using errcode = 'BK005';
  end if;
  insert into public.appointments (client_id, contact_id, opportunity_id, title, starts_at, ends_at, assigned_user_id, notes, booked_via, status)
  values (p_client_id, p_contact, p_deal, v_title, p_starts_at, p_starts_at + make_interval(mins => p_minutes), (select auth.uid()),
          nullif(btrim(p_notes), ''), 'staff', 'completed')
  returning id into v_id;
  select k.timezone into v_tz from public.clients k where k.id = p_client_id;
  insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
  values (p_client_id, p_contact, p_deal, 'system',
          jsonb_build_object('text', format('Visit recorded: "%s", %s', v_title, to_char(p_starts_at at time zone v_tz, 'Dy Mon FMDD, FMHH12:MI AM'))),
          (select auth.uid()));
  perform private.calendar_audit(p_client_id, 'appointment.recorded', 'appointments', v_id, null,
                                 jsonb_build_object('title', v_title, 'starts_at', p_starts_at, 'minutes', p_minutes, 'contact_id', p_contact, 'deal_id', p_deal));
  return v_id;
end;
$$;
revoke execute on function public.appointment_record(bigint, bigint, text, timestamptz, integer, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.appointment_record(bigint, bigint, text, timestamptz, integer, bigint, text) to authenticated;

-- ---------------------------------------------------------------- grants

revoke execute on function public.appointment_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, text, bigint, text, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.appointment_status_set(bigint, text) from public, anon, authenticated, service_role;
revoke execute on function public.appointment_notes_set(bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.appointment_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, text, bigint, text, boolean) to authenticated, service_role;
grant execute on function public.appointment_status_set(bigint, text) to authenticated;
grant execute on function public.appointment_notes_set(bigint, text) to authenticated;
