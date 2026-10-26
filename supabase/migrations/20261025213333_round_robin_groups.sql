-- Task R5c-1 (spec R5c; GHL rows D2, D7; carry C193): round robin, groups, and people who leave a client leave its calendars.
--  1. calendar_groups (D7): several calendars behind one link, /b/<client>/g/<group>. Members read them; owners and admins manage them
--     through calendar_group_save and calendar_group_delete (CR007 otherwise). calendars.group_id joins a calendar to one group.
--  2. Round robin (D2): calendars.rr_mode, 'availability' (by priority) or 'equal'.
--     * private.round_robin_counts: each member's count on the calendar (their bookings that are not cancelled, and those the team
--       cancelled [A], plus joined_count_base) and their bookings made in the last 30 days.
--     * private.round_robin_order: who is first. Availability: the highest priority (1 is the highest), a tie to the fewest bookings in
--       the last 30 days, then the one added first. Equal: the lowest count, a tie to the one added first.
--     * appointment_book (newest body: 20261024120147_google_busy.sql, same signature) books a round robin calendar: under the members'
--       locks it takes them in that order and books the first one free then (the slot engine, so availability, overrides, closed days,
--       appointments on any calendar, Google busy times, buffers and daily_max all count). Two bookers of one start wait for each other
--       and land on two people, or one gets BK001. Class calendars still wait (BK003).
--     * calendar_members_set (newest body: 20261024010036_calendar_settings_fix.sql) keeps the members already on it (their place in line
--       and their count); someone new starts at the lowest count of those who stay (joined_count_base), so they do not take every booking.
--     * appointments.cancelled_by_staff: set when a member cancels (the role is authenticated), cleared when it is on again.
--     * calendar_next_up: who gets the next booking, in order (Settings shows it).
--     * appointment_reassign: owners and admins give a booked appointment ahead to someone else who is free then: no other appointment of
--       theirs overlapping it and no Google busy time (never assigned past either). On a calendar that is on, only to someone on it, whose
--       hours, time off and daily max are checked too (private.calendar_rule_broken with p_reassign: only the notice and the booking window
--       are waived); a broken rule is named (BK014, BK015, BK018) and "Assign anyway" with a reason goes past it (as Book anyway, EN373).
--       For a calendar that is off (a person who left) or none, anyone on the client who is free then. Every reassign is in the audit log
--       (appointment.reassigned: who had it, who has it, and for Assign anyway the reason and the rule). The existing triggers tell the new
--       person and move the Google event (Task R5b-4's job); the person who had it is told it was given away (fix round 1, m8); the time does
--       not change, so no appointment.changed.
--  3. The booking page: private.booking_page_open (newest body: 20261024223817_booking_page.sql) opens round robin calendars too;
--     booking_page_book (newest body: 20261025001057_booking_after.sql, same signature) answers who took the booking ('with', their first
--     name), so only the confirmation says who. public.booking_group_view (service role): the group page's business and calendars, or null
--     for everything else (no oracle).
--  4. calendar_save (newest body: 20261025001057_booking_after.sql) saves rr_mode; the calendars audit trigger lists rr_mode and group_id.
--     Fix round 1 (m9): calendar_save and calendar_archive (newest body: 20261023021619_calendar_settings.sql) refuse to turn on a personal
--     calendar whose person no longer reaches the client (BK027), so C193 is not undone by hand.
--  5. C193: private.calendar_person_left: someone who no longer reaches a client (an owner or admin of its agency, or staff assigned to it)
--     leaves its round robin, service menu and class calendars, and their personal calendar there is turned off. Their appointments stay,
--     with them (the Calendar flags them with Reassign). It runs on every unassign: a client_assignments row deleted (an unassign or a
--     removed member) and, at the end of the transaction, an agency member's role changed or removed (a deferred trigger, so set_member_role's
--     new assignments are in place first). Existing data is put right once below.
-- Codes: BK026 the person is not free then (a reassign); BK027 a departed person's personal calendar turned on. Grants restated for every
-- function made or re-created here; no overloads.

-- ---------------------------------------------------------------- 1. groups

