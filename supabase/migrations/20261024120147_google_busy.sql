-- Task R5b-1: Google busy times block booking slots (spec R5 amendment 1, Ruling EN368; GHL-PARITY D20; Ruling EN389).
-- Google is connected per client (connections, one row per client and provider, the refresh token in Vault as conn_google_<client id>).
-- That one connection asks Google which times are busy for each person who takes bookings: the connected account's own calendar, and a
-- colleague's calendar the account may see (their address in the app is their calendar's id). Busy or free only: no title, guest or
-- description is ever stored.
--  1. public.calendar_busy: one row per person of a client: their busy ranges (a tstzmultirange), whether Google showed their calendar at
--     all (seen) and when it last answered (fetched_at). Members read their client's rows; only the service role writes them, through
--     engine_busy_save (the engine's poll every 5 minutes, and a fresh read of the person's day just before a booking).
--  2. private.google_busy_on(client): busy ranges count only while the client's Google connection is connected with the busy scope. A
--     revoked or failing token (status invalid) or a connection without the scope leaves booking times on in-app availability only.
--  3. The slot engine, private.calendar_slots_for (re-created from its newest body, 20261022200537_calendars.sql), takes a person's busy
--     ranges like their appointments, widened by the calendar's buffers. A day whose every start left is busy reads "Busy in Google
--     Calendar" for members; anyone else (the booking page) reads "Fully booked". appointment_book (from its newest body,
--     20261024031503_calendar_page.sql, same signature) re-checks through the engine; a member's second pass (EN373) never books a busy time,
--     anyway or not (BK023). appointment_move (from its newest body, 20261022200537, fix round 1 m5) re-checks through the engine and gives a
--     member BK023 when Google's busy time is all that stands in the way. The service role gets BK001 as before.
--  4. public.engine_busy_people / engine_busy_save (service role): who to ask Google about and the window; the answer saved.
--  5. A broken connection (private.google_busy_broken): a Health problem "google_busy:<client>" (private.health_check re-created from its
--     newest body, 20261024010300_business_audit_worker.sql) and one email a day [A] to the client's owners (engine_busy_alerts_due,
--     engine_busy_alert_sent; sent by the engine through the agency's alert client, as the "Workflow failing" email).
-- Grants restated for every function made or re-created here; no overloads.

-- ---------------------------------------------------------------- 1. the busy ranges

create table public.calendar_busy (
  client_id bigint not null references public.clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  busy tstzmultirange not null default '{}',
  seen boolean not null default false, -- Google answered for this person's calendar (else it cannot see it: "not connected")
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, user_id)
);
create index calendar_busy_user_id_idx on public.calendar_busy (user_id);
create trigger set_updated_at before update on public.calendar_busy for each row execute function private.set_updated_at();
comment on table public.calendar_busy is
  'Busy ranges from each person''s Google Calendar (Task R5b-1): busy or free only. Written only by the service role (engine_busy_save).';

alter table public.calendar_busy enable row level security;
revoke all on public.calendar_busy from anon, authenticated, service_role;
grant select on public.calendar_busy to authenticated;
grant select, insert, update, delete on public.calendar_busy to service_role;
create policy calendar_busy_select on public.calendar_busy for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- 2. when they count

-- Fix round 2, R2: the client's own switch, Settings → Calendars → Preferences, "Block busy times from Google" (default on). Owners and
-- admins change it through clients' update policy; a reconnect where the person unticks busy times on Google's page turns it off
-- (engine_busy_switch_off). Off: no busy times are read or count, and no Health problem or email is raised for them.
alter table public.clients add column calendar_google_busy boolean not null default true;
comment on column public.clients.calendar_google_busy is
  'Busy times from Google Calendar keep booking times free of them (Task R5b-1 fix round 2). Off: in-app hours only, no reads, no alerts.';

-- The client's switch is on and its Google connection is on with the busy scope (src/lib/connectors/google/spec.ts GOOGLE_SCOPES.busy).
create function private.google_busy_on(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.connections k
                 join public.clients c on c.id = k.client_id
                 where k.client_id = p_client_id and k.provider = 'google' and k.status = 'connected' and c.calendar_google_busy
                   and k.scopes @> array['https://www.googleapis.com/auth/calendar.events.freebusy']);
$$;
revoke execute on function private.google_busy_on(bigint) from public, anon, authenticated, service_role;

-- p_member's busy time in Google overlaps p_start for p_len, both widened by the calendar's buffers (the slot engine's own test, inlined
-- there for speed), while the client's busy times count.
create function private.google_busy_at(c public.calendars, p_member uuid, p_start timestamptz, p_len interval) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.google_busy_on(c.client_id) and exists (
    select 1 from public.calendar_busy b
    where b.client_id = c.client_id and b.user_id = p_member
      and b.busy && tstzrange(p_start - make_interval(mins => c.buffer_before_min + c.buffer_after_min),
                              p_start + p_len + make_interval(mins => c.buffer_before_min + c.buffer_after_min), '()'));
