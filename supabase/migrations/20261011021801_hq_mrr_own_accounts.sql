-- Plans ruling PL15: an own account (client_plans.internal) is not billed, so Agency HQ leaves it out of recurring revenue.
-- The same function as 20261008200353_agency_hq_summary_bounds.sql (the newest body: same signature, columns, security invoker,
-- search_path = ''), with one change: for an own account the five billing columns (billing_status, monthly_fee_cents, term_ends_on,
-- started_on, went_live_on) read null, as for a client with no billing record. The page sums monthly_fee_cents of the active and past due
-- clients, so a fee left on an own account adds nothing, and no renewal, onboarding or payment flag fires for it. The row itself stays.
-- security invoker: client_plans is readable by owners and admins only, so staff read no flag and (as before) no billing column.

create or replace function public.agency_hq_summary()
returns table (
  client_id bigint,
  name text,
  pack_key text,
  pack_version int,
  timezone text,
  today date,
  client_since date,
  leads_7d int,
  leads_week int,
  last_lead_on date,
  open_value_cents bigint,
  won_month_cents bigint,
  overdue_tasks int,
  oldest_overdue_on date,
  last_sync_status text,
  billing_status text,
  monthly_fee_cents bigint,
  term_ends_on date,
  started_on date,
  went_live_on date
)
language sql
stable
security invoker
set search_path = ''
as $$
  with c as (
    select cl.id, cl.name, cl.pack_key, cl.pack_version, cl.timezone,
           (now() at time zone cl.timezone)::date as today,
           (cl.created_at at time zone cl.timezone)::date as client_since
    from public.clients cl
    where cl.status = 'active'
  ),
  -- Leads: contacts a person made, not imported ones (the dashboard rule). The week starts on the client's local Monday.
  -- parity Task 21: add deleted_at is null filters here
  leads as (
    select c.id as client_id,
           count(*) filter (where (k.created_at at time zone c.timezone)::date >= c.today - 6)::int as leads_7d,
           count(*) filter (where (k.created_at at time zone c.timezone)::date >= c.today - (extract(isodow from c.today)::int - 1))::int as leads_week,
           max((k.created_at at time zone c.timezone)::date) as last_lead_on
    from c
    join public.contacts k on k.client_id = c.id
    where k.imported_at is null
      and k.created_at >= now() - interval '61 days'
      and k.created_at <= now()
    group by c.id
  ),
  -- Deals: everything open, plus the won ones inside the 32-day window, summed per client; the month is the client's local month.
  -- date_trunc runs on a timestamp, so the result does not depend on the session time zone.
  -- parity Task 21: add deleted_at is null filters here
  deals as (
    select c.id as client_id,
           coalesce(sum(o.value_cents) filter (where o.status = 'open'), 0)::bigint as open_value_cents,
           coalesce(sum(o.value_cents) filter (
             where o.status = 'won' and (o.closed_at at time zone c.timezone)::date >= date_trunc('month', c.today::timestamp)::date
           ), 0)::bigint as won_month_cents
    from c
    join public.opportunities o on o.client_id = c.id
    where o.status = 'open'
       or (o.status = 'won' and o.closed_at >= now() - interval '32 days' and o.closed_at <= now())
    group by c.id
  ),
  -- Overdue: every open task past its due time, whoever it is assigned to.
  overdue as (
    select c.id as client_id,
           count(*)::int as overdue_tasks,
           min((t.due_at at time zone c.timezone)::date) as oldest_overdue_on
    from c
    join public.tasks t on t.client_id = c.id
    where t.done_at is null and t.due_at < now() and t.due_at >= now() - interval '5 years'
    group by c.id
  ),
  -- The newest sync job per client (highest id), whatever its status.
  sync as (
    select distinct on (j.client_id) j.client_id, j.status
    from public.sync_jobs j
    join c on c.id = j.client_id
    order by j.client_id, j.id desc
  )
  select c.id, c.name, c.pack_key, c.pack_version, c.timezone, c.today, c.client_since,
         coalesce(l.leads_7d, 0), coalesce(l.leads_week, 0), l.last_lead_on,
         coalesce(d.open_value_cents, 0), coalesce(d.won_month_cents, 0),
         coalesce(o.overdue_tasks, 0), o.oldest_overdue_on,
         s.status,
         case when p.internal then null else b.billing_status end,
         case when p.internal then null else b.monthly_fee_cents end,
         case when p.internal then null else b.term_ends_on end,
         case when p.internal then null else b.started_on end,
         case when p.internal then null else b.went_live_on end
  from c
  left join leads l on l.client_id = c.id
  left join deals d on d.client_id = c.id
  left join overdue o on o.client_id = c.id
  left join sync s on s.client_id = c.id
  left join public.client_billing b on b.client_id = c.id
  left join public.client_plans p on p.client_id = c.id
  order by c.name, c.id;
$$;

revoke execute on function public.agency_hq_summary() from public, anon;
grant execute on function public.agency_hq_summary() to authenticated;