create table public.calendar_groups (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  slug text not null check (char_length(slug) <= 60 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text check (char_length(description) between 1 and 1000),
  active boolean not null default true,
  sort int not null default 0 check (sort between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, slug)
);
create trigger set_updated_at before update on public.calendar_groups for each row execute function private.set_updated_at();
alter table public.calendar_groups enable row level security;
revoke all on public.calendar_groups from anon, authenticated, service_role;
grant select on public.calendar_groups to authenticated;
grant select, insert, update, delete on public.calendar_groups to service_role;
create policy calendar_groups_select on public.calendar_groups for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create trigger audit_settings after insert or update or delete on public.calendar_groups for each row execute function private.audit_settings();

alter table public.calendars
  add column group_id bigint,
  add column rr_mode text not null default 'availability' check (rr_mode in ('availability', 'equal')),
  add constraint calendars_group_fkey foreign key (client_id, group_id) references public.calendar_groups (client_id, id) on delete set null (group_id);
create index calendars_group_idx on public.calendars (client_id, group_id);

drop trigger audit_settings on public.calendars;
-- a save lists every column (calendar_save sets them all; calendar_group_save sets group_id); calendar_archive sets `active` alone and is
-- audited by itself
create trigger audit_settings after insert or delete or update of name, slug, type, owner_user_id, description, service_id, duration_min,
  slot_interval_min, buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind, location_text, color,
  search_listed, confirm_new_bookers, started_leads, questions, allow_cancel, allow_reschedule, change_hours, change_message, rr_mode, group_id
  on public.calendars for each row execute function private.audit_settings();

-- ---------------------------------------------------------------- 2. round robin: counts and order

alter table public.calendar_members add column joined_count_base int not null default 0; -- equal mode: where a member's count starts
alter table public.appointments add column cancelled_by_staff boolean not null default false; -- equal mode counts these [A]

-- A member's cancel (the session's role is authenticated, inside the calendar functions too) is the team's; any other (the customer's link,
-- a text reply, Google, Calendly) is not. On again: cleared.
create function private.appointment_cancel_mark() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.cancelled_by_staff := new.status = 'cancelled' and coalesce(current_setting('role', true), '') = 'authenticated';
  return new;
end;
$$;
revoke execute on function private.appointment_cancel_mark() from public, anon, authenticated, service_role;
create trigger appointment_cancel_mark before update of status on public.appointments
  for each row when (old.status is distinct from new.status) execute function private.appointment_cancel_mark();

-- Each member of calendar c: their priority, when they were added, their count on it (bookings that are not cancelled, or that the team
-- cancelled, plus joined_count_base) and their bookings made on it in the last 30 days (counted the same way).
-- ponytail: counts every appointment of the calendar on each booking (an index range, a few ms); a counter column if a calendar holds
-- hundreds of thousands.
create function private.round_robin_counts(c public.calendars)
returns table (user_id uuid, priority smallint, added timestamptz, member_id bigint, total bigint, recent bigint)
language sql stable security definer set search_path = ''
as $$
  select cm.user_id, cm.priority, cm.created_at, cm.id,
         cm.joined_count_base + count(a.id) filter (where a.status <> 'cancelled' or a.cancelled_by_staff),
         count(a.id) filter (where (a.status <> 'cancelled' or a.cancelled_by_staff) and a.created_at > now() - interval '30 days')
  from public.calendar_members cm
  left join public.appointments a on a.client_id = cm.client_id and a.calendar_id = cm.calendar_id and a.assigned_user_id = cm.user_id
  where cm.client_id = c.client_id and cm.calendar_id = c.id
  group by cm.id;
$$;
revoke execute on function private.round_robin_counts(public.calendars) from public, anon, authenticated, service_role;

-- Who of calendar c gets the next booking, first to last (the first of them free at the time booked takes it).
create function private.round_robin_order(c public.calendars) returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(r.user_id order by case when c.rr_mode = 'equal' then r.total end,
                                               case when c.rr_mode = 'availability' then r.priority end,
                                               case when c.rr_mode = 'availability' then r.recent end,
                                               r.added, r.member_id), '{}')
  from private.round_robin_counts(c) r;
$$;
revoke execute on function private.round_robin_order(public.calendars) from public, anon, authenticated, service_role;

