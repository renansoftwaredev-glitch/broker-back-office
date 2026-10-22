-- Task R5a-1 (Rulings EN359, EN368; LEDGER r5-calendars-spec.md, R5a): calendars, availability, services, the slot engine and booking.
--  1. Tables, each with client_id, created_at, updated_at and its trigger; members read them (row-level security), and every write goes
--     through the definer functions below, which check the member first (no oracle: another client's id reads as not found):
--     * services: what can be booked (name, length, price_cents null = the owner sets it, deposit rule for R5d, active, sort).
--     * availability_schedules (a weekly schedule of a person, or of the business when owner_user_id is null, in its own time zone) and its
--       availability_rules (weekday, opens, closes; up to 3 ranges a day, never overlapping).
--     * availability_overrides of a schedule: dates from starts_on to ends_on (one day, or a season range), optionally one weekday of the
--       range, or every 2 weeks from starts_on (the anchor); closed, or custom hours that replace the weekly rules on those dates.
--     * calendars (personal | round_robin | class | service_menu; the type is set now, round robin and class booking ship in R5c) with
--       their booking rules; a calendar offers its one service (service_id), a service menu every active service of the client.
--       group_id (R5c) is left out until the groups table exists, so it can carry its foreign key.
--     * calendar_members: who takes the calendar's bookings, on which schedule (theirs or the business's), priority and daily_max.
--     Owners and admins manage calendars, services and every schedule; staff manage their own personal calendar, their own schedules and
--     those schedules' overrides (CR007 otherwise).
--  2. appointments gains calendar_id, assigned_user_id, service_id, location_text, notes, timezone (the booker's), booked_via and
--     cancel_reason. Existing rows keep assigned_user_id null; booked_via comes from source ('manual' is 'staff'), and so does every later
--     row a provider writes (appointment_booked_via). The assignee must work on the client (owner_guard). Notes pass the sensitive guard.
--     Members write the table only through column grants for today's form and status (review m4); calendar bookings go through the functions.
--     Indexes (EN368 #5), each led by client_id because each foreign key is (client_id, x), so one index serves the key and the lookup.
--  3. The slot engine: private.calendar_slots_for (definer, search_path ''), behind public.calendar_slots (members, security invoker;
--     the engine refuses a calendar of a client the member does not reach) and public.calendar_slots_service (the service role, for the public page in R5b). At most
--     62 days a call (BK004). Free starts, in UTC, for each member, plus one reason row for each day of the asked zone with none.
--  4. Booking: appointment_book, appointment_move and appointment_cancel lock the person (and the calendar's day when it has a daily cap), re-check the slot inside the lock with the same function, then write. The appointments triggers emit
--     appointment.booked / changed / cancelled (with late) as before, so reminders and their waits follow. A new booker is matched to a
--     contact of the client by phone or email and never overwrites it (a timeline note lists what differs), or becomes a contact with
--     source 'booking' (contact.created fires from the contacts trigger); the answer is the appointment's id either way.
--  5. Staff alerts (EN368 #3): appointment_alerts tells the assigned person of a booking, a move or a cancellation in the app
--     (notification_add), unless they made it themselves. R5a-3 adds email and text per person in that one function.
--  6. The calendar module is core (EN368 #5, as the inbox in EN260): private.default_setup, client_setup, client_has_module,
--     client_entitlements, client_plan_set and client_plans' check, re-created from their newest bodies (20261017031624_inbox_core.sql).
--  7. Packs gain `services`: apply_pack (re-created from its newest body, 20261017065032_conversation_composer.sql) seeds them once per name
--     with no price, and one service-menu calendar "Book a visit" (apply_pack_services), for the packs that list services.
-- Error codes: BK001 SLOT_TAKEN, BK002 calendar not found or off, BK003 round robin and class booking come later, BK004 range, BK005 the
-- contact, BK006 appointment not found or already over, BK007 not a member of the calendar, BK008 service not offered, BK009 hours,
-- BK010 not found (service, schedule, override), BK011 schedule in use, BK012 the member's schedule.

-- ---------------------------------------------------------------- 1. tables

create table public.services (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  description text check (char_length(description) between 1 and 500),
  duration_min int not null check (duration_min between 5 and 720),
  price_cents bigint check (price_cents between 0 and 100000000000), -- null: no price yet (packs never set one)
  deposit_percent_bp int check (deposit_percent_bp between 1 and 10000), -- R5d
  active boolean not null default true,
  sort int not null default 0 check (sort between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (deposit_percent_bp is null or price_cents > 0),
  unique (client_id, id),
  unique (client_id, name)
);

create table public.availability_schedules (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  owner_user_id uuid references auth.users (id) on delete cascade, -- null: the business's schedule
  name text not null check (char_length(name) between 1 and 80),
  timezone text not null check (char_length(timezone) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id)
);
create index availability_schedules_owner_idx on public.availability_schedules (owner_user_id);

create table public.availability_rules (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  schedule_id bigint not null,
  weekday smallint not null check (weekday between 0 and 6), -- 0 Sunday, as extract(dow)
  opens time not null,
  closes time not null, -- '24:00' is the end of the day
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (closes > opens),
  foreign key (client_id, schedule_id) references public.availability_schedules (client_id, id) on delete cascade
);
create index availability_rules_schedule_idx on public.availability_rules (client_id, schedule_id, weekday);

create table public.availability_overrides (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  schedule_id bigint not null,
  label text check (char_length(label) between 1 and 80),
  starts_on date not null,
  ends_on date not null,
  weekday smallint check (weekday between 0 and 6), -- only this weekday of the range
  every_2_weeks boolean not null default false, -- starts_on, then every 14 days until ends_on
  closed boolean not null default true,
  opens time,
  closes time,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on - starts_on <= 3660),
  check (closed = (opens is null) and (opens is null) = (closes is null) and (closes is null or closes > opens)),
  check (not (every_2_weeks and weekday is not null)),
  foreign key (client_id, schedule_id) references public.availability_schedules (client_id, id) on delete cascade
);
create index availability_overrides_schedule_idx on public.availability_overrides (client_id, schedule_id, starts_on);

create table public.calendars (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  slug text not null check (char_length(slug) <= 60 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  type text not null check (type in ('personal', 'round_robin', 'class', 'service_menu')),
  owner_user_id uuid references auth.users (id) on delete set null, -- a personal calendar's person
  description text check (char_length(description) between 1 and 1000),
  service_id bigint, -- the one service it offers (a service menu offers every active one)
  duration_min int not null default 30 check (duration_min between 5 and 720),
  slot_interval_min int not null default 30 check (slot_interval_min between 5 and 720),
  buffer_before_min int not null default 0 check (buffer_before_min between 0 and 240),
  buffer_after_min int not null default 0 check (buffer_after_min between 0 and 240),
  min_notice_min int not null default 120 check (min_notice_min between 0 and 43200), -- [A] 2 hours
  max_days_ahead int not null default 60 check (max_days_ahead between 1 and 365), -- [A]
  daily_cap int check (daily_cap between 1 and 200),
  location_kind text not null default 'in_person' check (location_kind in ('in_person', 'phone', 'video', 'customer_address')),
  location_text text check (char_length(location_text) between 1 and 300),
  active boolean not null default true,
  color text not null default 'blue' check (color in ('blue', 'violet', 'green', 'amber', 'rose', 'teal', 'slate')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, slug),
  foreign key (client_id, service_id) references public.services (client_id, id) on delete set null (service_id)
);
create index calendars_owner_idx on public.calendars (owner_user_id);
create index calendars_service_idx on public.calendars (client_id, service_id);

create table public.calendar_members (
  id bigint generated always as identity primary key,
  client_id bigint not null,
  calendar_id bigint not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  schedule_id bigint not null,
  priority smallint not null default 1 check (priority between 1 and 10),
  daily_max int check (daily_max between 1 and 200), -- null: the calendar's daily_cap
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, calendar_id, user_id),
  foreign key (client_id, calendar_id) references public.calendars (client_id, id) on delete cascade,
  foreign key (client_id, schedule_id) references public.availability_schedules (client_id, id) on delete cascade
);
create index calendar_members_user_idx on public.calendar_members (user_id);
create index calendar_members_schedule_idx on public.calendar_members (client_id, schedule_id);

do $$
declare
  t text;
begin
  foreach t in array array['services', 'availability_schedules', 'availability_rules', 'availability_overrides', 'calendars', 'calendar_members'] loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function private.set_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I for select to authenticated using (client_id = any (array(select private.accessible_client_ids())))',
                   t || '_select', t);
  end loop;
end $$;

-- the person must work on the client (Task 86's guard), whoever's session writes it through the functions below
create trigger owner_guard before insert or update of owner_user_id on public.calendars
  for each row execute function private.owner_guard('owner_user_id');
create trigger owner_guard before insert or update of owner_user_id on public.availability_schedules
  for each row execute function private.owner_guard('owner_user_id');
create trigger owner_guard before insert or update of user_id on public.calendar_members
  for each row execute function private.owner_guard('user_id');

-- ---------------------------------------------------------------- 2. appointments

alter table public.appointments
  add column calendar_id bigint,
  add column assigned_user_id uuid references auth.users (id) on delete set null,
  add column service_id bigint,
  add column location_text text check (char_length(location_text) between 1 and 300),
  add column notes text check (char_length(notes) between 1 and 2000),
  add column timezone text check (char_length(timezone) between 1 and 64),
  add column booked_via text not null default 'staff'
    check (booked_via in ('staff', 'booking_page', 'ai', 'google', 'microsoft', 'calendly', 'calcom', 'jobber', 'housecallpro', 'servicetitan')),
  add column cancel_reason text check (char_length(cancel_reason) between 1 and 300),
  add constraint appointments_calendar_fkey foreign key (client_id, calendar_id)
    references public.calendars (client_id, id) on delete set null (calendar_id),
  add constraint appointments_service_fkey foreign key (client_id, service_id)
    references public.services (client_id, id) on delete set null (service_id);
update public.appointments set booked_via = source where source <> 'manual';

-- Review m4: members write appointments only as today's forms do (Book an appointment: these columns; how it went: status). A calendar
-- booking, its person, service, notes, zone, booked_via and cancel reason are written only by appointment_book, _move and _cancel, which
-- lock and check; the service role (Google, Calendly, the engine) keeps its table grants.
revoke insert, update on public.appointments from authenticated;
grant insert (client_id, contact_id, opportunity_id, title, starts_at, ends_at) on public.appointments to authenticated;
grant update (status) on public.appointments to authenticated;

create index appointments_member_busy_idx on public.appointments (client_id, assigned_user_id, starts_at) where status <> 'cancelled';
create index appointments_calendar_idx on public.appointments (client_id, calendar_id, starts_at);
create index appointments_service_idx on public.appointments (client_id, service_id);
create index appointments_assigned_user_id_idx on public.appointments (assigned_user_id);

-- A provider's row (Google, Calendly, ...) was booked through that provider.
create function private.appointment_booked_via() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.source <> 'manual' then
    new.booked_via := new.source;
  end if;
  return new;
end;
$$;
revoke execute on function private.appointment_booked_via() from public, anon, authenticated, service_role;
create trigger appointment_booked_via before insert on public.appointments
  for each row execute function private.appointment_booked_via();

create trigger owner_guard before insert or update of assigned_user_id on public.appointments
  for each row execute function private.owner_guard('assigned_user_id');
create trigger reject_sensitive_notes before insert or update of notes on public.appointments
  for each row execute function private.reject_sensitive('notes');

-- ---------------------------------------------------------------- writes: calendars, members, services, schedules, overrides

-- After the client check: owners and admins change anything; staff only what is their own (p_owner is them), CR007 otherwise.
create function private.calendar_may_edit(p_client_id bigint, p_owner uuid) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) and p_owner is distinct from (select auth.uid()) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
end;
$$;
revoke execute on function private.calendar_may_edit(bigint, uuid) from public, anon, authenticated, service_role;

-- Creates (p_id null) or replaces a calendar's settings; returns its id. Staff: a personal calendar of their own only.
create function public.calendar_save(p_client_id bigint, p_id bigint, p_calendar jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  r public.calendars;
  v_old public.calendars;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  if jsonb_typeof(p_calendar) is distinct from 'object' then
    raise exception 'a calendar is an object' using errcode = '22023';
  end if;
  r := jsonb_populate_record(null::public.calendars, p_calendar);
  if p_id is not null then
    select * into v_old from public.calendars k where k.client_id = p_client_id and k.id = p_id for update;
    if not found then
      raise exception 'calendar not found' using errcode = 'BK002';
    end if;
    perform private.calendar_may_edit(p_client_id, case when v_old.type = 'personal' then v_old.owner_user_id end);
  end if;
  perform private.calendar_may_edit(p_client_id, case when r.type = 'personal' then r.owner_user_id end);
  if r.type = 'personal' and r.owner_user_id is null then
    raise exception 'a personal calendar has its person' using errcode = 'BK007';
  end if;
  if r.service_id is not null and not exists (select 1 from public.services s where s.client_id = p_client_id and s.id = r.service_id) then
    raise exception 'service not found' using errcode = 'BK008';
  end if;
  if p_id is null then
    insert into public.calendars (client_id, name, slug, type, owner_user_id, description, service_id, duration_min, slot_interval_min,
                                  buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind,
                                  location_text, active, color)
    values (p_client_id, r.name, r.slug, r.type, r.owner_user_id, r.description, r.service_id, coalesce(r.duration_min, 30),
            coalesce(r.slot_interval_min, 30), coalesce(r.buffer_before_min, 0), coalesce(r.buffer_after_min, 0),
            coalesce(r.min_notice_min, 120), coalesce(r.max_days_ahead, 60), r.daily_cap, coalesce(r.location_kind, 'in_person'),
            r.location_text, coalesce(r.active, true), coalesce(r.color, 'blue'))
    returning id into v_id;
  else
    update public.calendars k
    set name = r.name, slug = r.slug, type = r.type, owner_user_id = r.owner_user_id, description = r.description,
        service_id = r.service_id, duration_min = coalesce(r.duration_min, 30), slot_interval_min = coalesce(r.slot_interval_min, 30),
        buffer_before_min = coalesce(r.buffer_before_min, 0), buffer_after_min = coalesce(r.buffer_after_min, 0),
        min_notice_min = coalesce(r.min_notice_min, 120), max_days_ahead = coalesce(r.max_days_ahead, 60), daily_cap = r.daily_cap,
        location_kind = coalesce(r.location_kind, 'in_person'), location_text = r.location_text, active = coalesce(r.active, true),
        color = coalesce(r.color, 'blue')
    where k.id = p_id
    returning k.id into v_id;
    -- a personal calendar's one member is its person
    if r.type = 'personal' then
      delete from public.calendar_members m where m.calendar_id = p_id and m.user_id is distinct from r.owner_user_id;
    end if;
  end if;
  return v_id;
end;
$$;

-- Turns a calendar off (archived) or on again; an off calendar shows no times and takes no bookings, its appointments stay.
create function public.calendar_archive(p_id bigint, p_archived boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.calendars;
begin
  select * into v from public.calendars k where k.id = p_id for update;
  if not found or not private.has_client_access(v.client_id) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  perform private.calendar_may_edit(v.client_id, case when v.type = 'personal' then v.owner_user_id end);
  update public.calendars k set active = not p_archived where k.id = p_id;
end;
$$;

-- Replaces who takes the calendar's bookings: [{user_id, schedule_id, priority?, daily_max?}]. Each person works on the client (CR038)
-- and books on a schedule of their own or of the business (BK012); a personal calendar has its person only (BK007).
create function public.calendar_members_set(p_calendar bigint, p_members jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.calendars;
begin
  select * into v from public.calendars k where k.id = p_calendar for update;
  if not found or not private.has_client_access(v.client_id) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  perform private.calendar_may_edit(v.client_id, case when v.type = 'personal' then v.owner_user_id end);
  if jsonb_typeof(p_members) is distinct from 'array' or jsonb_array_length(p_members) > 50
     or exists (select 1 from jsonb_array_elements(p_members) e where jsonb_typeof(e) <> 'object') then
    raise exception 'members are a list of up to 50' using errcode = '22023';
  end if;
  if v.type = 'personal' and exists (select 1 from jsonb_array_elements(p_members) e where (e ->> 'user_id')::uuid is distinct from v.owner_user_id) then
    raise exception 'a personal calendar has its person only' using errcode = 'BK007';
  end if;
  if exists (select 1 from jsonb_array_elements(p_members) e
             where not exists (select 1 from public.availability_schedules s
                               where s.client_id = v.client_id and s.id = (e ->> 'schedule_id')::bigint
                                 and (s.owner_user_id is null or s.owner_user_id = (e ->> 'user_id')::uuid))) then
    raise exception 'a schedule of this person or of the business' using errcode = 'BK012';
  end if;
  delete from public.calendar_members m where m.calendar_id = p_calendar;
  insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id, priority, daily_max)
  select v.client_id, p_calendar, (e ->> 'user_id')::uuid, (e ->> 'schedule_id')::bigint, coalesce((e ->> 'priority')::smallint, 1),
         (e ->> 'daily_max')::int
  from jsonb_array_elements(p_members) e;
end;
$$;

-- Creates (p_id null) or replaces a service; owners and admins. Returns its id.
create function public.service_save(p_client_id bigint, p_id bigint, p_service jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  r public.services;
  v_id bigint;
begin
  perform private.require_client_admin(p_client_id);
  if jsonb_typeof(p_service) is distinct from 'object' then
    raise exception 'a service is an object' using errcode = '22023';
  end if;
  r := jsonb_populate_record(null::public.services, p_service);
  if p_id is null then
    insert into public.services (client_id, name, description, duration_min, price_cents, deposit_percent_bp, active, sort)
    values (p_client_id, r.name, r.description, r.duration_min, r.price_cents, r.deposit_percent_bp, coalesce(r.active, true), coalesce(r.sort, 0))
    returning id into v_id;
  else
    update public.services s
    set name = r.name, description = r.description, duration_min = r.duration_min, price_cents = r.price_cents,
        deposit_percent_bp = r.deposit_percent_bp, active = coalesce(r.active, true), sort = coalesce(r.sort, 0)
    where s.client_id = p_client_id and s.id = p_id
    returning s.id into v_id;
    if v_id is null then
      raise exception 'service not found' using errcode = 'BK010';
    end if;
  end if;
  return v_id;
end;
$$;

-- Deletes a service; its appointments and calendars keep going without it (on delete set null).
create function public.service_delete(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
begin
  select s.client_id into v_client from public.services s where s.id = p_id;
  if v_client is null or not private.has_client_access(v_client) then
    raise exception 'service not found' using errcode = 'BK010';
  end if;
  perform private.require_client_admin(v_client);
  delete from public.services s where s.id = p_id;
end;
$$;

-- Creates (p_id null) or replaces a schedule: {name, timezone, owner_user_id (null: the business's), rules: [{weekday, opens, closes}]},
-- up to 3 ranges a day that never overlap (BK009). Staff: schedules of their own only. Returns its id.
create function public.schedule_save(p_client_id bigint, p_id bigint, p_schedule jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid;
  v_old public.availability_schedules;
  v_tz text := p_schedule ->> 'timezone';
  v_id bigint;
  v_rule jsonb;
begin
  perform private.require_client_access(p_client_id);
  if jsonb_typeof(p_schedule) is distinct from 'object' or jsonb_typeof(p_schedule -> 'rules') is distinct from 'array'
     or jsonb_array_length(p_schedule -> 'rules') > 21 then
    raise exception 'a schedule is an object with up to 21 ranges' using errcode = '22023';
  end if;
  v_owner := (p_schedule ->> 'owner_user_id')::uuid;
  if p_id is not null then
    select * into v_old from public.availability_schedules s where s.client_id = p_client_id and s.id = p_id for update;
    if not found then
      raise exception 'schedule not found' using errcode = 'BK010';
    end if;
    perform private.calendar_may_edit(p_client_id, v_old.owner_user_id);
  end if;
  perform private.calendar_may_edit(p_client_id, v_owner);
  if v_tz is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v_tz) then
    raise exception 'choose a time zone' using errcode = '22023';
  end if;
  for v_rule in select x from jsonb_array_elements(p_schedule -> 'rules') x loop
    if jsonb_typeof(v_rule) <> 'object' or (v_rule ->> 'weekday') !~ '^[0-6]$'
       or coalesce(v_rule ->> 'opens', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or coalesce(v_rule ->> 'closes', '') !~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$'
       or (v_rule ->> 'closes')::time <= (v_rule ->> 'opens')::time then
      raise exception 'a range needs a day and an opening before its closing' using errcode = 'BK009';
    end if;
  end loop;
  if exists (select 1 from jsonb_array_elements(p_schedule -> 'rules') with ordinality a (v, n),
                           jsonb_array_elements(p_schedule -> 'rules') with ordinality b (v, n)
             where a.n <> b.n and a.v ->> 'weekday' = b.v ->> 'weekday'
               and (b.v ->> 'opens')::time < (a.v ->> 'closes')::time and (a.v ->> 'opens')::time < (b.v ->> 'closes')::time)
     or exists (select 1 from jsonb_array_elements(p_schedule -> 'rules') a group by a ->> 'weekday' having count(*) > 3) then
    raise exception 'ranges of one day overlap' using errcode = 'BK009';
  end if;
  if p_id is null then
    insert into public.availability_schedules (client_id, owner_user_id, name, timezone)
    values (p_client_id, v_owner, p_schedule ->> 'name', v_tz)
    returning id into v_id;
  else
    update public.availability_schedules s set owner_user_id = v_owner, name = p_schedule ->> 'name', timezone = v_tz
    where s.id = p_id returning s.id into v_id;
    delete from public.availability_rules r where r.schedule_id = p_id;
  end if;
  insert into public.availability_rules (client_id, schedule_id, weekday, opens, closes)
  select p_client_id, v_id, (e ->> 'weekday')::smallint, (e ->> 'opens')::time, (e ->> 'closes')::time
  from jsonb_array_elements(p_schedule -> 'rules') e;
  return v_id;
end;
$$;

-- Deletes a schedule no calendar books on (BK011 otherwise); its rules and overrides go with it.
create function public.schedule_delete(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.availability_schedules;
begin
  select * into v from public.availability_schedules s where s.id = p_id for update;
  if not found or not private.has_client_access(v.client_id) then
    raise exception 'schedule not found' using errcode = 'BK010';
  end if;
  perform private.calendar_may_edit(v.client_id, v.owner_user_id);
  if exists (select 1 from public.calendar_members m where m.client_id = v.client_id and m.schedule_id = p_id) then
    raise exception 'a calendar books on this schedule' using errcode = 'BK011';
  end if;
  delete from public.availability_schedules s where s.id = p_id;
end;
$$;

-- Creates (p_id null) or replaces an override of a schedule: {label?, starts_on, ends_on, weekday?, every_2_weeks?, closed, opens?,
-- closes?}. The table's checks hold the shape. Returns its id.
create function public.override_save(p_schedule_id bigint, p_id bigint, p_override jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v public.availability_schedules;
  r public.availability_overrides;
  v_id bigint;
begin
  select * into v from public.availability_schedules s where s.id = p_schedule_id;
  if not found or not private.has_client_access(v.client_id) then
    raise exception 'schedule not found' using errcode = 'BK010';
  end if;
  perform private.calendar_may_edit(v.client_id, v.owner_user_id);
  if jsonb_typeof(p_override) is distinct from 'object' then
    raise exception 'an override is an object' using errcode = '22023';
  end if;
  r := jsonb_populate_record(null::public.availability_overrides, p_override);
  if p_id is null then
    insert into public.availability_overrides (client_id, schedule_id, label, starts_on, ends_on, weekday, every_2_weeks, closed, opens, closes)
    values (v.client_id, p_schedule_id, r.label, r.starts_on, r.ends_on, r.weekday, coalesce(r.every_2_weeks, false), coalesce(r.closed, true),
            r.opens, r.closes)
    returning id into v_id;
  else
    update public.availability_overrides o
    set label = r.label, starts_on = r.starts_on, ends_on = r.ends_on, weekday = r.weekday, every_2_weeks = coalesce(r.every_2_weeks, false),
        closed = coalesce(r.closed, true), opens = r.opens, closes = r.closes
    where o.schedule_id = p_schedule_id and o.id = p_id
    returning o.id into v_id;
    if v_id is null then
      raise exception 'override not found' using errcode = 'BK010';
    end if;
  end if;
  return v_id;
end;
$$;

create function public.override_delete(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.availability_schedules;
begin
  select s.* into v from public.availability_overrides o join public.availability_schedules s on s.id = o.schedule_id where o.id = p_id;
  if not found or not private.has_client_access(v.client_id) then
    raise exception 'override not found' using errcode = 'BK010';
  end if;
  perform private.calendar_may_edit(v.client_id, v.owner_user_id);
  delete from public.availability_overrides o where o.id = p_id;
end;
$$;

-- ---------------------------------------------------------------- 3. the slot engine

-- Free starts of the calendar from p_from up to p_to (at most 62 days, and the hour of an autumn change, BK004), in UTC, one row (day, starts_at, member, null) per member
-- who is free; and one row (day, null, null, reason) for each day of p_tz with none. Only p_member's when named; p_service sets the
-- length (a calendar with one service: that one); p_ignore leaves one appointment out (a move re-checks its own new time); p_len, when set,
-- is the length whatever the services say (a move keeps the appointment's own length; a booking passes the length it books).
--  * Hours: each member's schedule in its time zone. A date with an override that closes it has none; one with custom-hours overrides has
--    those ranges instead of the weekly rules (an override applies from starts_on to ends_on, on its weekday when set, and with
--    every_2_weeks on the anchor starts_on and every 14 days after). A range starting on a client closed day (in the client's zone, as the
--    send gate reads them) is dropped.
--  * Steps: by slot_interval from each range's start; a start fits when [start - buffer_before, start + length + buffer_after] is inside it.
--  * Conflicts: the member's appointments of the client that are not cancelled, any calendar, each widened by the same buffers.
--  * Limits: start >= now + min_notice; start <= now + max_days_ahead days; fewer than daily_cap of the calendar's appointments that day
--    (the client's zone), and fewer than the member's daily_max (else daily_cap) of their appointments on it that day (the schedule's zone).
--  * Reasons, in this order: "Past" (the day is over), "Past the booking window" (the day starts after it), "Closed" (a client closed day),
--    "Off this day" (no hours), "Too soon to book" (every start too soon, or before the asked time), "Past the booking window" (every start
--    too late, or after the asked range), else "Fully booked". Review m3: the starts counted are the whole asked day's, so a day asked from
--    after its hours reads "Too soon to book", never "Off this day".
--  * Review n2: on an autumn change day, a range opening inside the repeated hour (1:00 to 2:00 in America/Chicago) opens at its second,
--    standard-time occurrence (PostgreSQL reads an ambiguous local time as standard time), so 01:00 to 04:00 has 3 one-hour starts, not 4.
-- ponytail: an appointment only blocks starts within 2 days after its own start (index range); longer ones, which booking never makes,
-- block their first 2 days only.
create function private.calendar_slots_for(p_calendar bigint, p_from timestamptz, p_to timestamptz, p_tz text, p_member uuid default null,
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
           count(f.s) filter (where f.asked and not (f.too_soon or f.too_far or f.taken or f.capped)) as free,
           bool_and(f.too_soon or f.s < p_from) as all_soon, -- a start before the asked time counts as too soon (review m3)
           bool_and(f.too_far or f.s >= p_to) as all_far
    from asked a left join flagged f on f.asked_day = a.asked_day
    group by a.asked_day
  )
  select f.asked_day, f.s, f.user_id, null::text
  from flagged f
  where f.asked and not (f.too_soon or f.too_far or f.taken or f.capped)
  union all
  select p.asked_day, null::timestamptz, null::uuid,
         case
           when (p.asked_day + 1)::timestamp at time zone p_tz <= now() then 'Past'
           when p.asked_day::timestamp at time zone p_tz > v_latest then 'Past the booking window'
           when private.closed_until(c.client_id, (p.asked_day + time '12:00') at time zone v_client_tz) is not null then 'Closed'
           when p.n = 0 then 'Off this day'
           when p.all_soon then 'Too soon to book'
           when p.all_far then 'Past the booking window'
           else 'Fully booked'
         end
  from per_day p
  where p.free = 0
  order by 1, 2, 3;
end;
$$;
revoke execute on function private.calendar_slots_for(bigint, timestamptz, timestamptz, text, uuid, bigint, bigint, interval) from public, anon, authenticated, service_role;
grant execute on function private.calendar_slots_for(bigint, timestamptz, timestamptz, text, uuid, bigint, bigint, interval) to authenticated, service_role;

-- Members: the free times of a calendar of a client they reach. Security invoker; the body is an SQL-standard one (begin atomic), so its
-- names are bound when it is made and the member needs no access to private; calendar_slots_for refuses a calendar of a client the
-- member does not reach (BK002, the same as one that does not exist).
create function public.calendar_slots(p_calendar bigint, p_from timestamptz, p_to timestamptz, p_tz text, p_member uuid default null,
                                      p_service bigint default null)
returns table (day date, starts_at timestamptz, member uuid, reason text)
language sql stable set search_path = ''
begin atomic
  select f.day, f.starts_at, f.member, f.reason from private.calendar_slots_for(p_calendar, p_from, p_to, p_tz, p_member, p_service) f;
end;

-- The service role (the public booking page, R5b): the same times, for any calendar that is on.
create function public.calendar_slots_service(p_calendar bigint, p_from timestamptz, p_to timestamptz, p_tz text, p_member uuid default null,
                                              p_service bigint default null)
returns table (day date, starts_at timestamptz, member uuid, reason text)
language sql stable set search_path = ''
begin atomic
  select f.day, f.starts_at, f.member, f.reason from private.calendar_slots_for(p_calendar, p_from, p_to, p_tz, p_member, p_service) f;
end;

-- ---------------------------------------------------------------- 4. booking

-- Takes, in one order for every caller (sorted keys, so two never wait on each other), the advisory lock of each person in p_members, and
-- the calendar's day in the client's zone when it has a daily cap. Held until the transaction ends. Review I2: one key per person, whatever
-- the calendar, its schedule's zone or the days the span touches, so any two bookings, moves or cancellations of one person run one after
-- the other: across midnight, across time zones and across calendars alike, and their daily max is counted under it too.
-- ponytail: one lock per person serialises all of that person's bookings (each a few ms); per-day keys would have to cover every zone's days.
create function private.booking_locks(p_calendar public.calendars, p_members uuid[], p_starts_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  k bigint;
begin
  for k in
    select distinct x.k from (
      select hashtextextended('booking:' || m::text, 0) as k from unnest(p_members) m
      union all
      select hashtextextended('booking-calendar:' || p_calendar.id || ':' || (p_starts_at at time zone c.timezone)::date, 0)
      from public.clients c where c.id = p_calendar.client_id and p_calendar.daily_cap is not null
    ) x
    order by x.k
  loop
    perform pg_advisory_xact_lock(k);
  end loop;
end;
$$;
revoke execute on function private.booking_locks(public.calendars, uuid[], timestamptz) from public, anon, authenticated, service_role;

-- Books p_starts_at on a calendar; returns the appointment's id. Members (booked_via 'staff') on a calendar of a client they reach; the
-- service role ('booking_page' or 'ai'). The contact: p_contact of the client, or p_new {name, phone (E.164), email} matched in the client
-- by phone or email (never changed: a timeline note lists what differs) or made with source 'booking'. A personal or service-menu calendar
-- books p_member, or its first member free then (by priority); round robin and class come later (BK003). Inside the locks the slot is
-- checked again with private.calendar_slots_for: taken is BK001 'SLOT_TAKEN', and nothing is written. The title is the service's name,
-- else the calendar's; p_deal links the deal (the client's).
create function public.appointment_book(p_calendar bigint, p_starts_at timestamptz, p_contact bigint default null, p_new jsonb default null,
                                        p_service bigint default null, p_member uuid default null, p_booked_via text default 'staff',
                                        p_notes text default null, p_deal bigint default null, p_timezone text default null)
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
begin
  select * into c from public.calendars k where k.id = p_calendar;
  if not found or not c.active or (v_role = 'authenticated' and not private.has_client_access(c.client_id)) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if (v_role = 'authenticated' and p_booked_via is distinct from 'staff')
     or (v_role <> 'authenticated' and coalesce(p_booked_via, '') not in ('staff', 'booking_page', 'ai')) then
    raise exception 'not a way this app books' using errcode = '22023';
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

-- An appointment that is still booked or confirmed, of a client the caller reaches (members) or of any client (the service role); BK006
-- for any other, the same as one that does not exist. Locked for the change.
create function private.appointment_for_change(p_id bigint) returns public.appointments
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments;
begin
  select * into v from public.appointments a where a.id = p_id for update;
  if not found or v.status not in ('booked', 'confirmed')
     or (current_setting('role', true) = 'authenticated' and not private.has_client_access(v.client_id)) then
    raise exception 'appointment not found' using errcode = 'BK006';
  end if;
  return v;
end;
$$;
revoke execute on function private.appointment_for_change(bigint) from public, anon, authenticated, service_role;

-- Moves an appointment to p_starts_at, keeping its length and its person. One of a calendar is checked again inside the same locks as a
-- booking, with its own length (review I1: never what its service says today) and its own old time left out: taken is BK001. The appointments trigger emits appointment.changed, so waits on its start move.
create function public.appointment_move(p_id bigint, p_starts_at timestamptz) returns void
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
      raise exception 'SLOT_TAKEN' using errcode = 'BK001';
    end if;
  end if;
  update public.appointments a set starts_at = p_starts_at, ends_at = p_starts_at + (v.ends_at - v.starts_at) where a.id = p_id;
end;
$$;

-- Cancels an appointment that is booked or confirmed, with an optional reason, under the same locks (a booking of that time waits for it).
-- The appointments trigger emits appointment.cancelled with late.
create function public.appointment_cancel(p_id bigint, p_reason text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments := private.appointment_for_change(p_id);
  c public.calendars;
begin
  if v.calendar_id is not null and v.assigned_user_id is not null then
    select * into c from public.calendars k where k.id = v.calendar_id;
    perform private.booking_locks(c, array[v.assigned_user_id], v.starts_at);
  end if;
  update public.appointments a set status = 'cancelled', cancel_reason = nullif(btrim(left(p_reason, 300)), '') where a.id = p_id;
end;
$$;

-- ---------------------------------------------------------------- 5. staff alerts (EN368 #3)

-- The assigned person hears of a booking (or of becoming its person), a move and a cancellation, in the app, unless they made the change.
-- Seam for R5a-3: email and text per the person's alert settings go here too, through the send gate.
create function private.appointment_alerts() returns trigger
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
                when 'moved' then format('Appointment moved: %s, %s, now %s', new.title, v_who, v_when)
                else format('Appointment cancelled: %s, %s, %s', new.title, v_who, v_when) end,
    '/clients/' || new.client_id || '/contacts/' || new.contact_id,
    'appointment:' || new.id || ':' || v_kind || ':' || new.assigned_user_id || ':' || (extract(epoch from clock_timestamp()) * 1000000)::bigint);
  return null;
end;
$$;
revoke execute on function private.appointment_alerts() from public, anon, authenticated, service_role;
create trigger appointment_alerts after insert or update of starts_at, status, assigned_user_id on public.appointments
  for each row execute function private.appointment_alerts();

-- ---------------------------------------------------------------- grants

revoke execute on function public.calendar_save(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.calendar_archive(bigint, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.calendar_members_set(bigint, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.service_save(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.service_delete(bigint) from public, anon, authenticated, service_role;
revoke execute on function public.schedule_save(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.schedule_delete(bigint) from public, anon, authenticated, service_role;
revoke execute on function public.override_save(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.override_delete(bigint) from public, anon, authenticated, service_role;
revoke execute on function public.calendar_slots(bigint, timestamptz, timestamptz, text, uuid, bigint) from public, anon, authenticated, service_role;
revoke execute on function public.calendar_slots_service(bigint, timestamptz, timestamptz, text, uuid, bigint) from public, anon, authenticated, service_role;
revoke execute on function public.appointment_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, text, bigint, text) from public, anon, authenticated, service_role;
revoke execute on function public.appointment_move(bigint, timestamptz) from public, anon, authenticated, service_role;
revoke execute on function public.appointment_cancel(bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.calendar_save(bigint, bigint, jsonb) to authenticated;
grant execute on function public.calendar_archive(bigint, boolean) to authenticated;
grant execute on function public.calendar_members_set(bigint, jsonb) to authenticated;
grant execute on function public.service_save(bigint, bigint, jsonb) to authenticated;
grant execute on function public.service_delete(bigint) to authenticated;
grant execute on function public.schedule_save(bigint, bigint, jsonb) to authenticated;
grant execute on function public.schedule_delete(bigint) to authenticated;
grant execute on function public.override_save(bigint, bigint, jsonb) to authenticated;
grant execute on function public.override_delete(bigint) to authenticated;
grant execute on function public.calendar_slots(bigint, timestamptz, timestamptz, text, uuid, bigint) to authenticated;
grant execute on function public.calendar_slots_service(bigint, timestamptz, timestamptz, text, uuid, bigint) to service_role;
grant execute on function public.appointment_book(bigint, timestamptz, bigint, jsonb, bigint, uuid, text, text, bigint, text) to authenticated, service_role;
grant execute on function public.appointment_move(bigint, timestamptz) to authenticated, service_role;
grant execute on function public.appointment_cancel(bigint, text) to authenticated, service_role;

-- ---------------------------------------------------------------- 7. packs: services and the "Book a visit" calendar

-- The pack's services the client has none of by that name yet (no price: the owner sets it), in the pack's order, and one service-menu
-- calendar "Book a visit" offering them (once; no member yet: Settings, Calendars adds the people). apply_pack (security invoker, so it
-- cannot reach private) calls it for owners and admins; the pack must be the client's, and its definition is read here, so a direct call
-- adds nothing an admin could not add through service_save and calendar_save.
create function public.apply_pack_services(p_client_id bigint, p_pack_key text, p_pack_version int) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_services jsonb;
begin
  perform private.require_client_admin(p_client_id);
  select p.definition -> 'services' into v_services
  from public.packs p join public.clients c on c.pack_key = p.key
  where c.id = p_client_id and p.key = p_pack_key and p.version = p_pack_version;
  if jsonb_typeof(v_services) is distinct from 'array' or jsonb_array_length(v_services) = 0 then
    return;
  end if;
  insert into public.services (client_id, name, duration_min, sort)
  select p_client_id, s.value ->> 'name', (s.value ->> 'duration_min')::int, (s.ordinality - 1)::int
  from jsonb_array_elements(v_services) with ordinality s (value, ordinality)
  on conflict (client_id, name) do nothing;
  insert into public.calendars (client_id, name, slug, type, duration_min)
  values (p_client_id, 'Book a visit', 'book-a-visit', 'service_menu', (v_services -> 0 ->> 'duration_min')::int)
  on conflict (client_id, slug) do nothing;
end;
$$;
revoke execute on function public.apply_pack_services(bigint, text, int) from public, anon, authenticated, service_role;
grant execute on function public.apply_pack_services(bigint, text, int) to authenticated;

-- apply_pack, re-created from its newest body (20261017065032_conversation_composer.sql) with one addition: the pack's services and its
-- calendar (apply_pack_services). Grants restated.
create or replace function public.apply_pack(p_client_id bigint, p_pack_key text, p_pack_version int) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_def jsonb;
  v_pack_key text;
  v_tags text[];
  v_new_tags text[];
  v_next_pipeline int;
  v_pipelines int;
  v_stages int;
  v_fields int;
  v_segments int;
  v_key text;
  v_name text;
  v_definition jsonb;
  v_workflow_id bigint;
  v_updated_at timestamptz;
  v_email text;
  v_sms text;
  v_needs text[];
begin
  -- Lock the client row so two applies on one client run one after the other (tag_options is read-modify-write).
  -- Row-level security hides other agencies' clients, and clients the caller has no MFA access to, from this select.
  select pack_key, tag_options into v_pack_key, v_tags from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'client not found';
  end if;

  select definition into v_def from public.packs where key = p_pack_key and version = p_pack_version;
  if not found then
    raise exception 'pack not found';
  end if;

  if v_pack_key is not null and v_pack_key <> p_pack_key then
    raise exception 'client already uses pack %', v_pack_key;
  end if;

  -- Each insert numbers only the rows it adds (the where not exists), after the list's current maximum.
  -- jsonb_array_elements is strict: a pack without that list yields no rows.
  select coalesce(max(position) + 1, 0) into v_next_pipeline from public.pipelines where client_id = p_client_id;

  insert into public.pipelines (client_id, key, name, position)
  select p_client_id, p.value ->> 'key', p.value ->> 'name',
         v_next_pipeline + (row_number() over (order by p.ordinality))::int - 1
  from jsonb_array_elements(v_def -> 'pipelines') with ordinality p (value, ordinality)
  where not exists (
    select 1 from public.pipelines e where e.client_id = p_client_id and e.key = p.value ->> 'key')
  on conflict (client_id, key) do nothing;
  get diagnostics v_pipelines = row_count;

  -- The checklist is copied like every other column: only for the stages this apply adds (ruling 19).
  insert into public.pipeline_stages (client_id, pipeline_id, key, name, position, kind, checklist)
  select p_client_id, pl.id, s.value ->> 'key', s.value ->> 'name',
         coalesce(m.next_position, 0) + (row_number() over (partition by pl.id order by s.ordinality))::int - 1,
         s.value ->> 'kind',
         v_def #> array['checklists', p.value ->> 'key', s.value ->> 'key']
  from jsonb_array_elements(v_def -> 'pipelines') p (value)
  cross join lateral jsonb_array_elements(p.value -> 'stages') with ordinality s (value, ordinality)
  join public.pipelines pl on pl.client_id = p_client_id and pl.key = p.value ->> 'key'
  left join lateral (
    select max(e.position) + 1 as next_position from public.pipeline_stages e where e.pipeline_id = pl.id) m on true
  where not exists (
    select 1 from public.pipeline_stages e where e.pipeline_id = pl.id and e.key = s.value ->> 'key')
  on conflict (pipeline_id, key) do nothing;
  get diagnostics v_stages = row_count;

  -- Workflow templates the client has none of yet, each published as version 1 and left switched off (engine Task 17). Its version's
  -- needs are the providers a publish would record (EN63): the template's needs (neededConnectors, filled by loadAllPacks) through
  -- connectionProviders' rule, with the client's sending settings (none yet: Google for email, Twilio for texts).
  select ms.email_provider, ms.sms_provider into v_email, v_sms from public.messaging_settings ms where ms.client_id = p_client_id;
  for v_key, v_name, v_definition, v_needs in
    select t.key, t.value ->> 'name', t.value -> 'definition',
           array(select distinct x.provider collate "C"
                 from (select case n.need
                                when 'email_provider' then case v_email when 'microsoft' then 'microsoft' when 'resend' then 'resend' else 'google' end
                                when 'sms_provider' then coalesce(v_sms, 'twilio')
                                -- not connections: core and webhooks; payments, calendars and e-signatures join when their tasks build them
                                when 'core' then null when 'webhooks' then null
                                when 'payment_provider' then null when 'calendar_provider' then null when 'esign_provider' then null
                                else n.need
                              end as provider
                       from jsonb_array_elements_text(coalesce(t.value -> 'needs', '[]')) n (need)) x
                 where x.provider is not null
                 order by 1)
    from jsonb_each(coalesce(v_def -> 'workflows', '{}')) t
    where not exists (select 1 from public.workflows w where w.client_id = p_client_id and w.key = t.key)
    order by t.key
  loop
    insert into public.workflows (client_id, key, name, draft) values (p_client_id, v_key, v_name, v_definition)
    returning id, updated_at into v_workflow_id, v_updated_at;
    perform public.workflow_publish(v_workflow_id, v_updated_at, v_needs);
  end loop;

  -- Task R4a-2: the pack's saved replies the client has none of by that name yet
  insert into public.snippets (client_id, folder, name, body, channel)
  select p_client_id, s.value ->> 'folder', s.value ->> 'name', s.value ->> 'body', coalesce(s.value ->> 'channel', 'any')
  from jsonb_array_elements(coalesce(v_def -> 'snippets', '[]')) s (value)
  on conflict (client_id, name) do nothing;

  -- Fields: an object with no fields yet keeps the pack's array index; otherwise new fields follow its last one.
  insert into public.field_definitions (client_id, object, key, label, type, options, required, position)
  select p_client_id, f.value ->> 'object', f.value ->> 'key', f.value ->> 'label', f.value ->> 'type',
         f.value -> 'options', coalesce((f.value ->> 'required')::boolean, false),
         case when m.next_position is null then (f.ordinality - 1)::int
              else m.next_position + (row_number() over (partition by f.value ->> 'object' order by f.ordinality))::int - 1
         end
  from jsonb_array_elements(v_def -> 'fields') with ordinality f (value, ordinality)
  left join lateral (
    select max(e.position) + 1 as next_position
    from public.field_definitions e where e.client_id = p_client_id and e.object = f.value ->> 'object') m on true
  where not exists (
    select 1 from public.field_definitions e
    where e.client_id = p_client_id and e.object = f.value ->> 'object' and e.key = f.value ->> 'key')
  on conflict (client_id, object, key) do nothing;
  get diagnostics v_fields = row_count;

  insert into public.segments (client_id, key, name, filter)
  select p_client_id, s.value ->> 'key', s.value ->> 'name', coalesce(s.value -> 'filter', '{}')
  from jsonb_array_elements(v_def -> 'segments') s (value)
  on conflict (client_id, key) do nothing;
  get diagnostics v_segments = row_count;

  -- Tags the client lacks, once each, in pack order.
  select coalesce(array_agg(t.tag order by t.first_at), '{}') into v_new_tags
  from (
    select e.tag, min(e.n) as first_at
    from jsonb_array_elements_text(v_def -> 'tags') with ordinality e (tag, n)
    where e.tag <> all (v_tags)
    group by e.tag) t;

  -- greatest() skips nulls, so a client without a pack takes p_pack_version.
  update public.clients
  set pack_key = p_pack_key,
      pack_version = greatest(pack_version, p_pack_version),
      tag_options = tag_options || v_new_tags
  where id = p_client_id;

  -- Task R5a-1: the pack's services and its "Book a visit" calendar, once the client is on the pack
  if jsonb_typeof(v_def -> 'services') = 'array' and jsonb_array_length(v_def -> 'services') > 0 then
    perform public.apply_pack_services(p_client_id, p_pack_key, p_pack_version);
  end if;

  return jsonb_build_object(
    'pipelines', v_pipelines, 'stages', v_stages, 'fields', v_fields, 'segments', v_segments,
    'tags', cardinality(v_new_tags));
end;
$$;
revoke execute on function public.apply_pack(bigint, text, int) from public, anon;
grant execute on function public.apply_pack(bigint, text, int) to authenticated;

-- ---------------------------------------------------------------- 6. the calendar module is core (EN368 #5)

-- As 20261017031624_inbox_core.sql (each body its newest), with 'calendar' among the core keys and out of the plans' includes.

update public.client_plans set addons = array_remove(addons, 'calendar') where 'calendar' = any (addons);
alter table public.client_plans drop constraint client_plans_addons_check;
alter table public.client_plans add constraint client_plans_addons_check check (
  array_position(addons, null) is null
  and cardinality(addons) <= 30
  and addons::text ~ '^\{([a-z][a-z0-9_]*(,[a-z][a-z0-9_]*)*)?\}$'
  and not addons && array['crm', 'automations', 'inbox', 'calendar']);

create or replace function private.default_setup() returns jsonb
language sql immutable set search_path = ''
as $$
  select '{
    "plans": {
      "starter": {"monthly_cents": 49700, "ai_tier": "growth",
                  "includes": ["affiliates", "attribution", "billing", "campaigns", "communities", "courses", "gift_cards",
                               "integrations", "online_store", "website_forms"]},
      "growth": {"monthly_cents": 99700, "ai_tier": "unlimited",
                 "includes": ["affiliates", "attribution", "billing", "campaigns", "communities", "courses", "gift_cards",
                              "integrations", "online_store", "website_forms"]},
      "complete": {"monthly_cents": 229700, "ai_tier": "unlimited",
                   "includes": ["affiliates", "attribution", "billing", "campaigns", "communities", "courses", "gift_cards",
                                "integrations", "online_store", "website_forms"]}},
    "ai": {
      "growth": {"name": "AI Plus", "monthly_cents": 5000, "includes": ["ai_agents"], "caps": {"ai_messages": 1500, "ai_voice_minutes": 300}},
      "unlimited": {"name": "AI Pro", "monthly_cents": 9700, "includes": ["ai_agents"], "caps": {"ai_messages": 5000, "ai_voice_minutes": 1500}}},
    "addon_prices": {"ai_agents": {"monthly_cents": null, "setup_cents": 49700}, "white_label": {"monthly_cents": 4900, "setup_cents": 29700}}
  }'::jsonb;
$$;

create or replace function private.client_setup(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_agency_id bigint;
  v_row public.client_plans;
  v_offer jsonb;
  v_plan jsonb;
  v_tier text;
  v_locations int;
  v_metrics text[];
  v_fee numeric;
begin
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id;
  if not found then
    return null;
  end if;
  select * into v_row from public.client_plans p where p.client_id = p_client_id;
  v_offer := private.offer_setup(v_agency_id);
  v_plan := v_offer -> 'plans' -> v_row.plan_key;
  v_tier := coalesce(v_row.ai_tier, v_plan ->> 'ai_tier');
  select greatest(1, count(*)) into v_locations from public.locations l where l.client_id = p_client_id;
  v_metrics := array(select distinct c.key from jsonb_each(private.default_setup() -> 'ai') t, jsonb_object_keys(t.value -> 'caps') c (key));

  -- A price is a JSON number; null or missing is no price (it adds nothing).
  if jsonb_typeof(v_plan -> 'monthly_cents') = 'number' then
    v_fee := (v_plan -> 'monthly_cents')::numeric
      + coalesce((select sum((v_offer -> 'addon_prices' -> a -> 'monthly_cents')::numeric)
                  from unnest(v_row.addons) a
                  where jsonb_typeof(v_offer -> 'addon_prices' -> a -> 'monthly_cents') = 'number'), 0);
    -- the client's own tier (none: v_row.ai_tier is null and this is skipped)
    if jsonb_typeof(v_offer -> 'ai' -> v_row.ai_tier -> 'monthly_cents') = 'number' then
      v_fee := v_fee + greatest(0, (v_offer -> 'ai' -> v_row.ai_tier -> 'monthly_cents')::numeric
        - case when jsonb_typeof(v_offer -> 'ai' -> (v_plan ->> 'ai_tier') -> 'monthly_cents') = 'number'
               then (v_offer -> 'ai' -> (v_plan ->> 'ai_tier') -> 'monthly_cents')::numeric else 0 end);
    end if;
    v_fee := v_locations * v_fee;
  end if;

  return jsonb_build_object(
    'internal', coalesce(v_row.internal, false),
    'plan_key', v_row.plan_key,
    'ai_tier', v_tier,
    'modules', (select coalesce(jsonb_agg(m.key order by m.key collate "C"), '[]')
                from (select jsonb_array_elements_text(coalesce(v_plan -> 'includes', '[]')) as key
                      union select unnest(v_row.addons)
                      union select jsonb_array_elements_text(coalesce(v_offer -> 'ai' -> v_tier -> 'includes', '[]'))) m
                where m.key not in ('crm', 'automations', 'inbox', 'calendar')),
    'caps', case
      when coalesce(v_row.internal, false) then (select jsonb_object_agg(k, 'null'::jsonb) from unnest(v_metrics) k)
      when v_tier is null then (select jsonb_object_agg(k, 0) from unnest(v_metrics) k)
      else (select jsonb_object_agg(c.key, case when jsonb_typeof(c.value) = 'number' then to_jsonb(c.value::numeric * v_locations) else 'null' end)
            from jsonb_each(v_offer -> 'ai' -> v_tier -> 'caps') c)
    end,
    'fee_cents', to_jsonb(v_fee));
end;
$$;

create or replace function private.client_has_module(p_client_id bigint, p_module text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_module is null then
    return false;
  end if;
  if p_module in ('crm', 'automations', 'inbox', 'calendar') then
    return true;
  end if;
  if exists (select 1 from public.client_plans p where p.client_id = p_client_id and p.internal) then
    return true;
  end if;
  return coalesce((select (s.v -> 'modules') ? p_module from private.client_setup(p_client_id) as s (v)), false);
end;
$$;

create or replace function public.client_entitlements(p_client_ids bigint[])
returns table (client_id bigint, all_modules boolean, modules text[], usage jsonb)
language sql stable security definer set search_path = ''
as $$
  select c.id,
         (s.setup ->> 'internal')::boolean,
         array(select m.key
               from (select unnest(array['crm', 'automations', 'inbox', 'calendar']) union select jsonb_array_elements_text(s.setup -> 'modules')) m (key)
               order by m.key collate "C"),
         coalesce((select jsonb_object_agg(k.key, jsonb_build_object('used', coalesce(u.used, 0), 'included', k.value))
                   from jsonb_each(s.setup -> 'caps') k
                   left join public.usage_counters u on u.client_id = c.id and u.metric = k.key and u.month = s.month), '{}')
  from public.clients c
  -- offset 0 keeps the planner from pulling the subquery up, which would put client_setup back in each of the three columns that read it
  cross join lateral (select private.client_setup(c.id) as setup, private.usage_month(c.id) as month offset 0) s
  where c.id = any (p_client_ids)
    and ((select auth.role()) = 'service_role' or c.id = any (array(select private.accessible_client_ids())))
  order by c.id;
$$;

create or replace function public.client_plan_set(p_client_id bigint, p_plan_key text, p_addons text[], p_ai_tier text, p_use_plan_fee boolean)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_agency_id bigint;
  v_old public.client_plans;
  v_addons text[];
  v_key text;
  v_fee jsonb;
begin
  perform private.require_client_admin(p_client_id);
  if p_plan_key is null or p_plan_key not in ('starter', 'growth', 'complete') then
    raise exception 'Choose a plan.' using errcode = '22023';
  end if;
  if p_ai_tier is not null and p_ai_tier not in ('growth', 'unlimited') then
    raise exception 'Choose an AI tier, or none.' using errcode = '22023';
  end if;
  if p_addons is null or array_position(p_addons, null) is not null or cardinality(p_addons) > 30
     or cardinality(p_addons) <> (select count(distinct a) from unnest(p_addons) a)
     or p_addons && array['crm', 'automations', 'inbox', 'calendar']
     or exists (select 1 from unnest(p_addons) a where a !~ '^[a-z][a-z0-9_]*$') then
    raise exception 'Choose each add-on once, from the modules outside the core.' using errcode = '22023';
  end if;

  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id for no key update;
  select * into v_old from public.client_plans p where p.client_id = p_client_id;
  v_addons := array(select a from unnest(p_addons) a order by a collate "C");

  insert into public.client_plans as p (client_id, plan_key, addons, ai_tier, updated_by)
  values (p_client_id, p_plan_key, v_addons, p_ai_tier, v_actor)
  on conflict (client_id) do update set plan_key = excluded.plan_key, addons = excluded.addons, ai_tier = excluded.ai_tier,
    updated_by = excluded.updated_by
  where (p.plan_key, p.addons, p.ai_tier) is distinct from (excluded.plan_key, excluded.addons, excluded.ai_tier);

  if v_old.plan_key is distinct from p_plan_key then
    perform private.audit(v_agency_id, p_client_id, 'plan.assigned', 'client_plans', p_client_id::text,
      jsonb_build_object('plan_key', v_old.plan_key), jsonb_build_object('plan_key', p_plan_key), v_actor);
  end if;
  for v_key in select a from unnest(v_addons) a where a <> all (coalesce(v_old.addons, '{}')) order by a collate "C" loop
    perform private.audit(v_agency_id, p_client_id, 'plan.addon_added', 'client_plans', p_client_id::text,
      null, jsonb_build_object('module', v_key), v_actor);
  end loop;
  for v_key in select a from unnest(v_old.addons) a where a <> all (v_addons) order by a collate "C" loop
    perform private.audit(v_agency_id, p_client_id, 'plan.addon_removed', 'client_plans', p_client_id::text,
      jsonb_build_object('module', v_key), null, v_actor);
  end loop;
  if v_old.ai_tier is distinct from p_ai_tier then
    perform private.audit(v_agency_id, p_client_id, 'plan.ai_tier_set', 'client_plans', p_client_id::text,
      jsonb_build_object('ai_tier', v_old.ai_tier), jsonb_build_object('ai_tier', p_ai_tier), v_actor);
  end if;

  -- an own account is never billed (spec §10; PL10): no fee, whatever p_use_plan_fee says
  if p_use_plan_fee and not coalesce(v_old.internal, false) then
    v_fee := private.client_setup(p_client_id) -> 'fee_cents';
    if jsonb_typeof(v_fee) = 'number' then
      insert into public.client_billing as b (client_id, monthly_fee_cents) values (p_client_id, v_fee::bigint)
      on conflict (client_id) do update set monthly_fee_cents = excluded.monthly_fee_cents
      where b.monthly_fee_cents is distinct from excluded.monthly_fee_cents;
      return true;
    end if;
  end if;
  return false;
end;
$$;

revoke execute on function private.default_setup() from public, anon, authenticated, service_role;
revoke execute on function private.client_setup(bigint) from public, anon, authenticated, service_role;
revoke execute on function private.client_has_module(bigint, text) from public, anon, authenticated, service_role;
revoke execute on function public.client_entitlements(bigint[]) from public, anon;
grant execute on function public.client_entitlements(bigint[]) to authenticated, service_role;
revoke execute on function public.client_plan_set(bigint, text, text[], text, boolean) from public, anon;
grant execute on function public.client_plan_set(bigint, text, text[], text, boolean) to authenticated;
