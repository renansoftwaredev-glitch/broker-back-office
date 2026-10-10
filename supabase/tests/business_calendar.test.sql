begin;
create extension if not exists pgtap with schema extensions;
select plan(33);

-- Self-contained, like every pgTAP file here (the guard block of rls.test.sql). This file reads no tenant data.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- The business calendar (spec §10.1, CR §1.6): US federal holidays per 5 U.S.C. 6103(a), observed per 6103(b) (Saturday -> Friday)
-- and Executive Order 11582 §3(a) (Sunday -> Monday), as OPM publishes them; business days are Monday to Friday without those
-- holidays [A]; the CROA cancellation deadline is midnight ending the 3rd business day after the local signing date (15 U.S.C. 1679e(a)).
-- Every call runs as the superuser: the private schema is closed to the API roles (FC2).

-- ---------------------------------------------------------------- holidays (expected lists: OPM's published federal holidays)

select is(array(select private.us_federal_holidays(2026) order by 1),
  array['2026-01-01','2026-01-19','2026-02-16','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-10-12','2026-11-11','2026-11-26','2026-12-25']::date[],
  '2026 holidays, with July 4 observed on Friday July 3');
select is(array(select private.us_federal_holidays(2027) order by 1),
  array['2027-01-01','2027-01-18','2027-02-15','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-10-11','2027-11-11','2027-11-25','2027-12-24','2027-12-31']::date[],
  '2027: Juneteenth and Christmas on Saturday are observed on Friday, July 4 on Sunday on Monday, and New Year''s Day 2028 on Friday Dec 31');
select is(array(select private.us_federal_holidays(2028) order by 1),
  array['2028-01-17','2028-02-21','2028-05-29','2028-06-19','2028-07-04','2028-09-04','2028-10-09','2028-11-10','2028-11-23','2028-12-25']::date[],
  '2028: Saturday Jan 1 belongs to 2027 (observed Dec 31), Veterans Day on Saturday is observed on Friday Nov 10');
select is(array(select private.us_federal_holidays(2021) order by 1),
  array['2021-01-01','2021-01-18','2021-02-15','2021-05-31','2021-06-18','2021-07-05','2021-09-06','2021-10-11','2021-11-11','2021-11-25','2021-12-24','2021-12-31']::date[],
  '2021: the first Juneteenth (Saturday, observed Friday June 18), and New Year''s Day 2022 observed on Friday Dec 31');
select is(array(select private.us_federal_holidays(2022) order by 1),
  array['2022-01-17','2022-02-21','2022-05-30','2022-06-20','2022-07-04','2022-09-05','2022-10-10','2022-11-11','2022-11-24','2022-12-26']::date[],
  '2022: Juneteenth and Christmas on Sunday are observed on Monday; Saturday Jan 1 was observed in 2021');
select is(array(select private.us_federal_holidays(2023) order by 1),
  array['2023-01-02','2023-01-16','2023-02-20','2023-05-29','2023-06-19','2023-07-04','2023-09-04','2023-10-09','2023-11-10','2023-11-23','2023-12-25']::date[],
  '2023: New Year''s Day on Sunday is observed on Monday Jan 2, Veterans Day on Saturday on Friday Nov 10');
select is((select count(*) from private.us_federal_holidays(2020) d where extract(month from d) = 6), 0::bigint,
  'no Juneteenth before 2021 (Pub. L. 117-17, June 17, 2021)');
select is(
  (select count(*) from generate_series(2021, 2120) y
   where (select count(*) filter (where extract(isodow from d) > 5 or extract(year from d) <> y) > 0
                 or count(*) not between 10 and 12 or count(*) <> count(distinct d)
          from private.us_federal_holidays(y) d)),
  0::bigint, '2021 to 2120: 10 to 12 distinct holidays a year, each a weekday inside its own year');

-- ---------------------------------------------------------------- business days

select is(private.add_business_days('2026-10-09', 3), '2026-10-15'::date, 'Friday plus 3 business days skips the weekend and Columbus Day');
select is(private.add_business_days('2026-10-16', 1), '2026-10-19'::date, 'Saturday is not a business day: Friday plus 1 is Monday');
select is(private.add_business_days('2026-10-10', 1), '2026-10-13'::date, 'from a Saturday, the next business day skips Columbus Day');
select is(private.add_business_days('2026-11-25', 1), '2026-11-27'::date, 'the day after Thanksgiving is a business day');
select is(private.add_business_days('2026-11-09', 5), '2026-11-17'::date, 'payout due Nov 9 is late after 5 business days, skipping Veterans Day');
select is(private.add_business_days('2027-12-23', 5), '2028-01-03'::date, 'across the year end: Christmas observed Dec 24 and New Year''s Day observed Dec 31 are skipped');
select is(private.add_business_days('2025-12-31', 250), '2026-12-31'::date, '2026 has 250 business days (261 weekdays less 11 holidays)');
select is(private.add_business_days('2025-12-31', 251), '2027-01-04'::date, 'the 251st is Monday Jan 4, 2027, after New Year''s Day on Friday');
select is(private.add_business_days('2026-10-10', 0), '2026-10-10'::date, 'zero days returns the same date');
select is(private.add_business_days('2026-10-15', -3), '2026-10-09'::date, 'negative days count back over Columbus Day and the weekend');
select is(private.add_business_days('2028-01-03', -5), '2027-12-23'::date, 'counting back over the year end skips both observed holidays');

-- ---------------------------------------------------------------- the CROA cancellation deadline (15 U.S.C. 1679e(a))

select is(private.croa_deadline('2026-11-25T15:00:00Z', 'America/Chicago'), '2026-12-02T06:00:00Z'::timestamptz,
  'signed the day before Thanksgiving: Fri, Mon, Tue, so midnight ending Tue Dec 1');
select is(private.croa_deadline('2026-07-02T15:00:00Z', 'America/Chicago'), '2026-07-09T05:00:00Z'::timestamptz,
  'the observed July 3 holiday is skipped');
select is(private.croa_deadline('2026-11-20T05:30:00Z', 'America/Chicago'), '2026-11-25T06:00:00Z'::timestamptz,
  'a late-night signing counts from the local date (Thursday)');
select is(private.croa_deadline('2026-10-09T15:00:00Z', 'America/Chicago'), '2026-10-16T05:00:00Z'::timestamptz,
  'signed on a Friday before Columbus Day: Tue, Wed, Thu, so midnight ending Thu Oct 15');
select is(private.croa_deadline('2026-10-09T09:00:00Z', 'Pacific/Honolulu'), '2026-10-15T10:00:00Z'::timestamptz,
  'signed at 11 pm Thursday in Honolulu (Friday in UTC): Fri, Tue, Wed, so midnight ending Wed Oct 14, Hawaii time');
select is(private.croa_deadline('2026-11-20T05:30:00Z', 'America/Los_Angeles'), '2026-11-25T08:00:00Z'::timestamptz,
  'the same instant at 9:30 pm Thursday in Los Angeles: midnight ending Tue Nov 24, Pacific time');
select is(private.croa_deadline('2026-11-20T05:30:00Z', 'America/New_York'), '2026-11-26T05:00:00Z'::timestamptz,
  'the same instant at 12:30 am Friday in New York: Mon, Tue, Wed, so midnight ending Wed Nov 25');
select is(private.croa_deadline('2026-10-09T04:59:59Z', 'America/Chicago'), '2026-10-15T05:00:00Z'::timestamptz,
  'one second before local midnight still counts from Thursday');
select is(private.croa_deadline('2026-10-10T17:00:00Z', 'America/Chicago'), '2026-10-16T05:00:00Z'::timestamptz,
  'signed on a Saturday: counting starts after it, skipping Columbus Day');
select is(private.croa_deadline('2026-10-29T15:00:00Z', 'America/Chicago'), '2026-11-04T06:00:00Z'::timestamptz,
  'across the end of daylight saving time: midnight ending Tue Nov 3 is 06:00 UTC, not 05:00');
-- Every 47 hours (each hour of the day comes round) from 2026 to 2028 in four zones; materialized so each deadline is computed once.
select is(
  (with x as materialized (
     select s.at, z.tz, private.croa_deadline(s.at, z.tz) as dl
     from generate_series('2026-01-01T00:00:00Z'::timestamptz, '2028-12-31T23:00:00Z', interval '47 hours') s (at),
          unnest(array['America/Chicago', 'America/New_York', 'Pacific/Honolulu', 'America/Phoenix']) z (tz)
   ), l as materialized (
     select x.at, x.dl, (x.dl at time zone x.tz) as local_dl from x
   )
   select count(*) from l
   where l.dl < l.at + interval '3 days'
      or l.local_dl::time <> '00:00'
      or extract(isodow from l.local_dl::date - 1) > 5
      or l.local_dl::date - 1 in (select private.us_federal_holidays(extract(year from l.local_dl::date - 1)::int))),
  0::bigint, '2026 to 2028 in four zones: the deadline is local midnight ending a business day, more than 3 days after signing');
select throws_ok($$select private.croa_deadline(now(), 'Mars/Olympus_Mons')$$, '22023', null,
  'an unknown time zone is refused, never guessed');

-- ---------------------------------------------------------------- closed to the API roles, deterministic, no search path

select is(
  (select count(*) from unnest(array['anon', 'authenticated', 'service_role']) r (role),
                        unnest(array['private.us_federal_holidays(int)', 'private.add_business_days(date, int)',
                                     'private.croa_deadline(timestamptz, text)']) f (fn)
   where has_function_privilege(r.role, f.fn, 'execute')),
  0::bigint, 'no API role can execute the calendar functions; only the postgres-owned definers that call them');
select is(
  (select count(*) from pg_proc
   where oid in ('private.us_federal_holidays(int)'::regprocedure, 'private.add_business_days(date, int)'::regprocedure,
                 'private.croa_deadline(timestamptz, text)'::regprocedure)
     and provolatile = 'i' and proisstrict and not prosecdef and proconfig = array['search_path=""']),
  3::bigint, 'all three are immutable, strict, security invoker, with an empty search_path');

select * from finish();
rollback;
