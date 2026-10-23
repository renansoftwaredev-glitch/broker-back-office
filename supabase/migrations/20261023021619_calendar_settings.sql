-- Task R5a-2 (Rulings EN359, EN368, EN372; LEDGER r5-calendars-spec.md, R5a, Settings → Calendars): what the Settings screens need
-- beyond Task R5a-1's tables and functions.
--  1. Calendar preferences on clients (the Preferences tab): calendar_timezone (null: the client's own zone; new schedules start in it),
--     calendar_week_start (0 Sunday, 1 Monday) and calendar_slot_interval_min (a new calendar's step). Owners and admins change them
--     through clients' own update policy, and the clients audit trigger logs the change ("Changed a client", field by field).
--  2. calendar_delete: owners and admins (staff: their own personal calendar, as calendar_save) delete a calendar. Its people go with it;
--     its appointments stay, on no calendar (appointments_calendar_fkey sets calendar_id null), and still block their person's time.
--  3. The audit log (carry from R5a-1): private.audit_settings on services, availability_overrides and calendars. On calendars it fires
--     for a save, not for calendar_archive (which sets `active` alone and writes "calendar.turned_off" or "calendar.turned_on" itself).
--     A schedule's weekly hours and a calendar's people are replaced whole on each save, so schedule_save, schedule_delete and
--     calendar_members_set write one row each through private.calendar_audit (the hours in words, the people by email), and nothing when
--     nothing changed. Re-created from their newest bodies (20261022200537_calendars.sql); grants restated.

-- ---------------------------------------------------------------- 1. preferences

alter table public.clients
  add column calendar_timezone text check (char_length(calendar_timezone) between 1 and 64), -- checked against Intl's zones on save
  add column calendar_week_start smallint not null default 0 check (calendar_week_start in (0, 1)),
  add column calendar_slot_interval_min int not null default 30 check (calendar_slot_interval_min between 5 and 720);

-- ---------------------------------------------------------------- 3. audit helpers

-- One audit row about a client's calendars, by the caller; nothing when before and after are the same, or for a client made in this
-- transaction (applying a pack: client.created covers it), as private.audit_settings.
create function private.calendar_audit(p_client_id bigint, p_action text, p_object_type text, p_object_id bigint, p_before jsonb, p_after jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency_id bigint;
begin
  if p_before is not distinct from p_after then
    return;
  end if;
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id and c.created_at <> now();
  if not found then
    return;
  end if;
  perform private.audit(v_agency_id, p_client_id, p_action, p_object_type, p_object_id::text, p_before, p_after, (select auth.uid()));
end;
$$;
revoke execute on function private.calendar_audit(bigint, text, text, bigint, jsonb, jsonb) from public, anon, authenticated, service_role;

-- A schedule as the audit log shows it: its name, zone and weekly hours in words, Monday first ("Mon 08:00-12:00, Sun 10:00-14:00").
create function private.schedule_audit_row(p_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('name', s.name, 'timezone', s.timezone, 'hours', coalesce((
    select string_agg(format('%s %s-%s', (array['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])[r.weekday + 1],
                             to_char(r.opens, 'HH24:MI'), to_char(r.closes, 'HH24:MI')), ', ' order by (r.weekday + 6) % 7, r.opens)
    from public.availability_rules r where r.schedule_id = s.id), ''))
  from public.availability_schedules s where s.id = p_id;
$$;
revoke execute on function private.schedule_audit_row(bigint) from public, anon, authenticated, service_role;

-- A calendar's people as the audit log shows them: the calendar's name (for About) and their emails, in order.
create function private.calendar_people_audit_row(p_calendar bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('name', (select k.name from public.calendars k where k.id = p_calendar),
    'people', coalesce(string_agg(coalesce(u.email, m.user_id::text), ', ' order by coalesce(u.email, m.user_id::text)), ''))
  from public.calendar_members m left join auth.users u on u.id = m.user_id
  where m.calendar_id = p_calendar;
$$;
revoke execute on function private.calendar_people_audit_row(bigint) from public, anon, authenticated, service_role;

create trigger audit_settings after insert or update or delete on public.services for each row execute function private.audit_settings();
create trigger audit_settings after insert or update or delete on public.availability_overrides for each row execute function private.audit_settings();
-- a save lists every column (calendar_save sets them all); calendar_archive sets `active` alone and is audited by itself
create trigger audit_settings after insert or delete or update of name, slug, type, owner_user_id, description, service_id, duration_min,
  slot_interval_min, buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind, location_text, color
  on public.calendars for each row execute function private.audit_settings();

-- ---------------------------------------------------------------- 2. delete

-- Deletes a calendar: its people go with it, its appointments stay on no calendar. Staff: their own personal calendar only (CR007).
create function public.calendar_delete(p_id bigint) returns void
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
  delete from public.calendars k where k.id = p_id;
end;
$$;
revoke execute on function public.calendar_delete(bigint) from public, anon, authenticated, service_role;
grant execute on function public.calendar_delete(bigint) to authenticated;

-- ---------------------------------------------------------------- re-created with their audit rows

-- As in 20261022200537_calendars.sql, except: a change writes "calendar.turned_off" or "calendar.turned_on" (with the calendar's name).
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
  update public.calendars k set active = not p_archived where k.id = p_id;
  if v.active = p_archived then
    perform private.calendar_audit(v.client_id, case when p_archived then 'calendar.turned_off' else 'calendar.turned_on' end, 'calendars', p_id,
                                   jsonb_build_object('name', v.name, 'active', v.active), jsonb_build_object('name', v.name, 'active', not p_archived));
  end if;
end;
$$;
revoke execute on function public.calendar_archive(bigint, boolean) from public, anon, authenticated, service_role;
grant execute on function public.calendar_archive(bigint, boolean) to authenticated;

-- As in 20261022200537_calendars.sql, except: one audit row (settings.calendar_members.update, about the calendar) when the people change.
create or replace function public.calendar_members_set(p_calendar bigint, p_members jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.calendars;
  v_before jsonb;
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
  v_before := private.calendar_people_audit_row(p_calendar);
  delete from public.calendar_members m where m.calendar_id = p_calendar;
  insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id, priority, daily_max)
  select v.client_id, p_calendar, (e ->> 'user_id')::uuid, (e ->> 'schedule_id')::bigint, coalesce((e ->> 'priority')::smallint, 1),
         (e ->> 'daily_max')::int
  from jsonb_array_elements(p_members) e;
  perform private.calendar_audit(v.client_id, 'settings.calendar_members.update', 'calendars', p_calendar, v_before, private.calendar_people_audit_row(p_calendar));
end;
$$;
revoke execute on function public.calendar_members_set(bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.calendar_members_set(bigint, jsonb) to authenticated;

-- As in 20261022200537_calendars.sql, except: one audit row (settings.availability_schedules.insert or .update) with the name, zone and
-- weekly hours before and after, when any of them changed.
create or replace function public.schedule_save(p_client_id bigint, p_id bigint, p_schedule jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid;
  v_old public.availability_schedules;
  v_tz text := p_schedule ->> 'timezone';
  v_id bigint;
  v_rule jsonb;
  v_before jsonb;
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
    v_before := private.schedule_audit_row(p_id);
    update public.availability_schedules s set owner_user_id = v_owner, name = p_schedule ->> 'name', timezone = v_tz
    where s.id = p_id returning s.id into v_id;
    delete from public.availability_rules r where r.schedule_id = p_id;
  end if;
  insert into public.availability_rules (client_id, schedule_id, weekday, opens, closes)
  select p_client_id, v_id, (e ->> 'weekday')::smallint, (e ->> 'opens')::time, (e ->> 'closes')::time
  from jsonb_array_elements(p_schedule -> 'rules') e;
  perform private.calendar_audit(p_client_id, 'settings.availability_schedules.' || case when p_id is null then 'insert' else 'update' end,
                                 'availability_schedules', v_id, v_before, private.schedule_audit_row(v_id));
  return v_id;
end;
$$;
revoke execute on function public.schedule_save(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.schedule_save(bigint, bigint, jsonb) to authenticated;

-- As in 20261022200537_calendars.sql, except: one audit row (settings.availability_schedules.delete) with what it was.
create or replace function public.schedule_delete(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.availability_schedules;
  v_before jsonb;
begin
  select * into v from public.availability_schedules s where s.id = p_id for update;
  if not found or not private.has_client_access(v.client_id) then
    raise exception 'schedule not found' using errcode = 'BK010';
  end if;
  perform private.calendar_may_edit(v.client_id, v.owner_user_id);
  if exists (select 1 from public.calendar_members m where m.client_id = v.client_id and m.schedule_id = p_id) then
    raise exception 'a calendar books on this schedule' using errcode = 'BK011';
  end if;
  v_before := private.schedule_audit_row(p_id);
  delete from public.availability_schedules s where s.id = p_id;
  perform private.calendar_audit(v.client_id, 'settings.availability_schedules.delete', 'availability_schedules', p_id, v_before, null);
end;
$$;
revoke execute on function public.schedule_delete(bigint) from public, anon, authenticated, service_role;
grant execute on function public.schedule_delete(bigint) to authenticated;
