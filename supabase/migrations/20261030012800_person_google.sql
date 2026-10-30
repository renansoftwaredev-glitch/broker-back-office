-- Task R5c-3 (spec R5c "team and connections", GHL-PARITY D20 and D22; EN368 amendment 1, EN433 C209): each person's own Google Calendar,
-- and a Google Meet link for every video booking.
--  1. public.person_google: one row per person and client whose own Google is connected from Settings → My calendar (their refresh token in
--     Vault as pgc_<client>_<person>, read for one call; the row says only connected or invalid, the scopes and the account). Each person
--     reads their own row; nobody else reads anything of it beyond "busy" (calendar_busy) and on or broken (calendar_people_google).
--  2. A connect is the member's own: my_google_state_create makes the state (any member who reaches the client, after MFA, never a demo
--     client), oauth_state_consume (re-created from 20261012050308_oauth_and_polls.sql) hands a "my_google" state back to its member while
--     they still reach the client (other providers still need an owner or admin), and person_google_connected stores the row and the token
--     in one call (service role). my_google_disconnect removes the member's own; a person who leaves the client loses theirs.
--  3. Busy times: a person with their own Google is read through it alone (the engine's own poll, engine_person_google_claim/_done, and the
--     fresh read before a booking); everyone else through the client's connection as before. private.person_busy_on(client, person) says
--     whose busy times count, and the slot engine (private.calendar_slots_for), private.google_busy_at, appointment_reassign and
--     engine_busy_people use it (each re-created from its newest body). engine_busy_save (re-created) saves an answer only for the source
--     that is the person's now and, C209, leaves out the person's own appointments here: Google's copy of one of our bookings (our event, or
--     the invitee's busy copy) never blocks a second slot or counts twice.
--  4. Write-back: a person's bookings go to their own primary calendar when they connected one (private.google_writer), else to the
--     client's as before. appointments.google_event_user says whose calendar holds the event (null: the client's), so a booking given to
--     someone else, or a person who connects or disconnects, moves the event (google_events_claim and google_event_done re-created with
--     what that needs; google_write_enqueue and google_write_gone re-created; a backfill trigger on person_google).
--  5. Meet links (D22): a video calendar's booking is written with conferenceData (src/lib/connectors/google/calendar.ts); the link Google
--     made is kept in appointments.meeting_url (Google's own address only) and stays through moves.
--  6. A person's own Google that Google stopped: one email a day [A] to that person (engine_person_google_alerts_due / _alert_sent); their
--     Settings page shows "Fix this".
--  7. google_busy_forget_connection and google_busy_broken (re-created from 20261024120147_google_busy.sql) leave the people with their own
--     Google out: their busy times are not the client connection's.
-- Fix round (EN497): I1 person_google_account_shared (Disconnect revokes at Google only when nothing else in the app holds that account);
-- I2 a reconnect also queues the person's cancelled visits whose event is still in their calendar, and a deleted booking's delete for a
-- person whose own Google is broken is kept (a day later [A]) instead of dropped; M1 booking_change_view (re-created from
-- 20261025001057_booking_after.sql) names the Meet link; M2 a video calendar that holds its own meeting link gets no Meet.
-- Every new or re-created function: security definer, search_path '', one signature, grants restated.

-- ---------------------------------------------------------------- 1. the person's own Google

create table public.person_google (
  client_id bigint not null references public.clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'connected' check (status in ('connected', 'invalid')),
  scopes text[] not null default '{}' check (cardinality(scopes) <= 10),
  account_ref text check (char_length(account_ref) between 3 and 320),
  last_error_code text check (last_error_code ~ '^[A-Z0-9_]{1,64}$'),
  next_poll_at timestamptz not null default now(),
  poll_locked_until timestamptz,
  connected_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, user_id)
);
create index person_google_user_id_idx on public.person_google (user_id);
create index person_google_poll_idx on public.person_google (next_poll_at) where status = 'connected';
create trigger set_updated_at before update on public.person_google for each row execute function private.set_updated_at();
comment on table public.person_google is
  'Task R5c-3: a person''s own Google Calendar for one client (Settings → My calendar). The token is in Vault; the person alone reads the row.';
alter table public.person_google enable row level security;
revoke all on public.person_google from anon, authenticated, service_role;
grant select on public.person_google to authenticated;
grant select, insert, update, delete on public.person_google to service_role;
create policy person_google_select on public.person_google for select to authenticated
  using (user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids())));

-- The Vault name of the person's refresh token.
create function private.person_google_secret_name(p_client_id bigint, p_user uuid) returns text
language sql immutable security definer set search_path = ''
as $$
  select 'pgc_' || p_client_id || '_' || replace(p_user::text, '-', '');
$$;
revoke execute on function private.person_google_secret_name(bigint, uuid) from public, anon, authenticated, service_role;

-- A person's own Google came, changed account or went: their busy times saved so far were the other source's (or the other account's), so
-- they go; a removed row takes its token with it.
create function private.person_google_changed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op <> 'UPDATE' or old.account_ref is distinct from new.account_ref then
    delete from public.calendar_busy b where b.client_id = coalesce(new.client_id, old.client_id) and b.user_id = coalesce(new.user_id, old.user_id);
  end if;
  if tg_op = 'DELETE' then
    delete from vault.secrets s where s.name = private.person_google_secret_name(old.client_id, old.user_id);
  end if;
  return null;
end;
$$;
revoke execute on function private.person_google_changed() from public, anon, authenticated, service_role;
create trigger person_google_changed after insert or update of account_ref or delete on public.person_google
  for each row execute function private.person_google_changed();

-- A person who no longer reaches a client (taken off it, or out of the agency) loses their own Google there.
create function private.person_google_forget() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'client_assignments' then
    delete from public.person_google g
    where g.user_id = old.user_id and g.client_id = old.client_id and g.client_id not in (select private.client_ids_of(g.user_id));
  else
    delete from public.person_google g
    where g.user_id = old.user_id and g.client_id in (select c.id from public.clients c where c.agency_id = old.agency_id)
      and g.client_id not in (select private.client_ids_of(g.user_id));
  end if;
  return null;
end;
$$;
revoke execute on function private.person_google_forget() from public, anon, authenticated, service_role;
create trigger person_google_forget after delete on public.client_assignments for each row execute function private.person_google_forget();
create trigger person_google_forget after delete on public.agency_members for each row execute function private.person_google_forget();

-- ---------------------------------------------------------------- 2. the connect, the member's own

-- A new state for "Connect my Google" (oauth_states, provider my_google): any member who reaches the client, after MFA; never a demo client.
create function public.my_google_state_create(p_client_id bigint) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_state text := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id and a.is_demo) then
    raise exception 'A demo client never connects to an outside account.' using errcode = 'EN004';
  end if;
  delete from private.oauth_states s where s.expires_at < now();
  insert into private.oauth_states (state_sha256, user_id, client_id, provider, scopes, expires_at)
  values (sha256(convert_to(v_state, 'UTF8')), (select auth.uid()), p_client_id, 'my_google', array['calendar'], now() + interval '10 minutes');
  return v_state;