$$;
revoke execute on function private.google_busy_at(public.calendars, uuid, timestamptz, interval) from public, anon, authenticated, service_role;

-- The clients whose busy times stopped, while the client is not in Deleted, not a demo agency's, and takes bookings (a calendar that is on
-- has someone on it): Google stopped a connection that had the busy scope (status invalid: a revoked or expired refresh token, an admin's
-- block), or Google refused the busy permission itself and the engine took it away (carry 8b: still connected, the scope gone) after it
-- had saved busy times for the client (fix round 1, m1: calendar_busy rows outlive only that; a connection never given the scope has none,
-- and a disconnect or another account deletes them).
create function private.google_busy_broken() returns table (client_id bigint)
language sql stable security definer set search_path = ''
as $$
  select k.client_id
  from public.connections k
  join public.clients c on c.id = k.client_id
  join public.agencies a on a.id = c.agency_id
  where k.provider = 'google' and c.calendar_google_busy -- fix round 2, R2: the client's switch off raises nothing
    -- fix round 2, R2: still open when it gets worse (the permission taken away, then the token revoked: invalid without the scope)
    and ((k.status = 'invalid' and (k.scopes @> array['https://www.googleapis.com/auth/calendar.events.freebusy']
                                    or exists (select 1 from public.calendar_busy b where b.client_id = k.client_id)))
         or (k.status = 'connected' and not k.scopes @> array['https://www.googleapis.com/auth/calendar.events.freebusy']
             and exists (select 1 from public.calendar_busy b where b.client_id = k.client_id)))
    and c.deleted_at is null and not a.is_demo
    and exists (select 1 from public.calendars cal join public.calendar_members cm on cm.client_id = cal.client_id and cm.calendar_id = cal.id
                where cal.client_id = k.client_id and cal.active);
$$;
revoke execute on function private.google_busy_broken() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 3. the slot engine and booking

-- Re-created from its newest body (20261022200537_calendars.sql); new: the person's busy times in Google (above) block starts like their
-- appointments, and the reason "Busy in Google Calendar" (members only) when every start left that day is busy.
create or replace function private.calendar_slots_for(p_calendar bigint, p_from timestamptz, p_to timestamptz, p_tz text, p_member uuid default null,
                                           p_service bigint default null, p_ignore bigint default null, p_len interval default null)
returns table (day date, starts_at timestamptz, member uuid, reason text)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  c public.calendars;
  v_client_tz text;
  v_len interval;
  v_before interval;
  v_after interval;
  v_step interval;
  v_earliest timestamptz;
  v_latest timestamptz;
  v_first date; -- the asked days, in p_tz
  v_last date;
  v_days_from timestamptz; -- their start and end: starts are found for whole asked days, so a day's reason counts the starts before p_from
  v_days_to timestamptz;
  v_busy boolean; -- Task R5b-1: the client's Google busy times count (its connection is on, with the busy scope)
