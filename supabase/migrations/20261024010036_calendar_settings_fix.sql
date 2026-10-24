-- Task R5a-2 fix round 1 (review I1, m1, m2; Ruling EN378). A new migration: 20261023021619_calendar_settings.sql is not edited.
--  I1. schedule_save (newest body: 20261023021619_calendar_settings.sql, same signature, grants restated, no overload) refuses to give a
--      schedule to a person while a calendar books someone else on it (BK013). calendar_members_set already refuses a member on another
--      person's schedule (BK012); without this, changing "Whose hours" moved those members onto the new person's hours, and the next save
--      of their calendar failed. Giving it to the business stays allowed (anyone may book on the business's hours), as does a save that
--      keeps the owner.
--      Fix round 2 (EN380; this file edited in place while unpushed and on no shared database): the race between the two is closed.
--      calendar_members_set (newest body: 20261023021619_calendar_settings.sql, same signature, grants restated, no overload) holds each
--      schedule it names (for share) from before its BK012 check to its end, and schedule_save holds the schedule (for update) from before
--      its BK013 check; whichever runs second waits, then sees the other's change. (The foreign key's own lock on an inserted member is
--      taken only at the insert, after BK012 was checked against the old owner.)
--  m1. private.audit_settings (newest body: 20261022144221_call_abroad.sql, revoke and comment restated) also drops location_text: a
--      calendar's address, phone number or meeting link (which may carry a passcode) is a contact value, as a location's address and phone.
--  m2. private.calendar_people_audit_row (newest body: 20261023021619_calendar_settings.sql) lists the people by user id, in order, as the
--      team's audit rows do; the Audit log page names them from the agency's members (a removed member reads "Former member").

-- ---------------------------------------------------------------- I1

-- As in 20261023021619_calendar_settings.sql, except: a change of owner to a person is refused (BK013) while a calendar books someone
-- else on this schedule. The schedule is held (for update, as before) from before that check, so calendar_members_set, which holds it
-- for share, cannot put someone on it in between.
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
  if p_id is not null and v_owner is not null and v_old.owner_user_id is distinct from v_owner
     and exists (select 1 from public.calendar_members m where m.schedule_id = p_id and m.user_id <> v_owner) then
    raise exception 'a calendar books someone else on this schedule' using errcode = 'BK013';
  end if;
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

-- As in 20261023021619_calendar_settings.sql, except (fix round 2, EN380): the schedules named are held (for share, in id order) from
-- before the BK012 check to the end, so schedule_save cannot give one to someone else between the check and the insert.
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

-- ---------------------------------------------------------------- m1

-- As in 20261022144221_call_abroad.sql, except: location_text (a calendar's address, phone number or meeting link) is dropped with the
-- other contact values.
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

  -- Never contact values (a location's address and phone; a calendar's address, phone number or meeting link).
  perform private.audit(v_agency_id, v_client_id, v_action, tg_table_name, v_row ->> 'id',
    v_old - array['address', 'phone', 'email', 'location_text'], v_new - array['address', 'phone', 'email', 'location_text'], (select auth.uid()));
  return null;
end;
$$;

revoke execute on function private.audit_settings() from public, anon, authenticated, service_role;

comment on function private.audit_settings() is
  'Audits a row of clients or of a client settings table. Attach it only to clients and to tables with client_id whose columns hold no '
  'secrets or contact values (address, phone, email and location_text are dropped, nothing else is). On an agency-level table (no client_id) it '
  'silently writes nothing. An update of messaging_settings.calls_abroad alone is left to calls_abroad_set (Task C174).';

-- ---------------------------------------------------------------- m2

-- As in 20261023021619_calendar_settings.sql, except: the people are their user ids (a JSON list, in order), never their emails.
create or replace function private.calendar_people_audit_row(p_calendar bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('name', (select k.name from public.calendars k where k.id = p_calendar),
    'people', coalesce(jsonb_agg(m.user_id order by m.user_id), '[]'::jsonb))
  from public.calendar_members m
  where m.calendar_id = p_calendar;
$$;
revoke execute on function private.calendar_people_audit_row(bigint) from public, anon, authenticated, service_role;