end;
$$;
revoke execute on function public.my_google_state_create(bigint) from public, anon, authenticated, service_role;
grant execute on function public.my_google_state_create(bigint) to authenticated;

-- Re-created from its newest body (20261012050308_oauth_and_polls.sql); new: a my_google state needs its member to reach the client (it is
-- their own calendar), every other provider still an owner or admin.
create or replace function public.oauth_state_consume(p_state text) returns table (client_id bigint, provider text, scopes text[])
language plpgsql security definer set search_path = ''
as $$
declare
  r private.oauth_states;
begin
  if p_state is null or p_state !~ '^[A-Za-z0-9_-]{43}$' then
    return;
  end if;
  delete from private.oauth_states s
  where s.state_sha256 = sha256(convert_to(p_state, 'UTF8')) and s.user_id = (select auth.uid())
  returning s.* into r;
  if r.state_sha256 is null or r.expires_at <= now() or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
     or not (case when r.provider = 'my_google' then private.has_client_access(r.client_id) else private.is_client_admin(r.client_id) end) then
    return;
  end if;
  return query select r.client_id, r.provider, r.scopes;
end;
$$;
revoke execute on function public.oauth_state_consume(text) from public, anon;
grant execute on function public.oauth_state_consume(text) to authenticated;

-- The callback's store, in one call: the person's row connected with what Google granted (calendar events at least) and the account, and
-- their refresh token into Vault (created, or replaced on a reconnect). Only for someone who works on the client; never a demo client.
create function public.person_google_connected(p_client_id bigint, p_user uuid, p_scopes text[], p_account text, p_secret text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := private.person_google_secret_name(p_client_id, p_user);
  v_id uuid;
begin
  if p_user is null or p_client_id is null or p_client_id not in (select private.client_ids_of(p_user)) then
    raise exception 'That person does not work on this client.' using errcode = '42501';
  end if;
  if exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id and a.is_demo) then
    raise exception 'A demo client never connects to an outside account.' using errcode = 'EN004';
  end if;
  if p_secret is null or btrim(p_secret) = '' then
    raise exception 'secret is empty' using errcode = '22023';
  end if;
  if p_scopes is null or cardinality(p_scopes) > 10 or not p_scopes @> array['https://www.googleapis.com/auth/calendar.events'] then
    raise exception 'calendar access was not granted' using errcode = '22023';
  end if;
  insert into public.person_google as g (client_id, user_id, status, scopes, account_ref)
  values (p_client_id, p_user, 'connected', p_scopes, nullif(lower(btrim(p_account)), ''))
  on conflict (client_id, user_id) do update
    set status = 'connected', scopes = excluded.scopes, account_ref = excluded.account_ref, last_error_code = null, next_poll_at = now(),
        poll_locked_until = null, connected_at = now();
  perform pg_advisory_xact_lock(hashtextextended('person_google_secret:' || v_name, 0));
  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    perform vault.create_secret(p_secret, v_name, 'A person''s own Google Calendar token');
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
end;
$$;

-- The person's refresh token while their Google is connected, else null. Read for one call only; never logged.
create function public.person_google_secret_read(p_client_id bigint, p_user uuid) returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.person_google g where g.client_id = p_client_id and g.user_id = p_user and g.status = 'connected') then
    return null;
  end if;
  return (select d.decrypted_secret from vault.decrypted_secrets d where d.name = private.person_google_secret_name(p_client_id, p_user));
end;
$$;

