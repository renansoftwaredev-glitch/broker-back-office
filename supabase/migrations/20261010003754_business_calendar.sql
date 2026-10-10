-- Business calendar (spec §10.1, CR §1.6, §6.4): US federal holidays, business days and the CROA cancellation deadline. Later tasks
-- compute every date the database enforces with these (credit repair cancellation windows, FCRA dispute clocks, follow-ups, late
-- payouts); TypeScript only displays the result. All three are pure: immutable, strict, security invoker, empty search_path. Execute is
-- revoked from every API role; only the postgres-owned definers that call them run them (the private schema is closed to API roles).

-- The federal holidays observed on dates in calendar year p_year.
--  * The holidays are those of 5 U.S.C. 6103(a): New Year's Day (January 1), Birthday of Martin Luther King, Jr. (third Monday in
--    January), Washington's Birthday (third Monday in February), Memorial Day (last Monday in May), Juneteenth National Independence
--    Day (June 19; a federal holiday from 2021, Pub. L. 117-17 of June 17, 2021), Independence Day (July 4), Labor Day (first Monday in
--    September), Columbus Day (second Monday in October), Veterans Day (November 11), Thanksgiving Day (fourth Thursday in November),
--    Christmas Day (December 25).
--  * A fixed date on a Saturday is observed on the Friday before (5 U.S.C. 6103(b)); on a Sunday, on the Monday after (Executive Order
--    11582 §3(a)). OPM states both rules for federal employees (opm.gov, "Federal Holidays").
--  * A Saturday January 1 is therefore observed on December 31 of the year before, and that Friday is returned with the year it falls
--    in (OPM lists it under the new year, e.g. "Friday, December 31, 2027" for New Year's Day 2028). Every date comes with its own
--    calendar year, so a day d is checked against us_federal_holidays(year of d).
--  * Inauguration Day (6103(c)) is left out: it is a holiday only for employees in the Washington, DC area.
--  * Only Juneteenth is dated; years before 1986 (the first Martin Luther King, Jr. Day) are not modelled. No caller needs them.
create function private.us_federal_holidays(p_year int) returns setof date
language sql immutable strict parallel safe set search_path = ''
as $$
  with fixed (d) as (
    select make_date(v.y, v.m, v.dd)
    from (values (p_year, 1, 1), (p_year, 7, 4), (p_year, 11, 11), (p_year, 12, 25), (p_year + 1, 1, 1)) as v (y, m, dd)
    union all
    select make_date(p_year, 6, 19) where p_year >= 2021
  ),
  observed (d) as (
    select case extract(isodow from f.d) when 6 then f.d - 1 when 7 then f.d + 1 else f.d end from fixed as f
  ),
  nth (m, isodow, n) as (  -- the n-th weekday of month m; isodow 1 is Monday, 4 is Thursday
    values (1, 1, 3), (2, 1, 3), (9, 1, 1), (10, 1, 2), (11, 4, 4)
  )
  select o.d from observed as o where extract(year from o.d) = p_year
  union all
  select make_date(p_year, n.m, 1) + (n.isodow - extract(isodow from make_date(p_year, n.m, 1))::int + 7) % 7 + (n.n - 1) * 7
  from nth as n
  union all  -- Memorial Day, the last Monday in May
  select make_date(p_year, 5, 31) - (extract(isodow from make_date(p_year, 5, 31))::int - 1)
$$;

-- The date p_days business days after p_from (before it when p_days is negative; p_from itself when 0). p_from is never counted.
-- A business day is Monday to Friday, without the holidays above [A] (spec §10.1; see croa_deadline for why Saturday is not one).
create function private.add_business_days(p_from date, p_days int) returns date
language plpgsql immutable strict parallel safe set search_path = ''
as $$
declare
  v_day date := p_from;
  v_left int := abs(p_days);
  v_step int := case when p_days < 0 then -1 else 1 end;
  v_year int;
  v_holidays date[];
begin
  while v_left > 0 loop
    v_day := v_day + v_step;
    if v_year is distinct from extract(year from v_day)::int then
      v_year := extract(year from v_day)::int;
      v_holidays := array(select private.us_federal_holidays(v_year));
    end if;
    if extract(isodow from v_day) < 6 and v_day <> all (v_holidays) then
      v_left := v_left - 1;
    end if;
  end loop;
  return v_day;
end;
$$;

-- The CROA cancellation deadline. A consumer may cancel "at any time before midnight of the 3rd business day which begins after the
-- date on which the contract or agreement ... is executed" (15 U.S.C. 1679e(a); CR §1.6, §2.1). CROA_CANCEL_BUSINESS_DAYS = 3 is the
-- statute's number.
--  * The count starts after the signing date in the client's time zone (p_tz, clients.timezone) [A]: a contract signed at 11:30 pm on a
--    Thursday in Chicago is Thursday's, whatever the date in UTC. The deadline is the local midnight that ends the 3rd business day.
--  * "Business day" is Monday to Friday without federal holidays [A]. 15 U.S.C. 1679a defines "consumer", "consumer credit
--    transaction", "credit repair organization" and "credit", but not "business day", and the research gives no definition (CR §6.4:
--    "business-day calendar with US holidays [A]"). Not counting Saturday gives the longer window, the more careful default (spec §11);
--    the question is Appendix A item 5 for counsel.
--  * An unknown time zone raises 22023: the deadline is never guessed.
create function private.croa_deadline(p_signed_at timestamptz, p_tz text) returns timestamptz
language sql immutable strict parallel safe set search_path = ''
as $$
  select (private.add_business_days((p_signed_at at time zone p_tz)::date, 3) + 1)::timestamp at time zone p_tz
$$;

revoke execute on function private.us_federal_holidays(int), private.add_business_days(date, int), private.croa_deadline(timestamptz, text)
  from public, anon, authenticated, service_role;
