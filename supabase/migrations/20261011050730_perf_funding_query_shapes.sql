-- Refactor & optimize, batch B1 (audit-db.md F1, F2; ruling RO6): funding_files and funding_lender_stats in a shape the planner cannot
-- turn quadratic. Both stay security invoker with an empty search_path (FC1: row-level security decides what comes back), with the same
-- signature, columns and rows; their revokes and grants are restated. Earlier migrations stay as committed.
--  * Why: under row-level security every table read adds `client_id = any (<the reachable ids>)`, which the planner estimates as ten ids,
--    so per-deal lookups were estimated at one row and served by whichever small client_id index came first, filtering every row of the
--    client for each deal (or each submission). The cost grew with the square of a client's deals: Agency HQ 11 s and a 5,000-deal
--    funding page 9 s at 200 clients and 25,000 deals.
--  * The fix (RO6, invoker kept): no lookup per deal and no join between two large row sets. Each table is read once per client, by
--    client_id (a nested loop over the clients is the right plan whatever the estimate), and the rows are grouped by submission, link and
--    deal (union all, then group by). The lender figures' lender-keyed parts are materialized (computed once, not once per lender), and
--    the funded deal behind a submission is read by its primary key. Measured on the same data: Agency HQ 11 s -> 0.13 s, the 5,000-deal
--    page 9 s -> 33 ms, its lender figures 1.06 s -> 25 ms. A security definer form with grouped joins was at best 1.5x faster at that
--    scale and fell to 1.1 s after a re-analyze changed its join plan (b1-report.md), so it was not taken.
--  * Same rows: supabase/tests/funding_hq.test.sql compares both functions with their previous bodies, row for row, for an owner, an
--    admin, staff with and without the money grant, another agency, a caller without MFA and a client without the lender hub.

-- ---------------------------------------------------------------- funding_files

-- As 20261010164225_funding_pack_scope.sql (the columns and their meaning are described in 20261010131439_funding_hq.sql).
create or replace function public.funding_files(p_client_id bigint default null)
returns table (client_id bigint, opportunity_id bigint, name text, pipeline_key text, stage_name text, stage_kind text, created_on date,
  closed_on date, entered_stage_at timestamptz, today date, follow_up_due_at timestamptz, decided boolean, link_created_at timestamptz,
  docs_requested int, docs_received int, docs_complete_at timestamptz, overdue_stips int, offer_expires_on date, offer_chosen boolean,
  funded_cents bigint, funded_on date, time_zone text)