-- Google refused the person's token or a call with it: their own Google is broken (the page's Fix this, the daily email) until they connect
-- it again. True when it was connected.
create function public.person_google_failed(p_client_id bigint, p_user uuid, p_code text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_code is null or p_code !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'p_code must be a code' using errcode = '22023';
  end if;
  update public.person_google g set status = 'invalid', last_error_code = p_code, poll_locked_until = null
  where g.client_id = p_client_id and g.user_id = p_user and g.status = 'connected';
  return found;
end;
$$;
revoke execute on function public.person_google_connected(bigint, uuid, text[], text, text), public.person_google_secret_read(bigint, uuid),
  public.person_google_failed(bigint, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.person_google_connected(bigint, uuid, text[], text, text), public.person_google_secret_read(bigint, uuid),
  public.person_google_failed(bigint, uuid, text) to service_role;

-- The member's Disconnect of their own Google on the client (the caller revokes the token at Google first). True when there was one.
create function public.my_google_disconnect(p_client_id bigint) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  delete from public.person_google g where g.client_id = p_client_id and g.user_id = (select auth.uid());
  return found;
end;
$$;
revoke execute on function public.my_google_disconnect(bigint) from public, anon, authenticated, service_role;
grant execute on function public.my_google_disconnect(bigint) to authenticated;

-- Fix round (EN497 I1): whether the person's Google account is held anywhere else in the app (another person's own Google on any client, or
-- any client's Google connection), or is not known: Google's revoke ends the app's grant for the whole account, so Disconnect revokes only
-- when this is false; otherwise it deletes only our copy.
create function public.person_google_account_shared(p_client_id bigint, p_user uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select g.account_ref is null
           or exists (select 1 from public.person_google o
                      where lower(o.account_ref) = g.account_ref and (o.client_id, o.user_id) is distinct from (g.client_id, g.user_id))
           or exists (select 1 from public.connections k where k.provider = 'google' and lower(btrim(k.account_ref)) = g.account_ref)
    from public.person_google g where g.client_id = p_client_id and g.user_id = p_user), true);
$$;
revoke execute on function public.person_google_account_shared(bigint, uuid) from public, anon, authenticated, service_role;
grant execute on function public.person_google_account_shared(bigint, uuid) to service_role;

-- Who on the client has their own Google, as on or broken: what Settings → Calendars and My availability say of each person. Nothing else
-- of it (no account, no scope, no time) for anyone.
create function public.calendar_people_google(p_client_id bigint) returns table (user_id uuid, state text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  return query
    select g.user_id, case when g.status = 'connected' and g.scopes @> array['https://www.googleapis.com/auth/calendar.events'] then 'on' else 'broken' end
    from public.person_google g where g.client_id = p_client_id order by g.user_id;
end;
$$;
revoke execute on function public.calendar_people_google(bigint) from public, anon, authenticated, service_role;
grant execute on function public.calendar_people_google(bigint) to authenticated;

-- ---------------------------------------------------------------- 3. busy times, per person

-- Whose busy times count for p_user on the client: their own Google's when they connected one (connected with calendar events, and the
-- client's "Block busy times from Google" on; one Google stopped counts for nothing until it is fixed), else the client's connection's.
create function private.person_busy_on(p_client_id bigint, p_user uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case when g.user_id is null then private.google_busy_on(p_client_id)
                else g.status = 'connected' and g.scopes @> array['https://www.googleapis.com/auth/calendar.events'] and c.calendar_google_busy end
    from public.clients c
    left join public.person_google g on g.client_id = c.id and g.user_id = p_user
    where c.id = p_client_id), false);
$$;
revoke execute on function private.person_busy_on(bigint, uuid) from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261024120147_google_busy.sql); new: whose busy times count is the person's (private.person_busy_on).
create or replace function private.google_busy_at(c public.calendars, p_member uuid, p_start timestamptz, p_len interval) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.person_busy_on(c.client_id, p_member) and exists (
    select 1 from public.calendar_busy b
    where b.client_id = c.client_id and b.user_id = p_member
      and b.busy && tstzrange(p_start - make_interval(mins => c.buffer_before_min + c.buffer_after_min),
                              p_start + p_len + make_interval(mins => c.buffer_before_min + c.buffer_after_min), '()'));
$$;
revoke execute on function private.google_busy_at(public.calendars, uuid, timestamptz, interval) from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261024120147_google_busy.sql); new: each person's busy times count by their own source
-- (private.person_busy_on, once per person), not by the client's connection alone.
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
  v_before := make_interval(mins => c.buffer_before_min);
  v_after := make_interval(mins => c.buffer_after_min);
  v_step := make_interval(mins => c.slot_interval_min);
  v_earliest := now() + make_interval(mins => c.min_notice_min);
  v_latest := now() + make_interval(days => c.max_days_ahead);

  return query
  with m as (
    select cm.user_id, cm.schedule_id, s.timezone as tz, coalesce(cm.daily_max, c.daily_cap) as cap,
           private.person_busy_on(c.client_id, cm.user_id) as busy_on -- Task R5c-3: whose busy times count, once per person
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
    select md.user_id, md.tz, md.cap, md.busy_on, (md.local_day + ov.opens) at time zone md.tz as w_start, (md.local_day + ov.closes) at time zone md.tz as w_end
    from md join ov on ov.user_id = md.user_id and ov.local_day = md.local_day
    where not ov.closed and not exists (select 1 from ov x where x.user_id = md.user_id and x.local_day = md.local_day and x.closed)
    union all
    select md.user_id, md.tz, md.cap, md.busy_on, (md.local_day + r.opens) at time zone md.tz, (md.local_day + r.closes) at time zone md.tz
    from md join public.availability_rules r
      on r.client_id = c.client_id and r.schedule_id = md.schedule_id and r.weekday = extract(dow from md.local_day)
    where not exists (select 1 from ov x where x.user_id = md.user_id and x.local_day = md.local_day)
  ),
  cand as (
    select w.user_id, w.tz, w.cap, w.busy_on, g as s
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
           x.busy_on and exists (select 1 from public.calendar_busy b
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

-- Re-created from its newest body (20261025213333_round_robin_groups.sql); new: with no calendar, the person's busy times count by their own
-- source (private.person_busy_on).
create or replace function public.appointment_reassign(p_id bigint, p_member uuid, p_anyway boolean default false, p_reason text default null) returns void
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v public.appointments := private.appointment_for_change(p_id);
  c public.calendars;
  v_len interval := v.ends_at - v.starts_at;
  v_on boolean;
  v_tz text;
  v_rule text;
  v_reason text := nullif(btrim(p_reason), '');
  v_old_tz text;
  v_name text;
begin
  if coalesce(current_setting('role', true), '') = 'authenticated' and not private.is_client_admin(v.client_id) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  if p_member is null or p_member is not distinct from v.assigned_user_id then
    raise exception 'choose someone else' using errcode = '22023';
  end if;
  if coalesce(p_anyway, false) and (v_reason is null or char_length(v_reason) > 300) then
    raise exception 'Assign anyway needs a reason of 300 characters or fewer' using errcode = '22023';
  end if;
  if v.client_id not in (select private.client_ids_of(p_member)) then
    raise exception 'That person does not work on this client.' using errcode = 'CR038';
  end if;
  if v.starts_at <= now() then
    raise exception 'that time has passed' using errcode = 'BK020';
  end if;
  select * into c from public.calendars k where k.client_id = v.client_id and k.id = v.calendar_id;
  select s.timezone into v_tz from public.calendar_members cm join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
  where cm.client_id = c.client_id and cm.calendar_id = c.id and cm.user_id = p_member;
  v_on := coalesce(c.active, false);
  if v_on and v_tz is null then
    raise exception 'not a member of this calendar' using errcode = 'BK007';
  end if;
  perform private.booking_locks(c, array_remove(array[v.assigned_user_id, p_member], null), v.starts_at);
  if private.appointment_taken(v.client_id, p_member, v.starts_at, v_len, make_interval(mins => coalesce(c.buffer_before_min, 0)),
                               make_interval(mins => coalesce(c.buffer_after_min, 0)), p_id)
     or (c.id is not null and private.google_busy_at(c, p_member, v.starts_at, v_len))
     or (c.id is null and private.person_busy_on(v.client_id, p_member)
         and exists (select 1 from public.calendar_busy b where b.client_id = v.client_id and b.user_id = p_member
                       and b.busy && tstzrange(v.starts_at, v.ends_at, '()'))) then
    raise exception 'that person is not free then' using errcode = 'BK026';
  end if;
  if v_on then
    v_rule := private.calendar_rule_broken(c, p_member, v.starts_at, v_len, true);
    if v_rule is not null and not coalesce(p_anyway, false) then
      raise exception 'outside what the calendar offers' using errcode = v_rule;
    end if;
  end if;
  update public.appointments a set assigned_user_id = p_member where a.id = p_id;
  perform private.calendar_audit(v.client_id, 'appointment.reassigned', 'appointments', p_id,
    jsonb_build_object('title', v.title, 'person', v.assigned_user_id),
    jsonb_strip_nulls(jsonb_build_object('title', v.title, 'person', p_member, 'outside', v_rule,
                                         'reason', case when v_rule is not null then private.mask_sensitive(v_reason) end)));
  -- fix round 1 (m8): the person who had it hears it was given away (unless they did it, or have left the client)
  if v.assigned_user_id is not null and v.assigned_user_id is distinct from (select auth.uid())
     and v.client_id in (select private.client_ids_of(v.assigned_user_id)) then
    select coalesce((select s.timezone from public.calendar_members cm join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
                     where cm.client_id = v.client_id and cm.calendar_id = v.calendar_id and cm.user_id = v.assigned_user_id), k.timezone)
    into v_old_tz from public.clients k where k.id = v.client_id;
    select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), u.email::text, 'a team member') into v_name from auth.users u where u.id = p_member;
    perform public.notification_add(v.client_id, v.assigned_user_id,
      format('%s, %s: given to %s', v.title, to_char(v.starts_at at time zone v_old_tz, 'Dy Mon FMDD, FMHH12:MI AM'), coalesce(v_name, 'a team member')),
      '/clients/' || v.client_id || '/contacts/' || v.contact_id,
      'appointment:' || v.id || ':given:' || v.assigned_user_id || ':' || (extract(epoch from clock_timestamp()) * 1000000)::bigint);
  end if;