begin
  -- review n1: 62 local days across an autumn change are 62 days and an hour
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '62 days 1 hour' then
    raise exception 'choose a range of 62 days or fewer' using errcode = 'BK004';
  end if;
  perform now() at time zone p_tz; -- an unknown zone stops here (22023)
  v_first := (p_from at time zone p_tz)::date;
  v_last := ((p_to - interval '1 microsecond') at time zone p_tz)::date;
  v_days_from := v_first::timestamp at time zone p_tz;
  v_days_to := (v_last + 1)::timestamp at time zone p_tz;
  select * into c from public.calendars k where k.id = p_calendar;
  if not found or not c.active or (current_setting('role', true) = 'authenticated' and not private.has_client_access(c.client_id)) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if p_len is not null then
    v_len := p_len; -- review I1: the appointment's own length, never what its service says today
  else
    if c.type <> 'service_menu' then
      p_service := coalesce(p_service, c.service_id);
    end if;
    v_len := make_interval(mins => c.duration_min);
    if p_service is not null then
      select make_interval(mins => s.duration_min) into v_len from public.services s
      where s.client_id = c.client_id and s.id = p_service and s.active and (c.type = 'service_menu' or s.id = c.service_id);
      if not found then
        raise exception 'service not offered' using errcode = 'BK008';
      end if;
    end if;
  end if;
  select k.timezone into v_client_tz from public.clients k where k.id = c.client_id;
  v_busy := private.google_busy_on(c.client_id);
  v_before := make_interval(mins => c.buffer_before_min);
  v_after := make_interval(mins => c.buffer_after_min);
  v_step := make_interval(mins => c.slot_interval_min);
  v_earliest := now() + make_interval(mins => c.min_notice_min);
  v_latest := now() + make_interval(days => c.max_days_ahead);

  return query
  with m as (
    select cm.user_id, cm.schedule_id, s.timezone as tz, coalesce(cm.daily_max, c.daily_cap) as cap
    from public.calendar_members cm
    join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
    where cm.client_id = c.client_id and cm.calendar_id = c.id and (p_member is null or cm.user_id = p_member)
  ),
  md as (
    select m.*, g::date as local_day
    from m cross join generate_series(((v_days_from at time zone m.tz)::date - 1)::timestamp, ((v_days_to at time zone m.tz)::date + 1)::timestamp, interval '1 day') g
  ),
  ov as (
    select md.user_id, md.local_day, o.closed, o.opens, o.closes
    from md join public.availability_overrides o
      on o.client_id = c.client_id and o.schedule_id = md.schedule_id
     and md.local_day between o.starts_on and o.ends_on
     and (o.weekday is null or o.weekday = extract(dow from md.local_day))
     and (not o.every_2_weeks or (md.local_day - o.starts_on) % 14 = 0)
  ),
  closed_days as (
    select g::date as cday
    from generate_series(((v_days_from at time zone v_client_tz)::date - 2)::timestamp, ((v_days_to at time zone v_client_tz)::date + 2)::timestamp, interval '1 day') g
    where private.closed_until(c.client_id, (g::date + time '12:00') at time zone v_client_tz) is not null
  ),
  w as (
    select md.user_id, md.tz, md.cap, (md.local_day + ov.opens) at time zone md.tz as w_start, (md.local_day + ov.closes) at time zone md.tz as w_end
    from md join ov on ov.user_id = md.user_id and ov.local_day = md.local_day
    where not ov.closed and not exists (select 1 from ov x where x.user_id = md.user_id and x.local_day = md.local_day and x.closed)
    union all
    select md.user_id, md.tz, md.cap, (md.local_day + r.opens) at time zone md.tz, (md.local_day + r.closes) at time zone md.tz
    from md join public.availability_rules r
      on r.client_id = c.client_id and r.schedule_id = md.schedule_id and r.weekday = extract(dow from md.local_day)
    where not exists (select 1 from ov x where x.user_id = md.user_id and x.local_day = md.local_day)
  ),
  cand as (
    select w.user_id, w.tz, w.cap, g as s
    from w cross join generate_series(w.w_start, w.w_end, v_step) g
    where (w.w_start at time zone v_client_tz)::date not in (select cday from closed_days)
      and g - v_before >= w.w_start and g + v_len + v_after <= w.w_end
      and g >= v_days_from and g < v_days_to
  ),
  member_days as materialized ( -- once, not once per start
    select a.assigned_user_id as user_id, (a.starts_at at time zone m.tz)::date as local_day, count(*) as n
    from public.appointments a join m on m.user_id = a.assigned_user_id
    where a.client_id = c.client_id and a.calendar_id = c.id and a.status <> 'cancelled' and a.id is distinct from p_ignore
      and a.starts_at >= v_days_from - interval '2 days' and a.starts_at < v_days_to + interval '2 days'
    group by 1, 2
  ),
  calendar_days as materialized ( -- once, not once per start
    select (a.starts_at at time zone v_client_tz)::date as cday, count(*) as n
    from public.appointments a
    where a.client_id = c.client_id and a.calendar_id = c.id and a.status <> 'cancelled' and a.id is distinct from p_ignore
      and a.starts_at >= v_days_from - interval '2 days' and a.starts_at < v_days_to + interval '2 days'
    group by 1
  ),
  flagged as (
    select x.user_id, x.s, (x.s at time zone p_tz)::date as asked_day,
           x.s >= p_from and x.s < p_to as asked,
           x.s < v_earliest as too_soon,
           x.s > v_latest as too_far,
           exists (select 1 from public.appointments a
                   where a.client_id = c.client_id and a.assigned_user_id = x.user_id and a.status <> 'cancelled'
                     and a.id is distinct from p_ignore
                     and a.starts_at > x.s - interval '2 days' and a.starts_at < x.s + v_len + v_after + v_before
                     and a.ends_at > x.s - v_before - v_after) as taken,
           -- Task R5b-1: the person's busy times in Google, widened by the buffers exactly as an appointment is (private.google_busy_at)
           v_busy and exists (select 1 from public.calendar_busy b
                              where b.client_id = c.client_id and b.user_id = x.user_id
                                and b.busy && tstzrange(x.s - v_before - v_after, x.s + v_len + v_after + v_before, '()')) as busy,
           (x.cap is not null and coalesce((select d.n from member_days d where d.user_id = x.user_id and d.local_day = (x.s at time zone x.tz)::date), 0) >= x.cap)
           or (c.daily_cap is not null and coalesce((select d.n from calendar_days d where d.cday = (x.s at time zone v_client_tz)::date), 0) >= c.daily_cap) as capped
    from cand x
  ),
  asked as (
    select g::date as asked_day
    from generate_series(v_first::timestamp, v_last::timestamp, interval '1 day') g
  ),
  per_day as (
    select a.asked_day,
           count(f.s) as n,
           count(f.s) filter (where f.asked and not (f.too_soon or f.too_far or f.taken or f.capped or f.busy)) as free,
           bool_and(f.too_soon or f.s < p_from) as all_soon, -- a start before the asked time counts as too soon (review m3)
           bool_and(f.too_far or f.s >= p_to) as all_far,
           -- every start left (asked, not too soon or late, the day not at its cap) is busy in Google
           bool_and(f.busy) filter (where f.asked and not (f.too_soon or f.too_far or f.capped)) as all_busy
    from asked a left join flagged f on f.asked_day = a.asked_day
    group by a.asked_day
  )
  select f.asked_day, f.s, f.user_id, null::text
  from flagged f
  where f.asked and not (f.too_soon or f.too_far or f.taken or f.capped or f.busy)
  union all
  select p.asked_day, null::timestamptz, null::uuid,
         case
           when (p.asked_day + 1)::timestamp at time zone p_tz <= now() then 'Past'
           when p.asked_day::timestamp at time zone p_tz > v_latest then 'Past the booking window'
           when private.closed_until(c.client_id, (p.asked_day + time '12:00') at time zone v_client_tz) is not null then 'Closed'
           when p.n = 0 then 'Off this day'
           when p.all_soon then 'Too soon to book'
           when p.all_far then 'Past the booking window'
           -- members see why; anyone else (the booking page) never reads that the person's own calendar holds the time
           when p.all_busy then case when current_setting('role', true) = 'authenticated' then 'Busy in Google Calendar' else 'Fully booked' end
           else 'Fully booked'
         end
  from per_day p
  where p.free = 0
  order by 1, 2, 3;
