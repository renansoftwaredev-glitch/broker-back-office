-- Automation engine Task 5, fix round 1 follow-up (ruling EN33): a +1 number of another NANP country (every Canadian area code, and
-- the Caribbean and Atlantic NANP countries) with no known zone waits for a zone, as the US territories do. Earlier migrations stay as
-- committed; quiet_until is re-created from its body in 20261010185448_send_gate_fixes.sql with its phone test moved into one helper.

-- True unless p_phone is a number of the continental United States, whose quiet window can be read without the contact's zone
-- (the New York / Los Angeles overlap). Outside it: a missing or non-NANP number (not +1 and ten digits); Alaska 907 and Hawaii 808;
-- the US territories (Guam 671, the Northern Mariana Islands 670, American Samoa 684, the US Virgin Islands 340, Puerto Rico 787 and
-- 939); and every area code NANPA assigns to a country other than the US (Canada, Bahamas, Barbados, Anguilla, Antigua and Barbuda,
-- British Virgin Islands, Cayman Islands, Bermuda, Grenada, Turks and Caicos, Jamaica, Montserrat, Sint Maarten, St. Lucia,
-- Dominica, St. Vincent and the Grenadines, Dominican Republic, Trinidad and Tobago, St. Kitts and Nevis). That list is every row
-- of NANPA's NPA database whose COUNTRY is not US (88 codes, in service or not, geographic or not):
-- https://reports.nanpa.com/public/npa_report.csv (linked from https://nanpa.com/reports/npa-reports), file date 10/10/2026, read
-- 2026-10-10. Codes NANPA only reserves for Canada (644, 655, 677, 688; no country on the row) are not in it: add a code here when
-- NANPA assigns it.
create function private.zone_needed(p_phone text) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select p_phone is null or p_phone !~ '^\+1[0-9]{10}$' or substr(p_phone, 3, 3) = any (array[
    -- Alaska, Hawaii and the US territories
    '907', '808', '671', '670', '684', '340', '787', '939',
    -- NANPA, COUNTRY not US
    '204', '226', '236', '242', '246', '249', '250', '257', '263', '264', '268', '273', '284', '289', '306', '343', '345', '354', '365',
    '367', '368', '382', '387', '403', '416', '418', '428', '431', '437', '438', '441', '450', '460', '468', '473', '474', '487', '506',
    '514', '519', '537', '548', '568', '579', '581', '584', '587', '600', '604', '613', '622', '633', '639', '647', '649', '658', '664',
    '672', '683', '705', '709', '721', '742', '753', '758', '767', '778', '780', '782', '784', '807', '809', '819', '825', '829', '849',
    '851', '867', '868', '869', '871', '873', '876', '879', '902', '905', '926', '942']);
$$;
revoke execute on function private.zone_needed(text) from public, anon, authenticated, service_role;

-- As in 20261010185448_send_gate_fixes.sql, except that the phone test is private.zone_needed.
-- Null when a text may go now. A known zone (a name in pg_timezone_names): its window. Otherwise a continental US number is open only
-- when open in both New York and Los Angeles (spec §5 gate 6), found by moving to the later of the two openings until both agree;
-- every other number (private.zone_needed), and a window too narrow to overlap, raises ZN001 (the gate holds ZONE_NEEDED).
create or replace function private.quiet_until(p_zone text, p_phone text, p_at timestamptz, s public.messaging_settings) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_at timestamptz := p_at;
  v_ny timestamptz;
  v_la timestamptz;
begin
  if p_zone is not null and p_zone <> 'Factory' and p_zone in (select name from pg_catalog.pg_timezone_names) then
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