end;
$$;
revoke execute on function public.appointment_reassign(bigint, uuid, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.appointment_reassign(bigint, uuid, boolean, text) to authenticated;

-- Re-created from its newest body (20261024120147_google_busy.sql), with one more column: `own`, the person is read through their own Google
-- (src/lib/connectors/google/person.ts), never the client's connection. Whom to ask: the people whose busy times count now
-- (private.person_busy_on): a person with their own Google that works, or without one while the client's connection counts.
drop function public.engine_busy_people(bigint, bigint);
create function public.engine_busy_people(p_client_id bigint, p_calendar bigint default null)
returns table (user_id uuid, email text, days int, own boolean)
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
         (coalesce((select max(k.max_days_ahead) from public.calendars k where k.client_id = p_client_id and k.active), 1) + 1)::int,
         exists (select 1 from public.person_google g where g.client_id = p_client_id and g.user_id = p.user_id)
  from people p join auth.users u on u.id = p.user_id
  where u.email is not null and private.person_busy_on(p_client_id, p.user_id)
    -- fix round 2, R1: only someone who still reaches the client (an owner or admin of its agency, or staff assigned to it)
    and p_client_id in (select private.client_ids_of(p.user_id))
  order by 2;
$$;
revoke execute on function public.engine_busy_people(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.engine_busy_people(bigint, bigint) to service_role;

-- Re-created from its newest body (20261024120147_google_busy.sql), same signature. New:
--  * each entry says whose answer it is ("own": true, the person's own Google; else the client's connection): an answer is saved only from
--    the person's source now (their own while it is connected; the client's only for someone with none of their own);
--  * C209: the person's own appointments here (not cancelled, or cancelled with their Google event still being removed) are taken out of
--    the answer: the app's appointment holds its own time, so Google's copy of it (our event, the invitee's busy copy) never blocks a second
--    slot, a move onto an overlapping time, or counts twice.
create or replace function public.engine_busy_save(p_client_id bigint, p_from timestamptz, p_to timestamptz, p_people jsonb) returns int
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
      or not p_client_id in (select private.client_ids_of(v_user)) -- fix round 2, R1: and who still reaches the client
      -- Task R5c-3: and only from the person's source now
      or case when coalesce((e ->> 'own')::boolean, false)
              then not exists (select 1 from public.person_google g where g.client_id = p_client_id and g.user_id = v_user and g.status = 'connected')
              else exists (select 1 from public.person_google g where g.client_id = p_client_id and g.user_id = v_user) end;
    v_fresh := '{}';
    if coalesce((e ->> 'seen')::boolean, false) and jsonb_typeof(e -> 'busy') = 'array' then
      select coalesce(range_agg(tstzrange((b ->> 's')::timestamptz, (b ->> 'e')::timestamptz) * v_window), '{}') into v_fresh
      from jsonb_array_elements(e -> 'busy') b
      where (b ->> 's')::timestamptz < (b ->> 'e')::timestamptz;
    end if;
    -- Task R5c-3 (C209): the person's own appointments here hold their own time
    v_fresh := v_fresh - coalesce((select range_agg(tstzrange(a.starts_at, a.ends_at)) from public.appointments a
                                   where a.client_id = p_client_id and a.assigned_user_id = v_user
                                     and (a.status <> 'cancelled' or a.google_sync = 'pending')
                                     and a.starts_at < p_to and a.ends_at > p_from), '{}');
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

-- The own Google of people due a read of their busy times (every 5 minutes [A] and a minute of spread), across clients, leased for 120 s:
-- connected, the client's busy times switch on, not a client in Deleted or a demo agency's, someone who still works on the client and takes
-- bookings there (on a calendar that is on, or with hours of their own); with the window in days, as engine_busy_people's.
create function public.engine_person_google_claim(p_limit int) returns table (client_id bigint, user_id uuid, locked_until timestamptz, days int)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  return query
  with due as (
    select g.client_id, g.user_id
    from public.person_google g
    join public.clients c on c.id = g.client_id
    join public.agencies a on a.id = c.agency_id
    where g.status = 'connected' and g.next_poll_at <= now() and (g.poll_locked_until is null or g.poll_locked_until < now())
      and c.deleted_at is null and not a.is_demo and c.calendar_google_busy
      and g.client_id in (select private.client_ids_of(g.user_id))
      and (exists (select 1 from public.calendar_members cm join public.calendars k on k.client_id = cm.client_id and k.id = cm.calendar_id
                   where cm.client_id = g.client_id and cm.user_id = g.user_id and k.active)
           or exists (select 1 from public.availability_schedules s where s.client_id = g.client_id and s.owner_user_id = g.user_id))
    order by g.next_poll_at, g.client_id, g.user_id
    limit p_limit
    for update of g skip locked
  )
  update public.person_google g set poll_locked_until = now() + interval '120 seconds'
  from due d
  where g.client_id = d.client_id and g.user_id = d.user_id
  returning g.client_id, g.user_id, g.poll_locked_until,
            (coalesce((select max(k.max_days_ahead) from public.calendars k where k.client_id = g.client_id and k.active), 1) + 1)::int;
end;
$$;

-- A read's end, under its lease (else false): the next one in 5 minutes and up to a minute [A], and its failure's code (null: it worked).
create function public.engine_person_google_done(p_client_id bigint, p_user uuid, p_lock timestamptz, p_code text default null) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_code !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'p_code must be a code' using errcode = '22023';
  end if;
  update public.person_google g
  set poll_locked_until = null, next_poll_at = now() + interval '5 minutes' + random() * interval '1 minute',
      last_error_code = case when g.status = 'invalid' then g.last_error_code else p_code end
  where g.client_id = p_client_id and g.user_id = p_user and g.poll_locked_until = p_lock;
  return found;
end;
$$;
revoke execute on function public.engine_person_google_claim(int), public.engine_person_google_done(bigint, uuid, timestamptz, text)
  from public, anon, authenticated, service_role;
grant execute on function public.engine_person_google_claim(int), public.engine_person_google_done(bigint, uuid, timestamptz, text) to service_role;

-- Re-created from its newest body (20261024120147_google_busy.sql); new: the busy times of people with their own Google are theirs, not the
-- client connection's, so they stay when the client's goes.
create or replace function private.google_busy_forget_connection() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.provider = 'google' and (tg_op = 'DELETE' or old.account_ref is distinct from new.account_ref) then
    delete from public.calendar_busy b where b.client_id = old.client_id
      and not exists (select 1 from public.person_google g where g.client_id = b.client_id and g.user_id = b.user_id);
  end if;
  return null;
end;
$$;
revoke execute on function private.google_busy_forget_connection() from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261024120147_google_busy.sql); new: busy times saved for people with their own Google are not the
-- client connection's, so they never make its busy times read as stopped.
create or replace function private.google_busy_broken() returns table (client_id bigint)
language sql stable security definer set search_path = ''
as $$
  select k.client_id
  from public.connections k
  join public.clients c on c.id = k.client_id
  join public.agencies a on a.id = c.agency_id
  where k.provider = 'google' and c.calendar_google_busy -- fix round 2, R2: the client's switch off raises nothing
    -- fix round 2, R2: still open when it gets worse (the permission taken away, then the token revoked: invalid without the scope)
    and ((k.status = 'invalid' and (k.scopes @> array['https://www.googleapis.com/auth/calendar.events.freebusy']
                                    or exists (select 1 from public.calendar_busy b where b.client_id = k.client_id
                                                   and not exists (select 1 from public.person_google p where p.client_id = b.client_id and p.user_id = b.user_id))))
         or (k.status = 'connected' and not k.scopes @> array['https://www.googleapis.com/auth/calendar.events.freebusy']
             and exists (select 1 from public.calendar_busy b where b.client_id = k.client_id
                                                   and not exists (select 1 from public.person_google p where p.client_id = b.client_id and p.user_id = b.user_id))))
    and c.deleted_at is null and not a.is_demo
    and exists (select 1 from public.calendars cal join public.calendar_members cm on cm.client_id = cal.client_id and cm.calendar_id = cal.id
                where cal.client_id = k.client_id and cal.active);
$$;
revoke execute on function private.google_busy_broken() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 4. and 5. write-back to the person's own calendar, and Meet links

alter table public.appointments
  add column google_event_user uuid references auth.users (id) on delete set null,
  add column meeting_url text check (meeting_url ~ '^https://meet\.google\.com/[a-z0-9-]{3,100}$');
comment on column public.appointments.google_event_user is
  'Task R5c-3: whose own Google Calendar holds the event (google_event_id); null: the client''s connected one.';
comment on column public.appointments.meeting_url is
  'Task R5c-3 (D22): the Google Meet link Google made for this video booking (Google''s own address only); it stays through moves.';
create index appointments_google_event_user_idx on public.appointments (google_event_user) where google_event_user is not null;
alter table private.google_event_jobs add column gone_event_user uuid;

-- The person whose own Google takes p_user's bookings: p_user when they connected one that works with calendar events, else null.
create function private.google_writer(p_client_id bigint, p_user uuid) returns uuid
language sql stable security definer set search_path = ''
as $$
  select g.user_id from public.person_google g
  where g.client_id = p_client_id and g.user_id = p_user and g.status = 'connected' and g.scopes @> array['https://www.googleapis.com/auth/calendar.events'];
$$;
revoke execute on function private.google_writer(bigint, uuid) from public, anon, authenticated, service_role;

-- Why write-back is off for the bookings of p_user (null: on): with their own Google, it is theirs (stopped by Google: NO_GOOGLE, without
-- calendar events: NO_SCOPE, until they connect it again); with none of their own, the client's as before (private.google_write_off).
create function private.google_write_off_for(p_client_id bigint, p_user uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select case when g.user_id is null then private.google_write_off(p_client_id)
              when a.is_demo then 'DEMO'
              when g.status <> 'connected' then 'NO_GOOGLE'
              when not g.scopes @> array['https://www.googleapis.com/auth/calendar.events'] then 'NO_SCOPE' end
  from (select p_client_id as id) x
  left join public.clients c on c.id = x.id
  left join public.agencies a on a.id = c.agency_id
  left join public.person_google g on g.client_id = x.id and g.user_id = p_user;
$$;
revoke execute on function private.google_write_off_for(bigint, uuid) from public, anon, authenticated, service_role;

-- Ruling EN499: a calendar's fixed meeting link, by the one rule the code shares (src/lib/booking/words.ts MEETING_LINK, the very same
-- pattern, in any case): all whitespace around it trimmed, https in any case, a host of dotted names whose last ends in a letter (never an
-- address the URL parser refuses), no port, no space; else null.
create function private.meeting_link(p_text text) returns text
language sql immutable security definer set search_path = ''
as $$
  select x.t from (select regexp_replace(p_text, '^\s+|\s+$', '', 'g') as t) x
  where x.t ~* '^https://([a-z0-9-]+\.)+[a-z][a-z0-9-]*([/?#]\S*)?$';
$$;
revoke execute on function private.meeting_link(text) from public, anon, authenticated, service_role;

-- Whether the calendar that holds an event can still be reached: p_user's own Google (null: the client's).
create function private.google_holder_on(p_client_id bigint, p_user uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select case when p_user is null then private.google_write_off(p_client_id) is null else private.google_writer(p_client_id, p_user) is not null end;
$$;
revoke execute on function private.google_holder_on(bigint, uuid) from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261025172501_google_write_back.sql); new: off is the person's (private.google_write_off_for), and a
-- booking off for its person now whose event is in a calendar the app still reaches is queued all the same, so the tick removes it there
-- (given to someone without Google, or whose own stopped).
create or replace function private.google_write_enqueue() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_off text;
begin
  if tg_op = 'UPDATE' and new.google_event_id is null and not (new.status in ('booked', 'confirmed') and new.ends_at > now())
     and not exists (select 1 from private.google_event_jobs j where j.appointment_id = new.id) then
    return null;
  end if;
  v_off := private.google_write_off_for(new.client_id, new.assigned_user_id);
  if v_off is not null and new.google_event_id is not null and private.google_holder_on(new.client_id, new.google_event_user) then
    v_off := null;
  end if;
  if v_off is not null then
    delete from private.google_event_jobs j where j.appointment_id = new.id;
    update public.appointments a set google_sync = 'off', google_sync_code = v_off
    where a.id = new.id and (a.google_sync, a.google_sync_code) is distinct from ('off'::text, v_off);
    return null;
  end if;
  insert into private.google_event_jobs as j (appointment_id, client_id) values (new.id, new.client_id)
  on conflict (appointment_id) do update set due_at = now(), tries = 0, gen = j.gen + 1;
  update public.appointments a set google_sync = 'pending', google_sync_code = null
  where a.id = new.id and (a.google_sync, a.google_sync_code) is distinct from ('pending'::text, null::text);
  return null;
