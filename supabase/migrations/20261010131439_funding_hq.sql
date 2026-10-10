-- Funding & Credit pack Task 28 (spec §9.3; FB §7; DL §9.8; carries 1-9, rulings FR46, FR46b, FR47, FR49, FR52): the facts Funding HQ
-- reads. src/lib/funding/hq.ts turns them into stuck reasons, tiles, the lender scorecard and upkeep alerts.
--  * All three are security invoker with an empty search_path (FC1): they read only tables their caller may already read, so row-level
--    security decides what comes back. A client out of reach, and an id that does not exist, return no rows (no oracle). Execute is
--    revoked from public and anon and granted to authenticated.
--  * Every clock is a stored time (carry 1): follow_up_due_at, decided_at, offer_at, funded_at, received_at (documents), due_on, late_on
--    and clawback_ends_on. Nothing is recomputed per row. "Today" is the client's date in clients.timezone (carry 2).
--  * Statuses (FR46, FR46b, FR47; carry 3): a submission is decided at offer, accepted, funded or declined; withdrawn is closed but neither
--    a decision nor a decline, never counts in submitted, and is reported on its own; approved is offer, accepted or funded.
--  * Money (FR49, FR52): funding_files and funding_lender_stats read no money table, except the count of open commissions, which reads
--    commissions under the money rule (0 for staff without the grant). volume_minimum_cents comes from lender_agreements and
--    funded_30d_cents from the deals' own funded amounts, both readable by members. funding_money_stats reads deal_fees, commissions and
--    commission_events under the money rule, so staff without the grant get zeros.
--  * One bad row must never break a page (as agency_hq_summary): a funded figure that is not an integer or a YYYY-MM-DD date reads as
--    null, and member-written times that are not finite (or are in the future, for stage changes and contacts) are left out.

