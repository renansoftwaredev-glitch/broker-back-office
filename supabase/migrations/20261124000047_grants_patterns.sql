-- Grant intelligence Phase 3 Task 14 (spec §9.1, §9.5, §6.4; Review Focus 2; rulings T14-a to T14-e): award patterns computed in SQL.
-- One query over every award linked to the grant (never a selection), security invoker: it sees only the links and grants the caller may
-- read (a member of agency B gets m = 0 for agency A's private grant). The sentences are written in TypeScript from code templates.
--  * Counts are rows only: an award counts once per class, state or year, so no count is below 0 or above m. A negative amount (a
--    de-obligation) stays in amount_range as given and never changes a count.
--  * Percentile method (T14-c): percentile_cont, linear interpolation between the two nearest ordered values, then rounded to whole cents.
--    It runs over the awards that have an amount (n); a null amount is left out.
--  * A recipient is the UEI, else the lower-cased name; an award with neither is counted in no_recipient.
--  * capped: any of the grant's listings is capped. as_of: the oldest detail_done_at among the grant's listings.
-- Returns { award_ids, m, capped, as_of, listings, fiscal_years, kinds: { <kind>: { n, numbers } } }.
create function public.grant_award_pattern_numbers(p_opportunity_id bigint) returns jsonb
language sql stable security invoker set search_path = ''
begin atomic
  with g as (
    select coalesce((select o.assistance_listings from public.grant_opportunities o where o.id = p_opportunity_id), '{}') as listings
  ),
  s as (
    select a.* from public.grant_award_links l join public.grant_awards a on a.id = l.award_id where l.opportunity_id = p_opportunity_id
  ),
  who as (
    select coalesce(nullif(recipient_uei, ''), nullif(lower(btrim(recipient_name)), '')) as k from s
  ),
  per_recipient as (
    select k, count(*) as n from who where k is not null group by k
  ),
  pct as (
    select count(amount_obligated_cents) as n,
           array[percentile_cont(0.1) within group (order by amount_obligated_cents),
                 percentile_cont(0.5) within group (order by amount_obligated_cents),
                 percentile_cont(0.9) within group (order by amount_obligated_cents)] as p
    from s
  ),
  t as (
    select (select count(*) from s) as m,
           (select count(*) from s where cardinality(recipient_classes) = 0) as no_class,
           (select count(*) from s where recipient_state is null) as no_state,
           (select count(*) from s where fiscal_year is null) as no_year,
           (select count(*) from who where k is null) as no_recipient
  )
  select jsonb_build_object(
    'award_ids', coalesce((select jsonb_agg(id order by id) from s), '[]'::jsonb),
    'm', t.m,
    'capped', coalesce((select bool_or(l.capped) from public.grant_award_listings l, g where l.listing = any (g.listings)), false),
    'as_of', (select min(l.detail_done_at) from public.grant_award_listings l, g where l.listing = any (g.listings)),
    'listings', coalesce((select jsonb_agg(x order by x) from (select distinct x from s, unnest(s.assistance_listings) x, g
                                                              where x = any (g.listings)) z), '[]'::jsonb),
    'fiscal_years', coalesce((select jsonb_agg(y order by y) from (select distinct fiscal_year as y from s where fiscal_year is not null) z), '[]'::jsonb),
    'kinds', jsonb_build_object(
      'recipient_class_share', jsonb_build_object('n', t.m - t.no_class, 'numbers',
        coalesce((select jsonb_object_agg(c, n) from (select c, count(distinct s.id) as n from s, unnest(s.recipient_classes) c group by c) z),
                 '{}'::jsonb) || jsonb_build_object('no_class', t.no_class)),
      'amount_range', jsonb_build_object('n', pct.n, 'numbers', case when pct.n = 0 then '{}'::jsonb else jsonb_build_object(
        'p10_cents', round(pct.p[1]::numeric), 'median_cents', round(pct.p[2]::numeric), 'p90_cents', round(pct.p[3]::numeric)) end),
      'state_share', jsonb_build_object('n', t.m - t.no_state, 'numbers',
        coalesce((select jsonb_object_agg(st, n) from (select recipient_state as st, count(*) as n from s where recipient_state is not null group by 1) z),
                 '{}'::jsonb) || jsonb_build_object('no_state', t.no_state)),
      'awards_per_fiscal_year', jsonb_build_object('n', t.m - t.no_year, 'numbers',
        coalesce((select jsonb_object_agg(y::text, n) from (select fiscal_year as y, count(*) as n from s where fiscal_year is not null group by 1) z),
                 '{}'::jsonb) || jsonb_build_object('no_year', t.no_year)),
      'repeat_recipients', jsonb_build_object('n', (select count(*) from per_recipient where n > 1), 'numbers', jsonb_build_object(
        'recipients', (select count(*) from per_recipient), 'repeat_recipients', (select count(*) from per_recipient where n > 1),
        'no_recipient', t.no_recipient))))
  from t, pct;
end;
revoke execute on function public.grant_award_pattern_numbers(bigint) from public, anon;
grant execute on function public.grant_award_pattern_numbers(bigint) to authenticated, service_role;