end;
$$;
revoke execute on function private.calendar_slots_for(bigint, timestamptz, timestamptz, text, uuid, bigint, bigint, interval) from public, anon, authenticated, service_role;
grant execute on function private.calendar_slots_for(bigint, timestamptz, timestamptz, text, uuid, bigint, bigint, interval) to authenticated, service_role;

-- Re-created from its newest body (20261024031503_calendar_page.sql), same signature; new: in a member's second pass (EN373) a person whose
-- Google Calendar holds the time is skipped like one with an appointment then, and when that is all that stands in the way, BK023 (never
-- booked anyway: the person is busy). The first pass (calendar_slots_for) already leaves busy times out, so the service role gets BK001.
create or replace function public.appointment_book(p_calendar bigint, p_starts_at timestamptz, p_contact bigint default null, p_new jsonb default null,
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
  v_busy boolean := false;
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
      -- Task R5b-1: a time busy in the person's Google Calendar is never booked, anyway or not (BK023)
      if private.google_busy_at(c, v_member, p_starts_at, v_len) then
        v_busy := true;
        continue;
      end if;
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
    if v_chosen is null and v_why is null and v_busy then
      raise exception 'busy in Google Calendar' using errcode = 'BK023';
    end if;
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
revoke execute on function public.appointment_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, text, bigint, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.appointment_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, text, bigint, text, boolean) to authenticated, service_role;