-- Settings → Calendars: who gets the next booking of a calendar of a client the member reaches, in order. BK002 for any other.
create function public.calendar_next_up(p_calendar bigint) returns uuid[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  c public.calendars;
begin
  select * into c from public.calendars k where k.id = p_calendar;
  if not found or not private.has_client_access(c.client_id) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  return private.round_robin_order(c);
end;
$$;
revoke execute on function public.calendar_next_up(bigint) from public, anon, authenticated, service_role;
grant execute on function public.calendar_next_up(bigint) to authenticated;

-- ---------------------------------------------------------------- calendar_save and calendar_members_set

-- As in 20261025001057_booking_after.sql, with rr_mode.
create or replace function public.calendar_save(p_client_id bigint, p_id bigint, p_calendar jsonb) returns bigint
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
  -- fix round 1 (m9): a personal calendar whose person left the client stays off (C193); another person can be given it (owner_guard)
  if p_id is not null and r.type = 'personal' and coalesce(r.active, true) and r.owner_user_id is not distinct from v_old.owner_user_id
     and p_client_id not in (select private.client_ids_of(r.owner_user_id)) then
    raise exception 'its person no longer works on this client' using errcode = 'BK027';
  end if;
  if exists (select 1 from unnest(coalesce(r.questions, '{}')) q (key)
             where not exists (select 1 from public.field_definitions f where f.client_id = p_client_id and f.object = 'contact' and f.key = q.key)) then
    raise exception 'a question is one of the client''s contact fields' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.calendars (client_id, name, slug, type, owner_user_id, description, service_id, duration_min, slot_interval_min,
                                  buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind,
                                  location_text, active, color, search_listed, confirm_new_bookers, started_leads, questions,
                                  allow_cancel, allow_reschedule, change_hours, change_message, rr_mode)
    values (p_client_id, r.name, r.slug, r.type, r.owner_user_id, r.description, r.service_id, coalesce(r.duration_min, 30),
            coalesce(r.slot_interval_min, 30), coalesce(r.buffer_before_min, 0), coalesce(r.buffer_after_min, 0),
            coalesce(r.min_notice_min, 120), coalesce(r.max_days_ahead, 60), r.daily_cap, coalesce(r.location_kind, 'in_person'),
            r.location_text, coalesce(r.active, true), coalesce(r.color, 'blue'), coalesce(r.search_listed, false),
            coalesce(r.confirm_new_bookers, false), coalesce(r.started_leads, true), coalesce(r.questions, '{}'),
            coalesce(r.allow_cancel, true), coalesce(r.allow_reschedule, true), coalesce(r.change_hours, 24), r.change_message,
            coalesce(r.rr_mode, 'availability'))
    returning id into v_id;
  else
    update public.calendars k
    set name = r.name, slug = r.slug, type = r.type, owner_user_id = r.owner_user_id, description = r.description,
        service_id = r.service_id, duration_min = coalesce(r.duration_min, 30), slot_interval_min = coalesce(r.slot_interval_min, 30),
        buffer_before_min = coalesce(r.buffer_before_min, 0), buffer_after_min = coalesce(r.buffer_after_min, 0),
        min_notice_min = coalesce(r.min_notice_min, 120), max_days_ahead = coalesce(r.max_days_ahead, 60), daily_cap = r.daily_cap,
        location_kind = coalesce(r.location_kind, 'in_person'), location_text = r.location_text, active = coalesce(r.active, true),
        color = coalesce(r.color, 'blue'), search_listed = coalesce(r.search_listed, false),
        confirm_new_bookers = coalesce(r.confirm_new_bookers, false), started_leads = coalesce(r.started_leads, true),
        questions = coalesce(r.questions, '{}'), allow_cancel = coalesce(r.allow_cancel, true),
        allow_reschedule = coalesce(r.allow_reschedule, true), change_hours = coalesce(r.change_hours, 24), change_message = r.change_message,
        rr_mode = coalesce(r.rr_mode, 'availability')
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
revoke execute on function public.calendar_save(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.calendar_save(bigint, bigint, jsonb) to authenticated;

-- As in 20261023021619_calendar_settings.sql, except (fix round 1, m9): turning on a personal calendar whose person no longer reaches the
-- client is refused (BK027).
create or replace function public.calendar_archive(p_id bigint, p_archived boolean) returns void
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
  if not p_archived and v.type = 'personal' and v.client_id not in (select private.client_ids_of(v.owner_user_id)) then
    raise exception 'its person no longer works on this client' using errcode = 'BK027';
  end if;
  update public.calendars k set active = not p_archived where k.id = p_id;
  if v.active = p_archived then
    perform private.calendar_audit(v.client_id, case when p_archived then 'calendar.turned_off' else 'calendar.turned_on' end, 'calendars', p_id,
                                   jsonb_build_object('name', v.name, 'active', v.active), jsonb_build_object('name', v.name, 'active', not p_archived));
  end if;
end;
$$;
revoke execute on function public.calendar_archive(bigint, boolean) from public, anon, authenticated, service_role;
grant execute on function public.calendar_archive(bigint, boolean) to authenticated;

-- As in 20261024010036_calendar_settings_fix.sql, except: the members already on the calendar keep their rows (when they were added and
-- their count are their place in line; their schedule, priority and daily max change in place), those left out go, and someone new
-- starts at the lowest count of those who stay (equal mode), whatever they booked on it before.
create or replace function public.calendar_members_set(p_calendar bigint, p_members jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.calendars;
  v_before jsonb;
  v_low bigint;
begin
  select * into v from public.calendars k where k.id = p_calendar for update;
  if not found or not private.has_client_access(v.client_id) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  perform private.calendar_may_edit(v.client_id, case when v.type = 'personal' then v.owner_user_id end);
  if jsonb_typeof(p_members) is distinct from 'array' or jsonb_array_length(p_members) > 50
     or exists (select 1 from jsonb_array_elements(p_members) e where jsonb_typeof(e) <> 'object' or e ->> 'user_id' is null) then
    raise exception 'members are a list of up to 50' using errcode = '22023';
  end if;
  if v.type = 'personal' and exists (select 1 from jsonb_array_elements(p_members) e where (e ->> 'user_id')::uuid is distinct from v.owner_user_id) then
    raise exception 'a personal calendar has its person only' using errcode = 'BK007';
  end if;
  perform 1 from public.availability_schedules s
  where s.client_id = v.client_id and s.id in (select (e ->> 'schedule_id')::bigint from jsonb_array_elements(p_members) e)
  order by s.id
  for share;
  if exists (select 1 from jsonb_array_elements(p_members) e
             where not exists (select 1 from public.availability_schedules s
                               where s.client_id = v.client_id and s.id = (e ->> 'schedule_id')::bigint
                                 and (s.owner_user_id is null or s.owner_user_id = (e ->> 'user_id')::uuid))) then
    raise exception 'a schedule of this person or of the business' using errcode = 'BK012';
  end if;
  v_before := private.calendar_people_audit_row(p_calendar);
  select min(r.total) into v_low from private.round_robin_counts(v) r
  where r.user_id in (select (e ->> 'user_id')::uuid from jsonb_array_elements(p_members) e);
  delete from public.calendar_members m
  where m.calendar_id = p_calendar and m.user_id not in (select (e ->> 'user_id')::uuid from jsonb_array_elements(p_members) e);
  update public.calendar_members m
  set schedule_id = (e ->> 'schedule_id')::bigint, priority = coalesce((e ->> 'priority')::smallint, 1), daily_max = (e ->> 'daily_max')::int
  from jsonb_array_elements(p_members) e
  where m.calendar_id = p_calendar and m.user_id = (e ->> 'user_id')::uuid;
  insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id, priority, daily_max, joined_count_base)
  select v.client_id, p_calendar, (e ->> 'user_id')::uuid, (e ->> 'schedule_id')::bigint, coalesce((e ->> 'priority')::smallint, 1),
         (e ->> 'daily_max')::int,
         (coalesce(v_low, 0) - (select count(*) from public.appointments a
                                where a.client_id = v.client_id and a.calendar_id = p_calendar and a.assigned_user_id = (e ->> 'user_id')::uuid
                                  and (a.status <> 'cancelled' or a.cancelled_by_staff)))::int
  from jsonb_array_elements(p_members) with ordinality e (e, n)
  where not exists (select 1 from public.calendar_members m where m.calendar_id = p_calendar and m.user_id = (e ->> 'user_id')::uuid)
  order by e.n; -- in the list's order: "the one added first" breaks ties
  perform private.calendar_audit(v.client_id, 'settings.calendar_members.update', 'calendars', p_calendar, v_before, private.calendar_people_audit_row(p_calendar));
end;
$$;
revoke execute on function public.calendar_members_set(bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.calendar_members_set(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- booking a round robin calendar

-- As in 20261024120147_google_busy.sql, same signature. New: a round robin calendar books (class calendars still wait, BK003). Without
-- p_member, its members are taken in the calendar's order (private.round_robin_order), read under their locks, so a second booker of the
-- same start counts the first booking: the first of them the slot engine offers that start takes it.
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
  if c.type = 'class' then
    raise exception 'class bookings come later' using errcode = 'BK003';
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
  -- Task R5c-1: a round robin calendar's members in its order, counted under the locks (a booking of the same start that went first is
  -- counted); someone added since the locks were taken is left out of this booking
  if c.type = 'round_robin' and p_member is null then
    v_members := array(select o.m from unnest(private.round_robin_order(c)) with ordinality o (m, n) where o.m = any (v_members) order by o.n);
  end if;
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

-- ---------------------------------------------------------------- reassign

-- As in 20261024031503_calendar_page.sql, except (Task R5c-1 fix round 1, m1): with p_reassign, the notice and the booking window are not
-- rules (BK016, BK017), nor is the calendar's own day cap (the appointment counts there already); the person's hours, a closed day and
-- the person's daily max are. A new parameter, so the old signature is dropped first (no overload); its callers name four arguments.
drop function private.calendar_rule_broken(public.calendars, uuid, timestamptz, interval);
create function private.calendar_rule_broken(c public.calendars, p_member uuid, p_start timestamptz, p_len interval, p_reassign boolean default false)
returns text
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
  if not p_reassign and p_start < now() + make_interval(mins => c.min_notice_min) then
    return 'BK016';
  end if;
  if not p_reassign and p_start > now() + make_interval(days => c.max_days_ahead) then
    return 'BK017';
  end if;
  if (not p_reassign and c.daily_cap is not null and (select count(*) from public.appointments a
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
revoke execute on function private.calendar_rule_broken(public.calendars, uuid, timestamptz, interval, boolean) from public, anon, authenticated, service_role;

-- Owners and admins give booked or confirmed appointment p_id (ahead) to p_member, who must be free then: no other appointment of theirs
-- overlapping it (with the calendar's buffers) and no Google busy time (BK026, never assigned past). A calendar that is on gives it only
-- to someone on it (BK007), whose hours, time off and daily max count too (calendar_rule_broken with p_reassign: the notice and the
-- booking window are waived for a hand-off); a broken rule is named (BK014, BK015, BK018), and p_anyway with p_reason (1 to 300
-- characters) assigns past it, as Book anyway (EN373). A calendar that is off (a person who left) or none: anyone on the client who is
-- free then (Google busy times read without buffers when there is no calendar). Audited as appointment.reassigned; the person who had it
-- is told, unless they gave it away themselves.
create function public.appointment_reassign(p_id bigint, p_member uuid, p_anyway boolean default false, p_reason text default null) returns void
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
     or (c.id is null and private.google_busy_on(v.client_id)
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

-- ---------------------------------------------------------------- groups: save and delete (owners and admins)

-- Creates (p_id null) or replaces a group {name, slug, description, active, sort} and makes its calendars exactly p_calendars (calendars
-- of the client; one in another group moves here). Returns its id. CR007 for staff; BK010 an unknown group; BK002 a calendar that is not
-- the client's; 23505 a link part the client uses already.
create function public.calendar_group_save(p_client_id bigint, p_id bigint, p_group jsonb, p_calendars bigint[]) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  r public.calendar_groups;
  v_id bigint;
  v_ids bigint[] := coalesce(p_calendars, '{}');
begin
  perform private.require_client_access(p_client_id);
  if not private.is_client_admin(p_client_id) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  if jsonb_typeof(p_group) is distinct from 'object' or cardinality(v_ids) > 50 or array_position(v_ids, null) is not null then
    raise exception 'a group is an object, with up to 50 calendars' using errcode = '22023';
  end if;
  r := jsonb_populate_record(null::public.calendar_groups, p_group);
  if (select count(*) from public.calendars k where k.client_id = p_client_id and k.id = any (v_ids)) <> cardinality(array(select distinct unnest(v_ids))) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if p_id is null then
    insert into public.calendar_groups (client_id, name, slug, description, active, sort)
    values (p_client_id, btrim(r.name), r.slug, nullif(btrim(r.description), ''), coalesce(r.active, true), coalesce(r.sort, 0))
    returning id into v_id;
  else
    update public.calendar_groups g
    set name = btrim(r.name), slug = r.slug, description = nullif(btrim(r.description), ''), active = coalesce(r.active, true), sort = coalesce(r.sort, 0)
    where g.client_id = p_client_id and g.id = p_id
    returning g.id into v_id;
    if v_id is null then
      raise exception 'group not found' using errcode = 'BK010';
    end if;
  end if;
  update public.calendars k set group_id = null where k.client_id = p_client_id and k.group_id = v_id and k.id <> all (v_ids);
  update public.calendars k set group_id = v_id where k.client_id = p_client_id and k.id = any (v_ids) and k.group_id is distinct from v_id;
  return v_id;
end;
$$;
revoke execute on function public.calendar_group_save(bigint, bigint, jsonb, bigint[]) from public, anon, authenticated, service_role;
grant execute on function public.calendar_group_save(bigint, bigint, jsonb, bigint[]) to authenticated;

-- Deletes a group; its calendars stay, in no group. CR007 for staff; BK010 for a group the member does not reach (no oracle).
create function public.calendar_group_delete(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  g public.calendar_groups;
begin
  select * into g from public.calendar_groups x where x.id = p_id;
  if not found or not private.has_client_access(g.client_id) then
    raise exception 'group not found' using errcode = 'BK010';
  end if;
  if not private.is_client_admin(g.client_id) then
    raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
  end if;
  delete from public.calendar_groups x where x.id = p_id;
end;
$$;
revoke execute on function public.calendar_group_delete(bigint) from public, anon, authenticated, service_role;
grant execute on function public.calendar_group_delete(bigint) to authenticated;

-- ---------------------------------------------------------------- 3. the booking page

-- As in 20261024223817_booking_page.sql, with round robin calendars (Task R5c-1).
create or replace function private.booking_page_open(c public.calendars) returns boolean
language sql stable set search_path = ''
as $$
  select c.id is not null and c.active and c.type in ('personal', 'round_robin')
     and exists (select 1 from public.clients x where x.id = c.client_id and x.deleted_at is null)
     and exists (select 1 from public.calendar_members m where m.client_id = c.client_id and m.calendar_id = c.id)
     and (c.service_id is null or exists (select 1 from public.services s where s.client_id = c.client_id and s.id = c.service_id and s.active));
$$;
revoke execute on function private.booking_page_open(public.calendars) from public, anon, authenticated, service_role;

-- The first word of a person's name, for a page customers see (never their sign-in address); null when they have no name.
create function private.first_name_of(p_user uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select nullif(left(split_part(btrim(u.raw_user_meta_data ->> 'full_name'), ' ', 1), 60), '') from auth.users u where u.id = p_user;
$$;
revoke execute on function private.first_name_of(uuid) from public, anon, authenticated, service_role;

-- A group's page, by the link's two parts: the business (as booking_page_view shows it), the group's name and description, and the
-- calendars of it the page books (personal and round robin calendars that are on and have people), each with its name, link part,
-- length, price and, for a personal calendar, the person's first name. Null for anything else (an unknown business or group, a group
-- turned off, one with nothing to book, another business's group, a business in Deleted: the same answer).
create function public.booking_group_view(p_client text, p_group text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'client_id', c.id, 'business', c.name, 'timezone', c.timezone,
    'logo_url', (select p.logo_url from public.payment_settings p where p.client_id = c.id and p.logo_url ~ '^https://\S+$'),
    'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'name', g.name, 'description', g.description, 'calendars', l.calendars)
  from public.clients c
  join public.calendar_groups g on g.client_id = c.id and g.slug = p_group and g.active
  cross join lateral (
    select jsonb_agg(jsonb_build_object(
             'slug', k.slug, 'name', k.name, 'description', coalesce(k.description, s.description),
             'duration_min', coalesce(s.duration_min, k.duration_min), 'price_cents', s.price_cents,
             'person', case when k.type = 'personal' then private.first_name_of(k.owner_user_id) end)
           order by k.name, k.id) as calendars
    from public.calendars k
    left join public.services s on s.client_id = k.client_id and s.id = k.service_id
    where k.client_id = c.id and k.group_id = g.id and private.booking_page_open(k)
  ) l
  where c.booking_slug = p_client and c.deleted_at is null and l.calendars is not null;
$$;
revoke execute on function public.booking_group_view(text, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_group_view(text, text) to service_role;

-- As in 20261025001057_booking_after.sql, same signature; new: the answer says who took the booking ('with': their first name, or null),
-- so the booked step can say it while the page never names anyone before (a round robin calendar's person is chosen at booking).
create or replace function public.booking_page_book(p_calendar bigint, p_starts_at timestamptz, p_booker jsonb, p_timezone text, p_evidence jsonb,
                                         p_confirm_hash bytea, p_once_hash bytea default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calendars;
  v_name text;
  v_phone text;
  v_email text;
  v_address text;
  v_notes text;
  v_first text;
  v_reminders boolean;
  v_offers boolean;
  v_contact bigint;
  v_id bigint;
  v_evidence jsonb;
  v_confirm text;
  v_bulk text;
  v_hold boolean;
  v_once private.booking_once;
  v_new boolean;
begin
  select * into c from public.calendars k where k.id = p_calendar;
  if not private.booking_page_open(c) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if jsonb_typeof(p_booker) is distinct from 'object' or jsonb_typeof(coalesce(p_evidence, '{}')) <> 'object' then
    raise exception 'the booker is an object' using errcode = '22023';
  end if;
  v_name := nullif(regexp_replace(btrim(p_booker ->> 'name'), '\s+', ' ', 'g'), '');
  v_phone := nullif(btrim(p_booker ->> 'phone'), '');
  v_email := nullif(btrim(p_booker ->> 'email'), '');
  v_address := nullif(regexp_replace(btrim(p_booker ->> 'address'), '\s+', ' ', 'g'), '');
  v_notes := nullif(btrim(p_booker ->> 'notes'), '');
  v_reminders := coalesce((p_booker -> 'reminders') = 'true'::jsonb, false);
  v_offers := coalesce((p_booker -> 'offers') = 'true'::jsonb, false);
  -- the page asks for all three (the approved mockup)
  if v_name is null or char_length(v_name) > 200 or v_phone is null or v_phone !~ '^\+[1-9][0-9]{1,14}$'
     or v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or (c.location_kind = 'customer_address' and (v_address is null or char_length(v_address) > 300))
     or char_length(v_notes) > 2000 then
    raise exception 'a name, a phone, an email and the address' using errcode = 'BK005';
  end if;
  -- fix round 1 (I1): a card or SSN shape in any typed field is refused for every booker, before any matching (the same answer whoever
  -- the booker is), and never reaches a contact's name or a timeline line
  if exists (select 1 from unnest(array[v_name, v_email, v_address, v_notes]) t (x) where x is not null and private.mask_sensitive(x) <> x) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if (v_reminders and coalesce(p_booker ->> 'reminders_sha256', '') !~ '^[0-9a-f]{64}$')
     or (v_offers and coalesce(p_booker ->> 'offers_sha256', '') !~ '^[0-9a-f]{64}$')
     or (p_confirm_hash is not null and octet_length(p_confirm_hash) <> 32)
     or (p_once_hash is not null and octet_length(p_once_hash) <> 32) then
    raise exception 'consent wording and the token' using errcode = '22023';
  end if;
  -- Task R5b-3: a one-time link of this calendar, unused and in date, locked until the booking is made (a second booking on it waits, then
  -- finds it spent)
  if p_once_hash is not null then
    select * into v_once from private.booking_once o where o.token_hash = p_once_hash and o.calendar_id = c.id for update;
    if not found or v_once.used_at is not null or v_once.expires_at <= now() then
      raise exception 'the one-time link has expired' using errcode = 'BK025';
    end if;
  end if;
  if private.booking_page_full(c) then
    raise exception 'the page takes no more bookings today' using errcode = 'BK024';
  end if;

  -- a contact a partial lead made minutes ago (still marked) gets what it lacked, and its contact.created now (it waited for this)
  select k.id into v_contact from public.contacts k
  where k.client_id = c.client_id and (k.phone = v_phone or k.email_key = lower(v_email))
  order by k.id limit 1;
  -- fix round 1 (m6): appointment_book makes the contact; fix round 2 (n1): a contact the page's own lead capture made (still marked) is
  -- the booking's too, and takes the zone as it takes the name and email it lacked
  v_new := v_contact is null or private.booking_lead_made(c.client_id, v_contact);
  -- Confirm new bookers: a booker with no other appointment and no message (the contact appointment_book will match, the same rule, or
  -- none) gets a link, and the appointment's events wait for it (Task R5b-3)
  v_hold := c.confirm_new_bookers and p_confirm_hash is not null
            and (v_contact is null
                 or (not exists (select 1 from public.appointments a where a.client_id = c.client_id and a.contact_id = v_contact)
                     and not exists (select 1 from public.messages m where m.client_id = c.client_id and m.contact_id = v_contact)));
  if v_contact is not null and private.booking_lead_made(c.client_id, v_contact) then
    v_first := split_part(v_name, ' ', 1);
    update public.contacts k
    set first_name = coalesce(k.first_name, v_first), last_name = coalesce(k.last_name, nullif(btrim(substr(v_name, char_length(v_first) + 1)), '')),
        phone = coalesce(k.phone, v_phone), email = coalesce(k.email, v_email), tags = array_remove(k.tags, 'Started a booking')
    where k.id = v_contact;
    perform private.engine_emit(c.client_id, 'contact.created', 'contact', v_contact, v_contact, '{"match": {}}');
  end if;

  -- the slot again, under the person's lock, and the match by phone or email (never changing the contact): appointment_book
  if v_hold then
    perform set_config('trifecta.booking_hold', 'on', true);
  end if;
  v_id := public.appointment_book(c.id, p_starts_at, null, jsonb_build_object('name', v_name, 'phone', v_phone, 'email', v_email), null, null,
                                  'booking_page', v_notes, null, p_timezone);
  perform set_config('trifecta.booking_hold', '', true);
  select a.contact_id into v_contact from public.appointments a where a.id = v_id;
  -- fix round 1 (m6): a contact this booking (or its lead) made takes the booker's zone, so the send gate's quiet hours are theirs; a contact it matched
  -- keeps its own (EN368: never overwritten), and a zone the contacts check refuses (an offset such as '+05') is left out
  if v_new and p_timezone in (select z.name from pg_catalog.pg_timezone_names z where z.name <> 'Factory') then
    update public.contacts k set timezone = p_timezone where k.id = v_contact and k.timezone is null;
  end if;
  if c.location_kind = 'customer_address' then
    update public.appointments a set location_text = v_address where a.id = v_id;
  end if;
  if p_once_hash is not null then
    update private.booking_once o set used_at = now(), appointment_id = v_id where o.token_hash = p_once_hash;
  end if;

  -- the partial lead is done (fix round 1, m7: every lead of this calendar the booker matches by phone or email, not only the contact
  -- booked): its tasks close, and a contact a lead made loses the mark (contact.created comes only for the contact booked, above). Fix
  -- round 2 (RI1): silent (engine.bulk, which engine_emit honours), so no tag_removed or task.completed starts a workflow for a person who
  -- only typed a phone or an email
  v_bulk := current_setting('engine.bulk', true);
  perform set_config('engine.bulk', 'on', true);
  update public.contacts k set tags = array_remove(k.tags, 'Started a booking')
  where k.client_id = c.client_id and k.id <> v_contact and (k.phone = v_phone or k.email_key = lower(v_email))
    and private.booking_lead_made(c.client_id, k.id);
  update public.tasks t set done_at = now()
  from private.booking_leads l join public.contacts k on k.id = l.contact_id
  where l.calendar_id = c.id and (l.contact_id = v_contact or k.phone = v_phone or k.email_key = lower(v_email))
    and t.id = l.task_id and t.done_at is null;
  delete from private.booking_leads l using public.contacts k
  where k.id = l.contact_id and l.calendar_id = c.id and (l.contact_id = v_contact or k.phone = v_phone or k.email_key = lower(v_email));
  perform set_config('engine.bulk', coalesce(v_bulk, ''), true);

  -- each ticked box is a new consent row with its evidence (always new, whoever the booker matched)
  v_evidence := jsonb_build_object('appointment_id', v_id, 'calendar_id', c.id, 'ip', coalesce(left(nullif(btrim(p_evidence ->> 'ip'), ''), 100), 'unknown'),
                                   'user_agent', left(coalesce(p_evidence ->> 'user_agent', ''), 500), 'at', now());
  -- fix round 1 (m4): a box on an opt-out stays revoked; the row keeps what was asked. Fix round 2 (n1): each purpose is judged by its own
  -- newest row, so a marketing-only revoke never turns appointment texts off (a STOP and the unsubscribe link revoke what they cover)
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select c.client_id, v_contact, b.ch, b.purpose, case when o.status = 'revoked' then 'revoked' else 'granted' end, 'booking_page',
         (v_evidence || jsonb_build_object('wording_sha256', b.sha)
                     || case when o.status = 'revoked' then '{"asked": "granted", "kept": "an earlier opt-out stands"}'::jsonb else '{}'::jsonb end)::text
  from (select 'sms' as ch, 'transactional' as purpose, p_booker ->> 'reminders_sha256' as sha, 1 as n where v_reminders
        union all
        -- funding and credit repair clients (status-only texts): offers never by text
        select x.ch, 'marketing', p_booker ->> 'offers_sha256', 2
        from unnest(case when private.status_only_sms(c.client_id) then array['email'] else array['sms', 'email'] end) x (ch) where v_offers) b
  left join lateral (select y.status from public.consents y where y.client_id = c.client_id and y.contact_id = v_contact and y.channel = b.ch
                       and y.purpose = b.purpose
                     order by y.captured_at desc, y.id desc limit 1) o on true
  order by b.n, b.ch desc;

  -- Confirm new bookers: the link (by text only with the reminders box ticked); held: the appointment's events wait for it
  if v_hold then
    insert into private.booking_confirms (appointment_id, client_id, token_hash, expires_at, held)
    values (v_id, c.client_id, p_confirm_hash, least(p_starts_at, now() + interval '14 days'), true);
    v_confirm := case when v_reminders then 'sms' else 'email' end;
  end if;
  return jsonb_build_object('appointment_id', v_id, 'contact_id', v_contact, 'confirm', v_confirm,
                            'with', (select private.first_name_of(a.assigned_user_id) from public.appointments a where a.id = v_id));
end;
$$;
revoke execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea) to service_role;

-- ---------------------------------------------------------------- 5. C193: who leaves a client leaves its calendars

-- p_user no longer reaches a client (not an owner or admin of its agency, not assigned to it; a client in Deleted counts as reached, as
-- its assignments stay): they leave its round robin, service menu and class calendars, and their personal calendar there is turned off
-- (its person stays, so it is theirs when they come back). Each change is in the audit log. Their appointments are not touched.
create function private.calendar_person_left(p_user uuid, p_client bigint default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  k public.calendars;
  v_before jsonb;
begin
  for k in
    select c.* from public.calendars c
    where (p_client is null or c.client_id = p_client) -- fix round 1 (m11): an unassign looks at that client's calendars only
      and ((c.type = 'personal' and c.owner_user_id = p_user and c.active)
           or (c.type <> 'personal' and exists (select 1 from public.calendar_members m
                                                where m.client_id = c.client_id and m.calendar_id = c.id and m.user_id = p_user)))
      and not exists (select 1 from public.clients x join public.agency_members am on am.agency_id = x.agency_id
                      where x.id = c.client_id and am.user_id = p_user and am.role in ('owner', 'admin'))
      and not exists (select 1 from public.client_assignments a where a.client_id = c.client_id and a.user_id = p_user)
    order by c.id
    for update of c
  loop
    if k.type = 'personal' then
      update public.calendars x set active = false where x.id = k.id;
      perform private.calendar_audit(k.client_id, 'calendar.turned_off', 'calendars', k.id, jsonb_build_object('name', k.name, 'active', true),
                                     jsonb_build_object('name', k.name, 'active', false));
    else
      v_before := private.calendar_people_audit_row(k.id);
      delete from public.calendar_members m where m.calendar_id = k.id and m.user_id = p_user;
      perform private.calendar_audit(k.client_id, 'settings.calendar_members.update', 'calendars', k.id, v_before, private.calendar_people_audit_row(k.id));
    end if;
  end loop;
end;
$$;
revoke execute on function private.calendar_person_left(uuid, bigint) from public, anon, authenticated, service_role;

create function private.calendar_people_left() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- a client_assignments row names its client; an agency_members row (a role changed, a member removed) reaches every client of the agency
  perform private.calendar_person_left(old.user_id, (to_jsonb(old) ->> 'client_id')::bigint);
  return null;
end;
$$;
revoke execute on function private.calendar_people_left() from public, anon, authenticated, service_role;

-- an unassign (set_client_assignments, set_member_role's replace_assignments) or a removed member (on delete cascade)
create trigger calendar_people_left after delete on public.client_assignments for each row execute function private.calendar_people_left();
-- an owner or admin made staff or removed: at the end of the transaction, once set_member_role has given the new assignments
create constraint trigger calendar_people_left after update of role or delete on public.agency_members deferrable initially deferred
  for each row execute function private.calendar_people_left();

-- people who left before this task (C193): put right once
do $$
declare
  u uuid;
begin
  for u in select m.user_id from public.calendar_members m union select k.owner_user_id from public.calendars k where k.owner_user_id is not null loop
    perform private.calendar_person_left(u);
  end loop;
end $$;
