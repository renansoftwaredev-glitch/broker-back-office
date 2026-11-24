-- Grant intelligence Phase 3 Task 14, fix round 1 (task-14-review.md I-2; ruling T14-f). 20261124100047 is unchanged; the function is re-created
-- whole with the same security invoker setting, revokes and grants. Change: awards to individuals, masked by USAspending as "INDIVIDUAL RECIPIENT"
-- with no UEI (LIVE CHECK 1g), are no recipient (counted in no_recipient), so they make no false repeat recipient. The name is matched exactly as
-- recorded, ignoring case and outer spaces (the fallback already lower-cases and trims).
create or replace function public.grant_award_pattern_numbers(p_opportunity_id bigint) returns jsonb
language sql stable security invoker set search_path = ''
begin atomic
  with g as (
    select coalesce((select o.assistance_listings from public.grant_opportunities o where o.id = p_opportunity_id), '{}') as listings
  ),
  s as (
    select a.* from public.grant_award_links l join public.grant_awards a on a.id = l.award_id where l.opportunity_id = p_opportunity_id
  ),
  who as (
    -- a recipient is the UEI, else the lower-cased name; the masked name USAspending gives awards to individuals ("INDIVIDUAL RECIPIENT",
    -- no UEI: LIVE CHECK 1g, Task 11) names no one, so it is no recipient: it joins no repeat group and is not counted as one recipient
    select case when nullif(recipient_uei, '') is not null then recipient_uei
                when lower(btrim(recipient_name)) = 'individual recipient' then null
                else nullif(lower(btrim(recipient_name)), '') end as k
    from s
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
