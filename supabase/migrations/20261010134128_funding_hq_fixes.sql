-- Funding Task 28, fix round 1 (review of 71a7b77: m1, m2, m3, m7). 20261010131439_funding_hq.sql stays as committed.
--  * m1: funding_files takes p_client_id bigint default null. Null reads every reachable client (Agency HQ); a client id reads only that
--    client, filtered inside the function, so the Funding HQ page no longer pays for every client of the agency. A new parameter needs
--    drop function and create: security invoker, search_path '' and the grants are restated as before (revoked from public and anon,
--    granted to authenticated).
--  * m3: the all-clients call (p_client_id null) leaves out archived clients (clients.status = 'archived'), as agency_hq_summary keeps only
--    clients.status = 'active'. A call for one client reads it whatever its status, so a client's own Funding HQ stays whole and agrees
--    with funding_lender_stats and funding_money_stats, which take the client the same way.
--  * m2: a partial index for the stage-entry lookup, so a deal's newest stage change is read without scanning its notes, calls and emails.
--  * m7: fees_collected_cents books each fee's amount paid on its last payment date. The schema keeps one cumulative paid_cents and one
--    paid_on per fee, not each payment, so a fee part paid in one month and finished in the next counts all of it in the second. The
--    function says so in its comment; the tile is labelled "by last payment date" (FEES_COLLECTED_LABEL, src/lib/funding/hq.ts).

drop function public.funding_files();

-- As 20261010131439_funding_hq.sql, plus p_client_id (m1) and the active-clients rule of the all-clients call (m3).
create function public.funding_files(p_client_id bigint default null)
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
    where (p_client_id is null and cl.status = 'active') or cl.id = p_client_id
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

revoke execute on function public.funding_files(bigint) from public, anon;
grant execute on function public.funding_files(bigint) to authenticated;

-- m2: the newest stage_change of a deal (funding_files' entered_stage_at)
create index activities_stage_change_idx on public.activities (client_id, opportunity_id, created_at desc) where type = 'stage_change';

-- m7
comment on function public.funding_money_stats(bigint, date, date) is
  'fees_collected_cents books each fee''s amount paid on its last payment date (deal_fees.paid_on): the schema keeps no record of each payment.';