-- One row per deal in a business_funding or personal_funding pipeline of the clients the caller reaches.
--  * entered_stage_at: the newest stage_change activity, else when the deal was made.
--  * follow_up_due_at: the earliest follow-up of a submission still waiting for the lender's decision (submitted, acknowledged, in
--    underwriting, conditions asked); decided: at least one submission was sent and every one sent and not withdrawn has a decision.
--  * Documents: the deal's newest link that asks for documents (kind document); received means received, accepted or done; complete at
--    the newest receipt once every one is in.
--  * overdue_stips: conditions requested or asked of the client, due before today, on a submission not declined or withdrawn.
--  * offer_expires_on: the earliest offer the client has not answered, expiring today or later, on a submission not declined or
--    withdrawn; offer_chosen: the client accepted an offer on the deal.
--  * funded_cents and funded_on: the deal's own figures as Mark funded writes them (custom.funded_amount in cents, custom.funded_on).
create function public.funding_files()
returns table (
  client_id bigint,
  opportunity_id bigint,
  name text,
  pipeline_key text,
  stage_name text,
  stage_kind text,
  created_on date,
  closed_on date,
  entered_stage_at timestamptz,
  today date,
  follow_up_due_at timestamptz,
  decided boolean,
  link_created_at timestamptz,
  docs_requested int,
  docs_received int,
  docs_complete_at timestamptz,
  overdue_stips int,
  offer_expires_on date,
  offer_chosen boolean,
  funded_cents bigint,
  funded_on date,
  time_zone text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with c as (
    select cl.id, cl.timezone, (now() at time zone cl.timezone)::date as today
    from public.clients cl
  )
  select o.client_id, o.id, o.name, p.key, s.name, s.kind,
         case when isfinite(o.created_at) then (o.created_at at time zone c.timezone)::date end,
         case when isfinite(o.closed_at) then (o.closed_at at time zone c.timezone)::date end,
         coalesce(st.entered_at, case when isfinite(o.created_at) and o.created_at <= now() then o.created_at end),
         c.today,
         sub.follow_up_due_at,
         sub.decided,
         lk.created_at,
         coalesce(lk.requested, 0),
         coalesce(lk.received, 0),
         lk.complete_at,
         stp.overdue,
         ofr.expires_on,
         ofr.chosen,
         case when jsonb_typeof(o.custom -> 'funded_amount') = 'number' and pg_input_is_valid(o.custom ->> 'funded_amount', 'bigint')
              then (o.custom ->> 'funded_amount')::bigint end,
         case when o.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(o.custom ->> 'funded_on', 'date')
              then (o.custom ->> 'funded_on')::date end,
         c.timezone
  from c
  join public.opportunities o on o.client_id = c.id
  join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id
  join public.pipeline_stages s on s.pipeline_id = o.pipeline_id and s.id = o.stage_id
  cross join lateral (
    select max(a.created_at) as entered_at
    from public.activities a
    where a.client_id = o.client_id and a.opportunity_id = o.id and a.type = 'stage_change' and a.created_at <= now() and isfinite(a.created_at)
  ) st
  cross join lateral (
    select min(x.follow_up_due_at) filter (where x.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested')) as follow_up_due_at,
           count(*) filter (where x.status not in ('packaged', 'withdrawn')) > 0
             and count(*) filter (where x.status in ('submitted', 'acknowledged', 'in_underwriting', 'stips_requested')) = 0 as decided
    from public.submissions x
    where x.client_id = o.client_id and x.opportunity_id = o.id
  ) sub
  left join lateral (
    select l.created_at,
           count(*)::int as requested,
           count(*) filter (where r.status in ('received', 'accepted', 'done'))::int as received,
           case when bool_and(r.status in ('received', 'accepted', 'done')) then max(r.received_at) end as complete_at
    from public.document_links l
    join public.document_requests r on r.client_id = l.client_id and r.link_id = l.id and r.kind = 'document'
    where l.client_id = o.client_id and l.opportunity_id = o.id
    group by l.id, l.created_at
    order by l.created_at desc, l.id desc
    limit 1
  ) lk on true
  cross join lateral (
    select count(*)::int as overdue
    from public.submissions x
    join public.submission_stips t on t.client_id = x.client_id and t.submission_id = x.id
    where x.client_id = o.client_id and x.opportunity_id = o.id and x.status not in ('declined', 'withdrawn')
      and t.status in ('requested', 'asked_of_client') and t.due_on < c.today
  ) stp
  cross join lateral (
    select min(f.expires_on) filter (where f.client_choice is null and x.status not in ('declined', 'withdrawn')
                                       and isfinite(f.expires_on) and f.expires_on >= c.today) as expires_on,
           coalesce(bool_or(f.client_choice = 'accepted'), false) as chosen
    from public.offers f
    join public.submissions x on x.client_id = f.client_id and x.id = f.submission_id
    where f.client_id = o.client_id and f.opportunity_id = o.id
  ) ofr
  where p.key in ('business_funding', 'personal_funding')
$$;

-- One row per lender of the client, whatever its status (hq.ts decides which rows the scorecard shows), ordered by name.
--  * Counts are over the submissions sent (submitted_at) on a day from p_from to p_to in the client's zone: submitted (not withdrawn),
--    approved, with an offer on file, funded, and withdrawn on its own (carry 3). Medians are elapsed days (24 hours each) to one
--    decimal, from sent to decided_at and to funded_at; stips_per_deal is conditions over submitted; decline_codes counts each reason.
--  * last_contact_on: the newest call, text or email logged on the lender's manager or backup contact, or submission sent to it, as the
--    client's date. next_review_on is the lender's.
--  * volume_minimum_cents: the largest minimum of its active agreements; has_active_agreement: one is active.
--  * funded_30d_cents: the funded amounts of deals funded through it (its submission is funded) with funding dates in the last 30 days
--    (today and the 29 before, as brokerFigures counts them).
--  * open_commissions: its commissions not received yet or still in their clawback window (spec §5.1: an offboarded lender still tracks
--    them), read under the money rule.
create function public.funding_lender_stats(p_client_id bigint, p_from date, p_to date)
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
  sent as (
    select x.lender_id, x.status, x.decline_code,
           extract(epoch from x.decided_at - x.submitted_at) / 86400 as decision_days,
           extract(epoch from x.funded_at - x.submitted_at) / 86400 as funding_days,
           (select count(*) from public.submission_stips t where t.client_id = x.client_id and t.submission_id = x.id) as stips,
           exists (select 1 from public.offers f
                   where f.client_id = x.client_id and f.opportunity_id = x.opportunity_id and f.submission_id = x.id) as has_offer
    from c
    join public.submissions x on x.client_id = c.id
    where x.submitted_at is not null and (x.submitted_at at time zone c.timezone)::date between p_from and p_to
  ),
  counts as (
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
  declines as (
    select d.lender_id, jsonb_object_agg(d.decline_code, d.n) as codes
    from (select s.lender_id, s.decline_code, count(*)::int as n from sent s where s.status = 'declined' group by s.lender_id, s.decline_code) d
    group by d.lender_id
  ),
  contacted as (
    select l.id as lender_id, max(a.created_at) as at
    from c
    join public.lenders l on l.client_id = c.id
    join public.activities a on a.client_id = l.client_id and a.contact_id in (l.manager_contact_id, l.backup_contact_id)
    where a.type in ('call', 'sms', 'email') and a.created_at <= now() and isfinite(a.created_at)
    group by l.id
  ),
  last_sent as (
    select x.lender_id, max(x.submitted_at) as at
    from c
    join public.submissions x on x.client_id = c.id
    group by x.lender_id
  ),
  agreements as (
    select a.lender_id, max(a.volume_minimum_cents) as volume_minimum_cents
    from c
    join public.lender_agreements a on a.client_id = c.id
    where a.status = 'active'
    group by a.lender_id
  ),
  funded_30d as (
    select x.lender_id, sum(fd.cents)::bigint as cents
    from c
    join public.submissions x on x.client_id = c.id and x.status = 'funded'
    join public.opportunities o on o.client_id = x.client_id and o.id = x.opportunity_id
    cross join lateral (
      select case when jsonb_typeof(o.custom -> 'funded_amount') = 'number' and pg_input_is_valid(o.custom ->> 'funded_amount', 'bigint')
                  then (o.custom ->> 'funded_amount')::bigint end as cents,
             case when o.custom ->> 'funded_on' ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(o.custom ->> 'funded_on', 'date')
                  then (o.custom ->> 'funded_on')::date end as funded_on
    ) fd
    where fd.funded_on between c.today - 29 and c.today
    group by x.lender_id
  ),
  open_payouts as (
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

-- The money tiles of one client: one row while the client is in reach (zeros for staff without the money grant), none otherwise.
--  * In the period (stored dates from p_from to p_to): fees invoiced (invoiced_on; invoiced or paid), fees collected (paid_on: a paid fee's
--    amount paid, else its amount; an invoiced fee's part paid), commissions expected (due_on), commissions received (received_on) and
--    clawbacks (commission_events of kind clawback, on_date). Commissions of every lender count, offboarded ones too (spec §5.1).
--  * As of today: fees outstanding (to_invoice plus the unpaid part of invoiced fees; void and paid fees are not) and commissions late
--    (not received, with an amount and a due date, past late_on: payoutState's rule).
create function public.funding_money_stats(p_client_id bigint, p_from date, p_to date)
returns table (
  fees_invoiced_cents bigint,
  fees_collected_cents bigint,
  fees_outstanding_cents bigint,
  commissions_expected_cents bigint,
  commissions_received_cents bigint,
  commissions_late int,
  clawbacks int
)
language sql
stable
security invoker
set search_path = ''
as $$
  with c as (
    select cl.id, (now() at time zone cl.timezone)::date as today
    from public.clients cl
    where cl.id = p_client_id
  ),
  fee_sums as (
    select coalesce(sum(f.amount_cents) filter (where f.status in ('invoiced', 'paid') and f.invoiced_on between p_from and p_to), 0)::bigint as invoiced,
           coalesce(sum(case when f.status = 'paid' then coalesce(f.paid_cents, f.amount_cents) else f.paid_cents end)
                      filter (where f.status in ('invoiced', 'paid') and f.paid_on between p_from and p_to), 0)::bigint as collected,
           coalesce(sum(case when f.status = 'to_invoice' then f.amount_cents else greatest(f.amount_cents - coalesce(f.paid_cents, 0), 0) end)
                      filter (where f.status in ('to_invoice', 'invoiced')), 0)::bigint as outstanding
    from c
    join public.deal_fees f on f.client_id = c.id
  ),
  commission_sums as (
    select coalesce(sum(m.expected_cents) filter (where m.due_on between p_from and p_to), 0)::bigint as expected,
           coalesce(sum(m.received_cents) filter (where m.received_on between p_from and p_to), 0)::bigint as received,
           count(*) filter (where m.received_on is null and m.expected_cents is not null and m.due_on is not null and m.late_on < c.today)::int as late
    from c
    join public.commissions m on m.client_id = c.id
  ),
  clawback_count as (
    select count(*)::int as n
    from c
    join public.commission_events e on e.client_id = c.id
    where e.kind = 'clawback' and e.on_date between p_from and p_to
  )
  select fs.invoiced, fs.collected, fs.outstanding, cs.expected, cs.received, cs.late, cc.n
  from c, fee_sums fs, commission_sums cs, clawback_count cc
$$;

revoke execute on function public.funding_files(), public.funding_lender_stats(bigint, date, date), public.funding_money_stats(bigint, date, date)
  from public, anon;
grant execute on function public.funding_files(), public.funding_lender_stats(bigint, date, date), public.funding_money_stats(bigint, date, date)
  to authenticated;