-- Fix round 1, m5: re-created from its newest body (20261022200537_calendars.sql), same signature; new: a member's move onto a time busy in
-- the person's Google Calendar, when no appointment overlaps it and no calendar rule is broken, is BK023 (as Book says), not BK001. The
-- service role still gets BK001.
create or replace function public.appointment_move(p_id bigint, p_starts_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v public.appointments := private.appointment_for_change(p_id);
  c public.calendars;
  v_tz text;
begin
  if p_starts_at is null then
    raise exception 'choose a time' using errcode = 'BK001';
  end if;
  if v.calendar_id is not null and v.assigned_user_id is not null then
    select * into c from public.calendars k where k.id = v.calendar_id;
    perform private.booking_locks(c, array[v.assigned_user_id], p_starts_at);
    select s.timezone into v_tz from public.calendar_members cm join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
    where cm.client_id = c.client_id and cm.calendar_id = c.id and cm.user_id = v.assigned_user_id;
    if v_tz is null then
      raise exception 'no longer a member of this calendar' using errcode = 'BK007'; -- review n5: the person left the calendar
    end if;
    if not exists (select 1 from private.calendar_slots_for(c.id, p_starts_at, p_starts_at + interval '1 minute', v_tz, v.assigned_user_id,
                                                                null, p_id, v.ends_at - v.starts_at) f
                      where f.starts_at = p_starts_at and f.member = v.assigned_user_id) then
      -- fix round 1, m5: a member moving onto a time busy in the person's Google Calendar, with nothing else in the way, is told so
      if current_setting('role', true) = 'authenticated'
         and private.google_busy_at(c, v.assigned_user_id, p_starts_at, v.ends_at - v.starts_at)
         and not private.appointment_taken(c.client_id, v.assigned_user_id, p_starts_at, v.ends_at - v.starts_at,
                                           make_interval(mins => c.buffer_before_min), make_interval(mins => c.buffer_after_min), p_id)
         and private.calendar_rule_broken(c, v.assigned_user_id, p_starts_at, v.ends_at - v.starts_at) is null then
        raise exception 'busy in Google Calendar' using errcode = 'BK023';
      end if;
      raise exception 'SLOT_TAKEN' using errcode = 'BK001';
    end if;
  end if;
  update public.appointments a set starts_at = p_starts_at, ends_at = p_starts_at + (v.ends_at - v.starts_at) where a.id = p_id;
end;
$$;
revoke execute on function public.appointment_move(bigint, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.appointment_move(bigint, timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------------- 4. the refresh (service role)

-- Whom the client's Google connection asks about: everyone on a calendar that is on (p_calendar: on that one only) and, for the whole
-- client, everyone with hours of their own (My availability shows their status), by their address in the app; and the window in days:
-- the longest max_days_ahead of the client's calendars that are on, plus one day (fix round 1, m2: a start on the last day still has its
-- length and buffers inside it), 2 to 366. Nobody while busy times do not count. The caller asks Google for 50 calendars at most per
-- request (Google's limit) and at most 62 days per request (busy.ts).
create function public.engine_busy_people(p_client_id bigint, p_calendar bigint default null)
returns table (user_id uuid, email text, days int)
language sql stable security definer set search_path = ''
as $$
  with people as (
    select cm.user_id from public.calendar_members cm join public.calendars k on k.client_id = cm.client_id and k.id = cm.calendar_id
    where cm.client_id = p_client_id and k.active and (p_calendar is null or k.id = p_calendar)
    union
    select s.owner_user_id from public.availability_schedules s
    where s.client_id = p_client_id and s.owner_user_id is not null and p_calendar is null
  )
  select p.user_id, lower(u.email)::text,
         (coalesce((select max(k.max_days_ahead) from public.calendars k where k.client_id = p_client_id and k.active), 1) + 1)::int
  from people p join auth.users u on u.id = p.user_id
  where u.email is not null and private.google_busy_on(p_client_id)
    -- fix round 2, R1: only someone who still reaches the client (an owner or admin of its agency, or staff assigned to it)
    and p_client_id in (select private.client_ids_of(p.user_id))
  order by 2;
$$;
revoke execute on function public.engine_busy_people(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.engine_busy_people(bigint, bigint) to service_role;

-- What Google answered for [p_from, p_to): p_people [{user_id, seen, busy: [{s, e}]}]. Each person's ranges inside the window are
-- replaced by the answer (clipped to the window; ranges outside it are kept, so a booking's fresh read of one day keeps the rest); a
-- person Google did not show (seen false) keeps nothing inside it. Ranges that ended more than a day ago go. Someone who is not one of
-- the client's people (on one of its calendars, or with hours of their own there), or who no longer reaches the client (fix round 2, R1),
-- is skipped. Returns how many people were saved.
create function public.engine_busy_save(p_client_id bigint, p_from timestamptz, p_to timestamptz, p_people jsonb) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  e jsonb;
  v_user uuid;
  v_window tstzrange;
  v_fresh tstzmultirange;
  v_n int := 0;
begin
  if jsonb_typeof(p_people) is distinct from 'array' or p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '63 days' then
    raise exception 'a window of 63 days or fewer and a list of people' using errcode = '22023';
  end if;
  v_window := tstzrange(p_from, p_to);
  for e in select x from jsonb_array_elements(p_people) x loop
    v_user := (e ->> 'user_id')::uuid;
    continue when v_user is null or not (
      exists (select 1 from public.calendar_members cm where cm.client_id = p_client_id and cm.user_id = v_user)
      or exists (select 1 from public.availability_schedules s where s.client_id = p_client_id and s.owner_user_id = v_user))
      or not p_client_id in (select private.client_ids_of(v_user)); -- fix round 2, R1: and who still reaches the client
    v_fresh := '{}';
    if coalesce((e ->> 'seen')::boolean, false) and jsonb_typeof(e -> 'busy') = 'array' then
      select coalesce(range_agg(tstzrange((b ->> 's')::timestamptz, (b ->> 'e')::timestamptz) * v_window), '{}') into v_fresh
      from jsonb_array_elements(e -> 'busy') b
      where (b ->> 's')::timestamptz < (b ->> 'e')::timestamptz;
    end if;
    insert into public.calendar_busy as k (client_id, user_id, busy, seen, fetched_at)
    values (p_client_id, v_user, v_fresh, coalesce((e ->> 'seen')::boolean, false), now())
    on conflict (client_id, user_id) do update
      set busy = ((k.busy - tstzmultirange(v_window)) + excluded.busy) * tstzmultirange(tstzrange(now() - interval '1 day', null)),
          seen = excluded.seen,
          fetched_at = now();
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.engine_busy_save(bigint, timestamptz, timestamptz, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.engine_busy_save(bigint, timestamptz, timestamptz, jsonb) to service_role;

-- Fix round 2, R2: the Google callback's call when the person was asked for busy times and unticked them: the client's switch goes off, so
-- nothing is read, raised or emailed until an owner or admin turns it on again. True when it was on.
create function public.engine_busy_switch_off(p_client_id bigint) returns boolean
language sql security definer set search_path = ''
as $$
  with off as (update public.clients c set calendar_google_busy = false where c.id = p_client_id and c.calendar_google_busy returning 1)
  select exists (select 1 from off);
$$;
revoke execute on function public.engine_busy_switch_off(bigint) from public, anon, authenticated, service_role;
grant execute on function public.engine_busy_switch_off(bigint) to service_role;

-- ---------------------------------------------------------------- 5. a broken connection: one email a day, and Health

-- The day (the client's zone) each client's owners were last told its busy times stopped.
create table private.busy_alerts (
  client_id bigint primary key references public.clients (id) on delete cascade,
  alerted_on date not null
);
revoke all on private.busy_alerts from public, anon, authenticated, service_role;

-- The clients to tell today (google_busy_broken, not told yet today in the client's zone), with the agency's alert client (whose email
-- account sends it, as the "Workflow failing" email does) and the agency's owners. None without an alert client that can send email.
create function public.engine_busy_alerts_due() returns table (client_id bigint, alert_client_id bigint, owners uuid[])
language sql stable security definer set search_path = ''
as $$
  select c.id, a.alert_client_id,
         array(select m.user_id from public.agency_members m where m.agency_id = a.id and m.role = 'owner' order by m.user_id)
  from private.google_busy_broken() b
  join public.clients c on c.id = b.client_id
  join public.agencies a on a.id = c.agency_id
  join public.messaging_settings s on s.client_id = a.alert_client_id and s.email_provider is not null
  join public.clients ac on ac.id = a.alert_client_id and ac.deleted_at is null
  where not exists (select 1 from private.busy_alerts t where t.client_id = c.id and t.alerted_on >= (now() at time zone c.timezone)::date)
  order by c.id
  limit 100;
$$;
revoke execute on function public.engine_busy_alerts_due() from public, anon, authenticated, service_role;
grant execute on function public.engine_busy_alerts_due() to service_role;

-- Claims today's email for the client: true for one caller a day (two overlapping ticks send it once; a failure after the claim loses that
-- day's email, and Health still shows the problem).
create function public.engine_busy_alert_sent(p_client_id bigint) returns boolean
language sql security definer set search_path = ''
as $$
  with today as (select (now() at time zone c.timezone)::date as d from public.clients c where c.id = p_client_id and c.deleted_at is null),
  claimed as (
    insert into private.busy_alerts as t (client_id, alerted_on) select p_client_id, today.d from today
    on conflict (client_id) do update set alerted_on = excluded.alerted_on where t.alerted_on < excluded.alerted_on
    returning 1
  )
  select exists (select 1 from claimed);
$$;
revoke execute on function public.engine_busy_alert_sent(bigint) from public, anon, authenticated, service_role;
grant execute on function public.engine_busy_alert_sent(bigint) to service_role;

-- ---------------------------------------------------------------- 6. saved busy times never outlive their source (fix round 1, m4)

-- A client's busy times go when its Google connection goes (Disconnect, the client's purge) or another Google account is connected in its
-- place (account_ref changes); a person's go when they leave the client (their assignment or their agency membership is removed). Definer
-- triggers: the rows are the service role's, whoever removes the connection, the assignment or the member.
create function private.google_busy_forget_connection() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.provider = 'google' and (tg_op = 'DELETE' or old.account_ref is distinct from new.account_ref) then
    delete from public.calendar_busy b where b.client_id = old.client_id;
  end if;
  return null;
end;
$$;
revoke execute on function private.google_busy_forget_connection() from public, anon, authenticated, service_role;
create trigger google_busy_forget after delete or update of account_ref on public.connections
  for each row execute function private.google_busy_forget_connection();

create function private.google_busy_forget_person() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'client_assignments' then
    delete from public.calendar_busy b where b.client_id = old.client_id and b.user_id = old.user_id;
  else
    delete from public.calendar_busy b
    where b.user_id = old.user_id and b.client_id in (select c.id from public.clients c where c.agency_id = old.agency_id);
  end if;
  return null;
end;
$$;
revoke execute on function private.google_busy_forget_person() from public, anon, authenticated, service_role;
create trigger google_busy_forget after delete on public.client_assignments
  for each row execute function private.google_busy_forget_person();
create trigger google_busy_forget after delete on public.agency_members
  for each row execute function private.google_busy_forget_person();

-- Re-created from its newest body (20261024010300_business_audit_worker.sql); new: the "google_busy:<client>" problem.
create or replace function private.health_check() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_found record;
  v_id bigint;
  v_alerted timestamptz;
  v_keys text[] := '{}';
  v_to record;
begin
  perform pg_advisory_xact_lock(hashtextextended('health_check', 0));
  -- C165: the first check that sees a job notes when; a job that is gone loses its row
  insert into private.cron_jobs_seen (jobid) select j.jobid from cron.job j on conflict (jobid) do nothing;
  delete from private.cron_jobs_seen s where not exists (select 1 from cron.job j where j.jobid = s.jobid);
  -- review N3: a client's streak outlives nothing: once the client is gone or its Twilio, Resend or Authorize.net connection was removed,
  -- the row goes (and with it any problem it held, resolved below)
  delete from private.webhook_health w
  where w.provider in ('twilio', 'resend', 'authorize_net') and w.account <> 'app'
    and not exists (select 1 from public.connections c where c.client_id::text = w.account and c.provider = w.provider);
  for v_found in
    with jobs as (
      select j.jobname, j.schedule, private.cron_interval(j.schedule) as every,
             (select d.status from cron.job_run_details d where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
              order by d.start_time desc limit 1) as last_status,
             (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid) as last_start,
             (select s.first_seen from private.cron_jobs_seen s where s.jobid = j.jobid) as first_seen
      from cron.job j
      where j.active and j.jobname <> 'health-check'
    ),
    -- a job with no run in pg_cron's history (kept 7 days) is late only once the health check itself has been running that long, and
    -- (C165) the job itself was first seen that long ago, so a job scheduled minutes ago is not late before its first run
    watching as (
      select min(d.start_time) as since from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'health-check'
    )
    select 'cron_failed:' || jobs.jobname as key,
           format('The scheduled job %s failed the last time it ran.', jobs.jobname) as words,
           'Read its error in Supabase (SQL editor, the query in docs/go-live.md section 11, step (b)) and fix what it names. ' ||
           'This clears by itself after the job next succeeds.' as todo
    from jobs where jobs.last_status = 'failed'
    union all
    select 'cron_late:' || jobs.jobname,
           format('The scheduled job %s has not run for more than twice its schedule (%s).', jobs.jobname, jobs.schedule),
           'In Supabase, SQL editor, check the job is listed and active (docs/go-live.md section 11, step (b)). If every job is late, ' ||
           'pg_cron has stopped: restart the project (Settings, General, Restart project) and ask for help if it stays late.'
    from jobs, watching
    where jobs.every is not null and coalesce(jobs.last_start, watching.since) < now() - 2 * jobs.every
      and coalesce(jobs.last_start, jobs.first_seen) < now() - 2 * jobs.every
    union all
    select 'webhook_failing:' || w.provider || '.' || w.account,
           case
             when w.account = 'app' then format('%s webhooks failed inside the app %s times in a row.',
                                                case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end, w.failures_in_row)
             when w.provider = 'stripe' then format('Stripe webhooks for %s failed their signature check %s times in a row.',
                                                    case w.account when 'connect' then 'connected accounts' else 'Trifecta''s own account' end, w.failures_in_row)
             else format('%s webhooks for %s failed their signature check %s times in a row.',
                         case w.provider when 'authorize_net' then 'Authorize.net' else initcap(w.provider) end,
                         coalesce((select left(c.name, 80) from public.clients c where c.id::text = w.account), 'a client'), w.failures_in_row)
           end,
           case
             when w.account = 'app' then 'Read Errors below for this provider''s webhook address and fix what fails. This clears after one delivery goes through.'
             when w.provider = 'stripe' then
               'In Stripe, Developers, Webhooks, open this destination. If its recent deliveries failed, its signing secret does not match ' ||
               'STRIPE_WEBHOOK_SECRET (Trifecta''s account) or STRIPE_CONNECT_WEBHOOK_SECRET (connected accounts) in Vercel: copy it again ' ||
               '(docs/go-live.md section 11, step (d)) and redeploy. If Stripe shows them delivered, these posts did not come from Stripe: nothing to do.'
             when w.provider = 'twilio' then
               'The Auth Token the app holds for this client no longer matches its Twilio account (it was probably changed in Twilio). ' ||
               'Open the client, Settings, Connections, the Twilio card, and connect again with the current Auth Token. This clears after one delivery goes through.'
             when w.provider = 'authorize_net' then
               'In the client''s Authorize.net account, Account, Webhooks, look at the recent deliveries. If they failed, the Signature Key the app ' ||
               'holds no longer matches (a new one was probably made in Authorize.net): open the client, Settings, Connections, the Authorize.net card, ' ||
               'and connect again with the current keys. If Authorize.net shows them delivered, these posts did not come from Authorize.net: nothing to do. ' ||
               'This clears after one delivery goes through.'
             else
               'Open the client, Settings, Connections, the Resend card, and connect again: the app sets up the webhook and its secret itself. ' ||
               'This clears after one delivery goes through.'
           end
    from private.webhook_health w where w.failures_in_row >= 5
    union all
    select 'engine_behind',
           'The automation engine is behind: workflow steps due more than 10 minutes ago have not run.',
           'Check the engine-tick job and that POST /api/engine answers 200 in Vercel''s logs (docs/go-live.md section 9, step 10). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'engine_url')
      and exists (
        select 1 from public.enrollments e join public.workflows w on w.id = e.workflow_id
        where e.status = 'active' and e.next_run_at < now() - interval '10 minutes'
          and (e.locked_until is null or e.locked_until < now()) and e.pause_pending is null and (w.enabled or e.test)
          and not exists (select 1 from public.clients c where c.id = e.client_id and c.deleted_at is not null)
          and not exists (select 1 from public.messaging_settings s where s.client_id = e.client_id and s.paused_reason is not null))
    union all
    -- Task C164 (C151): a file due for removal (no vault document has its path) that has waited more than 3 days [A]
    select 'vault_removals_behind',
           'Vault files waiting to leave Storage have waited more than 3 days.',
           'Check that the vault-dispose job succeeds and POST /api/vault/dispose answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'If it does and says "Removal failed", Storage refuses the removals: ask for help. This clears by itself once they are removed.'
    where exists (
      select 1 from private.vault_removals r
      where r.created_at < now() - interval '3 days'
        and not exists (select 1 from public.vault_documents d where d.storage_path = r.storage_path))
    union all
    -- Audit Task 7: audit checks queued and untouched for more than 10 minutes [A], once the audit worker's address is in Vault. A demo
    -- agency's checks and a client's in Deleted are never claimed, so they never count.
    select 'audit_behind',
           'The audit worker is behind: audit checks queued more than 10 minutes ago have not run.',
           'Check the audit-worker job and that POST /api/audit-worker answers 200 in Vercel''s logs (docs/go-live.md section 3). ' ||
           'A 401 means WORKER_SECRET and the Vault secret worker_secret differ.'
    where exists (select 1 from vault.secrets s where s.name = 'audit_worker_url')
      and exists (
        select 1 from public.business_audit_checks k join public.clients c on c.id = k.client_id join public.agencies g on g.id = c.agency_id
        where k.status = 'queued' and k.updated_at < now() - interval '10 minutes' and c.deleted_at is null and not g.is_demo)
    union all
    -- Task R5b-1: a client's Google connection that blocked busy times stopped (a revoked or failing token) while the client takes
    -- bookings: its booking times now leave out nothing Google holds
    select 'google_busy:' || c.id,
           format('Google busy times for %s stopped: its Google connection needs to be connected again.', left(c.name, 80)),
           'Open the client, Settings, Connections, the Google card, and select Connect Google again (an owner or admin of the client, or ' ||
           'send them the invite link). Until then, booking times come from each person''s hours in the app only. This clears by itself ' ||
           'once Google is connected again.'
    from private.google_busy_broken() k join public.clients c on c.id = k.client_id
  loop
    v_keys := v_keys || v_found.key;
    insert into public.health_problems as h (key, words, todo) values (v_found.key, left(v_found.words, 220), v_found.todo)
    on conflict (key) where resolved_at is null do update set seen_at = now(), words = excluded.words, todo = excluded.todo
    returning h.id, h.alerted_at into v_id, v_alerted;
    -- re-review 2 R2-2: a problem alerts once: when it opens, or, held back by the cooldown below, on a later check once the cooldown
    -- has passed while it is still open
    continue when v_alerted is not null;
    -- review N2: the same problem alerted less than 6 hours ago [A]: open again on Agency HQ, but no new alert (a flapping problem alerts at
    -- most every 6 hours, and a problem that alerted long ago alerts again however recently it cleared)
    continue when exists (select 1 from public.health_problems p where p.key = v_found.key and p.id <> v_id and p.alerted_at > now() - interval '6 hours');
    update public.health_problems h set alerted_at = now() where h.id = v_id;
    -- one alert per newly opened problem, for each owner of every agency that chose its alert client (Task 82's channel)
    for v_to in
      select a.alert_client_id, m.user_id from public.agencies a join public.agency_members m on m.agency_id = a.id and m.role = 'owner'
      where a.alert_client_id is not null
    loop
      perform public.notification_add(v_to.alert_client_id, v_to.user_id, 'Health problem: ' || left(v_found.words, 220) || ' Open Agency HQ for what to do.',
                                      null, 'health:' || v_id || ':' || v_to.user_id); -- per owner (review I1): the step key is per client
    end loop;
  end loop;
  update public.health_problems h set resolved_at = now() where h.resolved_at is null and h.key <> all (v_keys);
  return cardinality(v_keys);
end;
$$;
revoke execute on function private.health_check() from public, anon, authenticated, service_role;
