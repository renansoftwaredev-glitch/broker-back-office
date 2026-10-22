-- Task C174 fix round 1 (review I-1). With "Allow calls to other countries" on, private.call_refused let through any number outside the +1
-- area, the ITU's global codes too. Those codes are not countries; they are the international premium-rate, freephone and shared-cost
-- services and the satellite and international networks: the usual destinations of international revenue share fraud. Now they are refused
-- whatever the switch says. The codes, from the List of Recommendation ITU-T E.164 assigned country codes (position on 15 December 2016,
-- annex to ITU Operational Bulletin No. 1114), checked 2026-10-22 against Wikipedia's "List of country calling codes" (878, 888 and 991
-- are unassigned now, and stay refused):
--  * global and premium services: 800 international freephone, 808 international shared cost, 878 universal personal telecommunications,
--    979 international premium rate, 991 international public correspondence trial;
--  * satellite and networks: 870 Inmarsat, 881 global mobile satellite, 882 and 883 international networks, 888 disaster relief.
-- No country code starts with these three digits (880 Bangladesh, 886 Taiwan, 97x and 99x countries are other codes), so nothing else
-- changes. src/lib/calls/words.ts holds the same list (REFUSED_GLOBAL_CODES; tests/unit/calls/dial.test.ts checks the two match).
--  * private.call_refused, re-created from its newest body (20261022144221_call_abroad.sql) with its revoke restated; the same signature, so
--    call_start, call_connect, number_calls_set and public.ring_to use it as they are.

create or replace function private.call_refused(p_e164 text, p_abroad boolean) returns boolean
language sql immutable set search_path = ''
as $$
  select case
    when coalesce(p_abroad, false) and p_e164 ~ '^\+[2-9][0-9]{6,14}$'
         and substr(p_e164, 2, 3) <> all (array['800', '808', '870', '878', '881', '882', '883', '888', '979', '991']) -- refused_global_codes
      then false -- outside the +1 area, a country: the client allows other countries
    else private.call_destination_refused(p_e164) -- every +1 number, on or off (EN361), and the global codes
  end;
$$;
revoke execute on function private.call_refused(text, boolean) from public, anon, authenticated, service_role;