end;
$$;
revoke execute on function private.google_write_enqueue() from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261025172501_google_write_back.sql); new: the tombstone keeps whose calendar holds the event (or, while
-- its first write was on its way, whose it was going to).
create or replace function private.google_write_gone() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.clients c where c.id = old.client_id) then
    delete from private.google_event_jobs j where j.appointment_id = old.id;
    return null;
  end if;
  if old.google_event_id is null and not exists (select 1 from private.google_event_jobs j where j.appointment_id = old.id) then
    return null;
  end if;
  insert into private.google_event_jobs as j (appointment_id, client_id, gone, gone_event_id, gone_event_user)
  values (old.id, old.client_id, true, old.google_event_id,
          case when old.google_event_id is not null then old.google_event_user else private.google_writer(old.client_id, old.assigned_user_id) end)
  on conflict (appointment_id) do update set gone = true, gone_event_id = coalesce(excluded.gone_event_id, j.gone_event_id),
                                             gone_event_user = case when excluded.gone_event_id is not null or j.gone_event_id is null
                                                                    then excluded.gone_event_user else j.gone_event_user end, due_at = now(),
                                             tries = 0, gen = j.gen + 1;
  return null;
end;
$$;
revoke execute on function private.google_write_gone() from public, anon, authenticated, service_role;

