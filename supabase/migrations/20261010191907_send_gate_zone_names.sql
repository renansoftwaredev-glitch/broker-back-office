-- Automation engine Task 5, cleanup round 2 (re-review): one zone-name check for contacts and the quiet window. Earlier migrations stay
-- as committed; check_contact_timezone (20261010185448_send_gate_fixes.sql) and quiet_until (20261010190656_send_gate_nanp.sql) are
-- re-created from their newest bodies with only the zone test changed.
--  * pg_timezone_names also lists EST, MST, HST, UTC, GMT, Zulu and the Etc/ zones: fixed offsets with no daylight saving, so EST on a
--    New York number opened the window at 20:30 New York summer time, and UTC at 04:00 in Chicago. They now count as unknown.
--  * Reading pg_timezone_names cost about 17 ms a call, on the gate's path for every text and on every contact write that sets a zone.

-- True for an Area/Location zone name PostgreSQL knows (America/Chicago, America/Argentina/Buenos_Aires, Pacific/Kiritimati): the
-- shape first, Etc/ refused, then the name is tried. False for anything else, null included.
create function private.is_zone_name(p_zone text) returns boolean
language plpgsql stable set search_path = ''
as $$
begin
  if p_zone is null or p_zone !~ '^[A-Z][A-Za-z_]+/[A-Za-z0-9_+/-]+$' or p_zone ~ '^Etc/' then
    return false;
  end if;
  perform now() at time zone p_zone;
  return true;
exception when others then
  return false;
end;
$$;
revoke execute on function private.is_zone_name(text) from public, anon, authenticated, service_role;

-- As in 20261010185448_send_gate_fixes.sql, with the zone test private.is_zone_name. Security definer now (owned by postgres): members
-- fire it, and the helper lives in private.
create or replace function private.check_contact_timezone() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.timezone is not null and not private.is_zone_name(new.timezone) then
    raise exception 'unknown time zone' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- As in 20261010190656_send_gate_nanp.sql, with the zone test private.is_zone_name.
create or replace function private.quiet_until(p_zone text, p_phone text, p_at timestamptz, s public.messaging_settings) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_at timestamptz := p_at;
  v_ny timestamptz;
  v_la timestamptz;
begin
  if private.is_zone_name(p_zone) then
    return private.sms_open_at(p_zone, p_at, s.quiet_start, s.quiet_end, s.sunday_start);
  end if;
  if private.zone_needed(p_phone) then
    raise exception 'Set this contact''s time zone' using errcode = 'ZN001';
  end if;
  for i in 1 .. 10 loop
    v_ny := private.sms_open_at('America/New_York', v_at, s.quiet_start, s.quiet_end, s.sunday_start);
    v_la := private.sms_open_at('America/Los_Angeles', v_at, s.quiet_start, s.quiet_end, s.sunday_start);
    if v_ny is null and v_la is null then
      return nullif(v_at, p_at);
    end if;
    v_at := greatest(v_ny, v_la);
  end loop;
  raise exception 'Set this contact''s time zone' using errcode = 'ZN001';
end;
$$;
