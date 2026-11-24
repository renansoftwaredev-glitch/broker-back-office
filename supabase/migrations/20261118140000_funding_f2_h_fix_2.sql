-- Task F2-H fix round 2 (ruling EN935; the scoped re-review's second point). The committed migrations stay as they are.
--  * public.document_link_handed_out (new): whether a link of a client the caller reaches has a token row (private.document_link_tokens),
--    for funding_files, which runs as the caller (security invoker), cannot read the token rows and has no use of schema private.
--  * public.funding_files (newest: 20261011050730_perf_funding_query_shapes.sql), re-created with every column, its security invoker mode,
--    search_path '' and grants kept: an applicant's link counts only once a token of it was handed out (Funding HQ without the lender hub:
--    "Documents incomplete N days after the link" and the 7-day score; Agency HQ's stuck files).

-- A link's token was handed out: a token row of it (the email's, Copy link's, the online application's own), for a client the caller
-- reaches only (any other link reads false).
create function public.document_link_handed_out(p_client_id bigint, p_link_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.has_client_access(p_client_id)
         and exists (select 1 from private.document_link_tokens t where t.client_id = p_client_id and t.link_id = p_link_id);
$$;
revoke execute on function public.document_link_handed_out(bigint, bigint) from public, anon;
grant execute on function public.document_link_handed_out(bigint, bigint) to authenticated; -- funding_files runs as the caller

-- As 20261011050730_perf_funding_query_shapes.sql, except that an applicant's link counts once its token was handed out.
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
  -- F2-H fix round 2 (EN935, 2): an applicant's link (it asks the application) counts only once a token of it was handed out (a token row:
  -- the email, Copy link, the online application's own), so the staff form's link made at the save never counts from that day
  lk as (
    select u.client_id, u.id, max(u.opportunity_id) as opportunity_id, max(u.created_at) as created_at,
           count(u.status) filter (where u.kind = 'document')::int as requested,
           count(*) filter (where u.kind = 'document' and u.status in ('received', 'accepted', 'done'))::int as received,
           case when bool_and(u.status in ('received', 'accepted', 'done')) filter (where u.kind = 'document')
                then max(u.received_at) filter (where u.kind = 'document') end as complete_at
    from (
      select l.client_id, l.id, l.opportunity_id, l.created_at, null::text as kind, null::text as status, null::timestamptz as received_at
      from c join public.document_links l on l.client_id = c.id
      union all
      select r.client_id, r.link_id, null, null, r.kind, r.status, r.received_at
      from c join public.document_requests r on r.client_id = c.id
      where r.kind in ('document', 'application')
    ) u
    group by u.client_id, u.id
    having count(u.created_at) > 0 and count(u.status) filter (where u.kind = 'document') > 0
       and (not bool_or(u.kind = 'application') or public.document_link_handed_out(u.client_id, u.id))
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