-- A person's own Google connected (or again, or another account) with calendar events: their bookings ahead go to their own calendar (those
-- in the client's move there). Removed (Disconnect, or they left the client): their bookings ahead go back to the client's calendar when it
-- takes bookings (their events stay in their own calendar: the app can no longer reach it). Appointments first, then their jobs (R5b-4 M1).
-- Fix round (EN497 I2): connected again, their visits ahead cancelled while it was broken, whose event is still in their calendar, are queued
-- too (the claim gives each as a delete), and the deletes kept for their calendar are due now.
create function private.person_google_backfill() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint := coalesce(new.client_id, old.client_id);
  v_user uuid := coalesce(new.user_id, old.user_id);
begin
  if tg_op = 'UPDATE' and old.status = 'connected' and old.scopes @> array['https://www.googleapis.com/auth/calendar.events'] and old.account_ref is not distinct from new.account_ref then
    return null;
  end if;
  if tg_op <> 'DELETE' and not (new.status = 'connected' and new.scopes @> array['https://www.googleapis.com/auth/calendar.events']) then
    return null;
  end if;
  with due as (
    select a.id from public.appointments a
    where a.client_id = v_client and a.source = 'manual' and a.ends_at > now()
      and ((a.assigned_user_id = v_user and a.status in ('booked', 'confirmed'))
           or (tg_op <> 'DELETE' and a.status = 'cancelled' and a.google_event_id is not null and a.google_event_user = v_user))
    order by a.id
    for update of a
  ), queued as (
    insert into private.google_event_jobs as j (appointment_id, client_id) select d.id, v_client from due d
    on conflict (appointment_id) do update set due_at = now(), tries = 0, gen = j.gen + 1
    returning j.appointment_id
  )
  update public.appointments a set google_sync = 'pending', google_sync_code = null from queued q where a.id = q.appointment_id;
  if tg_op <> 'DELETE' then
    update private.google_event_jobs j set due_at = now(), locked_until = null where j.client_id = v_client and j.gone and j.gone_event_user = v_user;
  end if;
  return null;