language sql stable security invoker set search_path = ''
as $$
  with c as (
    select cl.id, cl.timezone, (now() at time zone cl.timezone)::date as today
    from public.clients cl
    where cl.pack_key = 'funding' and ((p_client_id is null and cl.status = 'active') or cl.id = p_client_id)
  ),
  -- One row per submission of those clients: its deal, status and follow-up, its overdue conditions (requested or asked of the client,
  -- due before the client's today) and its offers (the earliest unanswered one expiring today or later; whether one was accepted). A
  -- condition or offer whose submission is not readable is left out (having), as the old inner joins did.
  sub as (
    select u.client_id, max(u.opportunity_id) as opportunity_id, max(u.status) as status, max(u.follow_up_due_at) as follow_up_due_at,
           count(*) filter (where u.overdue) as overdue,
           min(u.expires_on) filter (where u.offer and u.client_choice is null and isfinite(u.expires_on) and u.expires_on >= u.today) as expires_on,
           bool_or(u.client_choice = 'accepted') as chosen
    from (
      select x.client_id, x.id, x.opportunity_id, x.status, x.follow_up_due_at, false as overdue, false as offer, null::date as expires_on,
             null::text as client_choice, c.today
      from c join public.submissions x on x.client_id = c.id
      union all
      select t.client_id, t.submission_id, null, null, null, t.status in ('requested', 'asked_of_client') and t.due_on < c.today, false, null, null, c.today
      from c join public.submission_stips t on t.client_id = c.id
      union all
      select f.client_id, f.submission_id, null, null, null, false, true, f.expires_on, f.client_choice, c.today
      from c join public.offers f on f.client_id = c.id
    ) u
    group by u.client_id, u.id
    having count(u.status) > 0
  ),
  -- One row per link that asks for documents (kind document): its deal, when it was made, and its requested, received and complete counts.
  lk as (
    select u.client_id, u.id, max(u.opportunity_id) as opportunity_id, max(u.created_at) as created_at, count(u.status)::int as requested,
           count(*) filter (where u.status in ('received', 'accepted', 'done'))::int as received,
           case when bool_and(u.status in ('received', 'accepted', 'done')) then max(u.received_at) end as complete_at
    from (
      select l.client_id, l.id, l.opportunity_id, l.created_at, null::text as status, null::timestamptz as received_at
      from c join public.document_links l on l.client_id = c.id
      union all
      select r.client_id, r.link_id, null, null, r.status, r.received_at
      from c join public.document_requests r on r.client_id = c.id
      where r.kind = 'document'
    ) u
    group by u.client_id, u.id
    having count(u.created_at) > 0 and count(u.status) > 0
  ),
  -- One row per funding deal: the deal's own row, its stage changes, its submissions (above) and its links (above), grouped by deal. A
  -- group without the deal's own row (another pipeline) is dropped. The newest link wins, the higher id on a tie, as before.
  d as (
    select u.client_id, u.opportunity_id,
           any_value(u.name) filter (where u.deal) as name, any_value(u.pipeline_key) filter (where u.deal) as pipeline_key,
           any_value(u.stage_name) filter (where u.deal) as stage_name, any_value(u.stage_kind) filter (where u.deal) as stage_kind,
           any_value(u.created_at) filter (where u.deal) as created_at, any_value(u.closed_at) filter (where u.deal) as closed_at,
           any_value(u.custom) filter (where u.deal) as custom, any_value(u.timezone) filter (where u.deal) as timezone,
           any_value(u.today) filter (where u.deal) as today,
           max(u.entered_at) as entered_at,
           min(u.follow_up_due_at) filter (where u.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested')) as follow_up_due_at,
           count(*) filter (where u.status not in ('packaged', 'withdrawn')) > 0
             and count(*) filter (where u.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested')) = 0 as decided,
           (array_agg(u.link_created_at order by u.link_created_at desc, u.link_id desc) filter (where u.link_id is not null))[1] as link_created_at,
           (array_agg(u.requested order by u.link_created_at desc, u.link_id desc) filter (where u.link_id is not null))[1] as requested,
           (array_agg(u.received order by u.link_created_at desc, u.link_id desc) filter (where u.link_id is not null))[1] as received,
           (array_agg(u.complete_at order by u.link_created_at desc, u.link_id desc) filter (where u.link_id is not null))[1] as complete_at,
           coalesce(sum(u.overdue) filter (where u.status not in ('declined', 'withdrawn')), 0)::int as overdue,
           min(u.expires_on) filter (where u.status not in ('declined', 'withdrawn')) as expires_on,
           coalesce(bool_or(u.chosen), false) as chosen
    from (
      select o.client_id, o.id as opportunity_id, true as deal, o.name, p.key as pipeline_key, s.name as stage_name, s.kind as stage_kind,
             o.created_at, o.closed_at, o.custom, c.timezone, c.today, null::timestamptz as entered_at, null::text as status,
             null::timestamptz as follow_up_due_at, null::bigint as overdue, null::date as expires_on, null::boolean as chosen,
             null::bigint as link_id, null::timestamptz as link_created_at, null::int as requested, null::int as received,
             null::timestamptz as complete_at
      from c
      join public.opportunities o on o.client_id = c.id
      join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id
      join public.pipeline_stages s on s.pipeline_id = o.pipeline_id and s.id = o.stage_id
      where p.key in ('business_funding', 'personal_funding')
      union all
      select a.client_id, a.opportunity_id, false, null, null, null, null, null, null, null, null, null, a.created_at, null, null, null, null,
             null, null, null, null, null, null
      from c join public.activities a on a.client_id = c.id
      where a.type = 'stage_change' and a.opportunity_id is not null and a.created_at <= now() and isfinite(a.created_at)
      union all
      select s.client_id, s.opportunity_id, false, null, null, null, null, null, null, null, null, null, null, s.status, s.follow_up_due_at,
             s.overdue, s.expires_on, s.chosen, null, null, null, null, null
      from sub s
      union all
      select l.client_id, l.opportunity_id, false, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
             l.id, l.created_at, l.requested, l.received, l.complete_at
      from lk l
      where l.opportunity_id is not null
    ) u
    group by u.client_id, u.opportunity_id
    having bool_or(u.deal)
  )
  select d.client_id, d.opportunity_id, d.name, d.pipeline_key, d.stage_name, d.stage_kind,
         case when isfinite(d.created_at) then (d.created_at at time zone d.timezone)::date end,
         case when isfinite(d.closed_at) then (d.closed_at at time zone d.timezone)::date end,
         coalesce(d.entered_at, case when isfinite(d.created_at) and d.created_at <= now() then d.created_at end),
         d.today, d.follow_up_due_at, d.decided, d.link_created_at, coalesce(d.requested, 0), coalesce(d.received, 0), d.complete_at,
         d.overdue, d.expires_on, d.chosen,
         case when jsonb_typeof(d.custom -> 'funded_amount') = 'number' and pg_input_is_valid(d.custom ->> 'funded_amount', 'bigint')
              then (d.custom ->> 'funded_amount')::bigint end,
         case when d.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(d.custom ->> 'funded_on', 'date')
              then (d.custom ->> 'funded_on')::date end,
         d.timezone
  from d
$$;

revoke execute on function public.funding_files(bigint) from public, anon;
grant execute on function public.funding_files(bigint) to authenticated;

-- ---------------------------------------------------------------- funding_lender_stats

-- As 20261010131439_funding_hq.sql, except the sent CTE (grouped, above), funded_30d (the deal by its primary key) and materialized
-- lender-keyed CTEs; every other CTE is unchanged.
create or replace function public.funding_lender_stats(p_client_id bigint, p_from date, p_to date)
returns table (
  lender_id bigint,
  name text,
  submitted int,
  approved int,
  offers int,
  funded int,
  median_days_to_decision numeric,
  median_days_to_funding numeric,
  stips_per_deal numeric,
  decline_codes jsonb,
  last_contact_on date,
  next_review_on date,
  volume_minimum_cents bigint,
  funded_30d_cents bigint,
  withdrawn int,
  status text,
  has_active_agreement boolean,
  open_commissions int
)
language sql
stable
security invoker
set search_path = ''
as $$
  with c as (
    select cl.id, cl.timezone, (now() at time zone cl.timezone)::date as today
    from public.clients cl
    where cl.id = p_client_id
  ),
  -- One row per submission sent in the period, with its condition count and whether it has an offer: the submissions, conditions and
  -- offers of the client are each read once and grouped by submission, instead of two lookups per submission.
  sent as (
    select any_value(u.lender_id) filter (where u.sent) as lender_id, any_value(u.status) filter (where u.sent) as status,
           any_value(u.decline_code) filter (where u.sent) as decline_code,
           any_value(u.decision_days) filter (where u.sent) as decision_days, any_value(u.funding_days) filter (where u.sent) as funding_days,
           count(*) filter (where u.stip) as stips,
           bool_or(u.offer) as has_offer
    from (
      select x.id, true as sent, x.lender_id, x.status, x.decline_code,
             extract(epoch from x.decided_at - x.submitted_at) / 86400 as decision_days,
             extract(epoch from x.funded_at - x.submitted_at) / 86400 as funding_days,
             false as stip, false as offer
      from c
      join public.submissions x on x.client_id = c.id
      where x.submitted_at is not null and (x.submitted_at at time zone c.timezone)::date between p_from and p_to
      union all
      select t.submission_id, false, null, null, null, null, null, true, false
      from c
      join public.submission_stips t on t.client_id = c.id
      union all
      select f.submission_id, false, null, null, null, null, null, false, true
      from c
      join public.offers f on f.client_id = c.id
    ) u
    group by u.id
    having bool_or(u.sent)
  ),
  counts as materialized (
    select s.lender_id,
           count(*) filter (where s.status <> 'withdrawn')::int as submitted,
           count(*) filter (where s.status in ('offer', 'accepted', 'funded'))::int as approved,
           count(*) filter (where s.status <> 'withdrawn' and s.has_offer)::int as offers,
           count(*) filter (where s.status = 'funded')::int as funded,
           count(*) filter (where s.status = 'withdrawn')::int as withdrawn,
           round((percentile_cont(0.5) within group (order by s.decision_days::float8)
                    filter (where s.status in ('offer', 'accepted', 'funded', 'declined')))::numeric, 1) as decision,
           round((percentile_cont(0.5) within group (order by s.funding_days::float8) filter (where s.status = 'funded'))::numeric, 1) as funding,
           round(sum(s.stips) filter (where s.status <> 'withdrawn') / nullif(count(*) filter (where s.status <> 'withdrawn'), 0), 1) as stips_per_deal
    from sent s
    group by s.lender_id
  ),
  declines as materialized (
    select d.lender_id, jsonb_object_agg(d.decline_code, d.n) as codes
    from (select s.lender_id, s.decline_code, count(*)::int as n from sent s where s.status = 'declined' group by s.lender_id, s.decline_code) d
    group by d.lender_id
  ),
  contacted as materialized (
    select l.id as lender_id, max(a.created_at) as at
    from c
    join public.lenders l on l.client_id = c.id
    join public.activities a on a.client_id = l.client_id and a.contact_id in (l.manager_contact_id, l.backup_contact_id)
    where a.type in ('call', 'sms', 'email') and a.created_at <= now() and isfinite(a.created_at)
    group by l.id
  ),
  last_sent as materialized (
    select x.lender_id, max(x.submitted_at) as at
    from c
    join public.submissions x on x.client_id = c.id
    group by x.lender_id
  ),
  agreements as materialized (
    select a.lender_id, max(a.volume_minimum_cents) as volume_minimum_cents
    from c
    join public.lender_agreements a on a.client_id = c.id
    where a.status = 'active'
    group by a.lender_id
  ),
  funded_30d as materialized (
    select x.lender_id, sum(fd.cents)::bigint as cents
    from c
    join public.submissions x on x.client_id = c.id and x.status = 'funded'
    -- the deal by its primary key (offset 0 keeps it a lookup per funded submission, so no client-wide index can be picked for it)
    cross join lateral (
      select case when jsonb_typeof(o.custom -> 'funded_amount') = 'number' and pg_input_is_valid(o.custom ->> 'funded_amount', 'bigint')
                  then (o.custom ->> 'funded_amount')::bigint end as cents,
             case when o.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(o.custom ->> 'funded_on', 'date')
                  then (o.custom ->> 'funded_on')::date end as funded_on
      from public.opportunities o
      where o.id = x.opportunity_id
      offset 0
    ) fd
    where fd.funded_on between c.today - 29 and c.today
    group by x.lender_id
  ),
  open_payouts as materialized (
    select m.lender_id, count(*)::int as n
    from c
    join public.commissions m on m.client_id = c.id
    where m.received_on is null or m.clawback_ends_on >= c.today
    group by m.lender_id
  )
  select l.id, l.name, coalesce(k.submitted, 0), coalesce(k.approved, 0), coalesce(k.offers, 0), coalesce(k.funded, 0), k.decision, k.funding,
         k.stips_per_deal, coalesce(d.codes, '{}'::jsonb), (greatest(ct.at, ls.at) at time zone c.timezone)::date, l.next_review_on,
         ag.volume_minimum_cents, coalesce(f.cents, 0), coalesce(k.withdrawn, 0), l.status, ag.lender_id is not null, coalesce(op.n, 0)
  from c
  join public.lenders l on l.client_id = c.id
  left join counts k on k.lender_id = l.id
  left join declines d on d.lender_id = l.id
  left join contacted ct on ct.lender_id = l.id
  left join last_sent ls on ls.lender_id = l.id
  left join agreements ag on ag.lender_id = l.id
  left join funded_30d f on f.lender_id = l.id
  left join open_payouts op on op.lender_id = l.id
  order by l.name, l.id
$$;

revoke execute on function public.funding_lender_stats(bigint, date, date) from public, anon;
grant execute on function public.funding_lender_stats(bigint, date, date) to authenticated;