end;
$$;
revoke execute on function private.person_google_backfill() from public, anon, authenticated, service_role;
create trigger person_google_backfill after insert or update of status, scopes, account_ref or delete on public.person_google
  for each row execute function private.person_google_backfill();

-- Re-created from its newest body (20261025172501_google_write_back.sql), with p_appointment (the booking page writes its own booking at
-- once, so its booked step can show the Meet link) and these columns more:
--  * event_user: whose calendar holds the event now (null: the client's); writer: whose own calendar takes it (null: the client's);
--  * target_on: the booking goes to Google (its person's, or the client's); holder_on: the calendar holding its event can be reached;
--  * video: its calendar's place is a video call (a Meet link is made, D22); meeting_url: the link made already.
-- A job is turned off only when it goes nowhere and nothing it holds can be removed. `own` is true on the person's own calendar too.
-- Fix round (EN497 I2): a deleted booking's delete for the calendar of a person whose own Google is broken is kept, a day later [A], until they
-- connect it again (person_google_backfill makes it due) or it is removed. M2: a Meet only for a video calendar with no meeting link of its
-- own in its location (private.meeting_link, Ruling EN499: the code's own rule).
drop function public.google_events_claim(int);
create function public.google_events_claim(p_limit int, p_appointment bigint default null)
returns table (client_id bigint, appointment_id bigint, locked_until timestamptz, gen int, tries int, event_id text, status text,
               starts_at timestamptz, ends_at timestamptz, time_zone text, client_zone text, service text, location text, first_name text,
               person text, person_email text, own boolean, invite boolean, event_user uuid, writer uuid, target_on boolean, holder_on boolean,
               video boolean, meeting_url text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  r record;
  v_off text;
  v_holder_on boolean;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  for r in
    select j.appointment_id as id, j.client_id as client, j.gone, a.assigned_user_id as person,
           case when j.gone then j.gone_event_id else a.google_event_id end as held_id,
           case when j.gone then j.gone_event_user else a.google_event_user end as holder
    from private.google_event_jobs j
    left join public.clients c on c.id = j.client_id
    left join public.appointments a on a.id = j.appointment_id and not j.gone
    where j.due_at <= now() and (j.locked_until is null or j.locked_until < now()) and c.deleted_at is null
      and (p_appointment is null or j.appointment_id = p_appointment)
    order by j.due_at, j.appointment_id
    limit p_limit
    for update of j skip locked
  loop
    v_off := case when r.gone then 'NO_GOOGLE' else private.google_write_off_for(r.client, r.person) end; -- a tombstone goes nowhere
    v_holder_on := (r.held_id is not null or r.gone) and private.google_holder_on(r.client, r.holder);
    if v_off is not null and not v_holder_on then
      if r.gone and exists (select 1 from public.person_google g where g.client_id = r.client and g.user_id = r.holder) then
        update private.google_event_jobs j set due_at = now() + interval '1 day', locked_until = null where j.appointment_id = r.id;
        continue;
      end if;
      if not r.gone then
        perform 1 from public.appointments a where a.id = r.id for update skip locked;
        if not found then
          continue;
        end if;
        update public.appointments a set google_sync = 'off', google_sync_code = v_off where a.id = r.id;
      end if;
      delete from private.google_event_jobs j where j.appointment_id = r.id;
      continue;
    end if;
    update private.google_event_jobs j set locked_until = now() + interval '120 seconds', tries = j.tries + 1 where j.appointment_id = r.id;
    return query
      select j.client_id, j.appointment_id, j.locked_until, j.gen, j.tries, r.held_id::text,
             case when j.gone then 'cancelled' else a.status end,
             a.starts_at, a.ends_at, coalesce(a.timezone, c.timezone), c.timezone, a.title, a.location_text, nullif(btrim(k.first_name), ''),
             coalesce(left(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 200), u.email::text),
             case when c.calendar_google_invite and w.writer is null and not o.own then u.email::text end, w.writer is not null or o.own,
             c.calendar_google_invite, r.holder::uuid, w.writer, v_off is null, v_holder_on,
             coalesce(cal.location_kind = 'video', false) and private.meeting_link(cal.location_text) is null, a.meeting_url
      from private.google_event_jobs j
      join public.clients c on c.id = j.client_id
      left join public.appointments a on a.id = j.appointment_id and not j.gone
      left join public.calendars cal on cal.client_id = a.client_id and cal.id = a.calendar_id
      left join public.contacts k on k.client_id = a.client_id and k.id = a.contact_id
      left join auth.users u on u.id = a.assigned_user_id
      left join public.connections g on g.client_id = j.client_id and g.provider = 'google'
      cross join lateral (select private.google_writer(j.client_id, a.assigned_user_id) as writer) w
      cross join lateral (select coalesce(lower(u.email) = lower(btrim(g.account_ref)), false) as own) o
      where j.appointment_id = r.id;
  end loop;
end;
$$;
revoke execute on function public.google_events_claim(int, bigint) from public, anon, authenticated, service_role;
grant execute on function public.google_events_claim(int, bigint) to service_role;

-- Re-created from its newest body (20261025172501_google_write_back.sql), with p_event_user (whose calendar holds p_event_id now; null with
-- no event, or the client's) and p_meeting_url (the Meet link Google made: kept, and a link already kept stays when none is given).
drop function public.google_event_done(bigint, bigint, timestamptz, int, text, text, text, timestamptz);
create function public.google_event_done(p_client_id bigint, p_appointment_id bigint, p_lock timestamptz, p_gen int, p_outcome text,
                                         p_event_id text default null, p_code text default null, p_retry_at timestamptz default null,
                                         p_event_user uuid default null, p_meeting_url text default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_gen int;
begin
  if p_outcome is null or p_outcome not in ('synced', 'failed', 'retry') or (p_outcome <> 'synced' and p_code is null)
     or p_code !~ '^[A-Z0-9_]{1,64}$' or (p_outcome = 'retry' and p_retry_at is null) or p_event_id !~ '^[a-v0-9]+$'
     or char_length(p_event_id) not between 5 and 1024 or p_meeting_url !~ '^https://meet\.google\.com/[a-z0-9-]{3,100}$' then
    raise exception 'p_outcome must be synced, failed (with a code) or retry (with a code and a time); p_event_id Google''s' using errcode = '22023';
  end if;
  perform 1 from public.appointments a where a.id = p_appointment_id and a.client_id = p_client_id for update;
  select j.gen into v_gen
  from private.google_event_jobs j
  where j.appointment_id = p_appointment_id and j.client_id = p_client_id and j.locked_until = p_lock
  for update;
  if not found then
    return false;
  end if;
  update public.appointments a
  set google_event_id = p_event_id,
      google_event_user = case when p_event_id is null then null else p_event_user end,
      meeting_url = coalesce(p_meeting_url, a.meeting_url),
      google_synced_at = case when p_outcome = 'synced' then now() else a.google_synced_at end,
      google_sync = case when v_gen <> p_gen or p_outcome = 'retry' then 'pending' else p_outcome end,
      google_sync_code = case when v_gen <> p_gen or p_outcome = 'synced' then null else p_code end
  where a.id = p_appointment_id and a.client_id = p_client_id;
  if v_gen <> p_gen then
    update private.google_event_jobs j set locked_until = null where j.appointment_id = p_appointment_id;
  elsif p_outcome = 'retry' then
    update private.google_event_jobs j set locked_until = null, due_at = p_retry_at where j.appointment_id = p_appointment_id;
  else
    delete from private.google_event_jobs j where j.appointment_id = p_appointment_id;
  end if;
  return true;
end;
$$;
revoke execute on function public.google_event_done(bigint, bigint, timestamptz, int, text, text, text, timestamptz, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.google_event_done(bigint, bigint, timestamptz, int, text, text, text, timestamptz, uuid, text) to service_role;

-- ---------------------------------------------------------------- 6. a person's own Google that Google stopped: one email a day to them

-- The day (the client's zone) each person was last told their own Google on a client stopped.
create table private.person_google_alerts (
  client_id bigint not null references public.clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  alerted_on date not null,
  primary key (client_id, user_id)
);
create index person_google_alerts_user_id_idx on private.person_google_alerts (user_id);
alter table private.person_google_alerts enable row level security;
revoke all on private.person_google_alerts from public, anon, authenticated, service_role;

-- The people to tell today: their own Google on a client is broken, they still work on it, not a client in Deleted or a demo agency's, not
-- told yet today; with the agency's alert client, whose email account sends it (as the busy times email). None without one that can email.
create function public.engine_person_google_alerts_due() returns table (client_id bigint, user_id uuid, alert_client_id bigint)
language sql stable security definer set search_path = ''
as $$
  select g.client_id, g.user_id, a.alert_client_id
  from public.person_google g
  join public.clients c on c.id = g.client_id
  join public.agencies a on a.id = c.agency_id
  join public.messaging_settings s on s.client_id = a.alert_client_id and s.email_provider is not null
  join public.clients ac on ac.id = a.alert_client_id and ac.deleted_at is null
  where g.status = 'invalid' and c.deleted_at is null and not a.is_demo
    and g.client_id in (select private.client_ids_of(g.user_id))
    and not exists (select 1 from private.person_google_alerts t
                    where t.client_id = g.client_id and t.user_id = g.user_id and t.alerted_on >= (now() at time zone c.timezone)::date)
  order by g.client_id, g.user_id
  limit 100;
$$;

-- Claims today's email for the person on the client: true for one caller a day.
create function public.engine_person_google_alert_sent(p_client_id bigint, p_user uuid) returns boolean
language sql security definer set search_path = ''
as $$
  with today as (select (now() at time zone c.timezone)::date as d from public.clients c where c.id = p_client_id and c.deleted_at is null),
  claimed as (
    insert into private.person_google_alerts as t (client_id, user_id, alerted_on) select p_client_id, p_user, today.d from today
    on conflict (client_id, user_id) do update set alerted_on = excluded.alerted_on where t.alerted_on < excluded.alerted_on
    returning 1
  )
  select exists (select 1 from claimed);
$$;
revoke execute on function public.engine_person_google_alerts_due(), public.engine_person_google_alert_sent(bigint, uuid) from public, anon, authenticated, service_role;
grant execute on function public.engine_person_google_alerts_due(), public.engine_person_google_alert_sent(bigint, uuid) to service_role;

-- ---------------------------------------------------------------- fix round (EN497 M1): the change link's view names the Meet link

-- Re-created from its newest body (20261025001057_booking_after.sql), same signature; new: 'meeting', the booking's Google Meet link, so
-- the moved step and its calendar file show the same link as its messages.
create or replace function public.booking_change_view(p_hash bytea) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'cancel', private.booking_change_state(a, k, 'cancel'), 'reschedule', private.booking_change_state(a, k, 'reschedule'),
    'message', k.change_message, 'hours', k.change_hours, 'business', c.name,
    'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'title', a.title, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'timezone', coalesce(a.timezone, c.timezone),
    'client', c.booking_slug, 'calendar', k.slug, 'meeting', a.meeting_url)
  from private.booking_changes b
  join public.appointments a on a.id = b.appointment_id
  join public.clients c on c.id = a.client_id
  left join public.calendars k on k.client_id = a.client_id and k.id = a.calendar_id
  where b.token_hash = p_hash and c.deleted_at is null;
$$;
revoke execute on function public.booking_change_view(bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_change_view(bytea) to service_role;
