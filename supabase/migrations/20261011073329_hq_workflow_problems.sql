-- Engine Task 16: the Agency HQ flag "Workflow failing". agency_hq_summary() gains a last column, workflow_problems: per client, the
-- non-test runs that failed, the runs a loop guard paused (SELF_TRIGGER, LOOP_NODE_VISITS), the starts the RUNS_PER_DAY guard refused in
-- the last 24 hours, the connections that are invalid while a workflow that is on needs them in its live version, the schedules that
-- stopped firing (on, schedule trigger, next_fire_at null), the stalled runs (private.engine_stalled_runs, EN43) and the events the
-- matcher set aside with an error in the last 24 hours. Runs paused with WORKFLOW_OFF and test runs do not count. Beyond the plan's four
-- sources: stopped schedules and set-aside events are the Tasks 10/16 carry, stalled runs the EN43 health carry. The two that live where
-- members cannot read (the stalled-run view and the event queue) are counted by public.hq_engine_problems(), a definer that answers only
-- for the clients the caller reaches (accessible_client_ids, aal2).
-- It is in public, as workflow_set_aside_events is: members have no usage on schema private, so the invoker summary cannot call a
-- private function by name.
--
-- The return type changes, so the function is dropped and re-created. Its body is the newest one, 20261011021801_hq_mrr_own_accounts.sql
-- (plans ruling PL15: own accounts read no billing column), copied unchanged except for the new column, the problems CTE and its join.
-- Still security invoker with search_path = '': each member reads only the rows RLS gives them (staff: their assigned clients, no billing).
-- Indexes: enrollments_problem_idx (failed and paused runs), enrollments_stalled_idx (the view's runs; the ponytail note on the view asked
-- for it) and automation_events_set_aside_idx (set-aside events are rare, so the index is small).
-- EN13: this migration is re-stamped before the engine merges to main.

create index enrollments_problem_idx on public.enrollments (client_id) where status in ('failed', 'paused');
create index enrollments_stalled_idx on public.enrollments (client_id) where status = 'active' and expired_leases > 5;
create index automation_events_set_aside_idx on private.automation_events (client_id) where error_code is not null;

-- Per client the caller reaches: its stalled runs (EN43) plus the events the matcher set aside with an error in the last 24 hours.
-- accessible_client_ids is empty without aal2, so a member without MFA gets nothing.
create function public.hq_engine_problems() returns table (client_id bigint, problems int)
language sql stable security definer set search_path = ''
as $$
  select x.client_id, count(*)::int
  from (
    select s.client_id from private.engine_stalled_runs s
    union all
    select a.client_id from private.automation_events a where a.error_code is not null and a.processed_at >= now() - interval '24 hours'
  ) x
  where x.client_id = any (array(select private.accessible_client_ids()))
  group by x.client_id;
$$;
revoke execute on function public.hq_engine_problems() from public, anon, service_role;
grant execute on function public.hq_engine_problems() to authenticated; -- agency_hq_summary runs as the caller

drop function public.agency_hq_summary();

create function public.agency_hq_summary()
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
  went_live_on date,
  workflow_problems int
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
  ),
  -- Workflow problems (engine Task 16): what in the client's automations waits for a person, one count per client from one pass over
  -- each source. Test runs never count, nor a run paused because its workflow is off (it goes on by itself when the workflow is on).
  problems as (
    select p.client_id, sum(p.n)::int as workflow_problems
    from (
      -- runs that failed, or that a loop guard paused (spec §4.6); read through enrollments_problem_idx
      select e.client_id, 1 as n
      from public.enrollments e
      where (e.status = 'failed' or (e.status = 'paused' and e.error_code in ('SELF_TRIGGER', 'LOOP_NODE_VISITS'))) and not e.test
      union all
      -- starts the 10-runs-a-day guard refused in the last 24 hours (the matcher's lines, which belong to no run)
      select h.client_id, 1
      from public.enrollment_events h
      where h.enrollment_id is null and h.kind = 'blocked' and h.reason_code = 'RUNS_PER_DAY' and not h.test
        and h.created_at >= now() - interval '24 hours'
      union all
      -- connections that stopped working while a workflow that is on needs them in its live version (one count per connection)
      select k.client_id, 1
      from public.connections k
      where k.status = 'invalid'
        and exists (select from public.workflows w
                    join public.workflow_versions v on v.client_id = w.client_id and v.id = w.current_version_id
                    where w.client_id = k.client_id and w.enabled and w.deleted_at is null and k.provider = any (v.needs))
      union all
      -- schedules that stopped firing: engine_fire_schedules could not work out their next time (next_fire_at null while on)
      select w.client_id, 1
      from public.workflows w
      where w.enabled and w.deleted_at is null and w.next_fire_at is null and w.trigger_kinds @> array['schedule']
      union all
      -- stalled runs and events set aside in the last 24 hours: members cannot read them, so a definer counts them for the caller's clients
      select x.client_id, x.problems from public.hq_engine_problems() x
    ) p
    group by p.client_id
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
         case when p.internal then null else b.went_live_on end,
         coalesce(pr.workflow_problems, 0)
  from c
  left join leads l on l.client_id = c.id
  left join deals d on d.client_id = c.id
  left join overdue o on o.client_id = c.id
  left join sync s on s.client_id = c.id
  left join public.client_billing b on b.client_id = c.id
  left join public.client_plans p on p.client_id = c.id
  left join problems pr on pr.client_id = c.id
  order by c.name, c.id;
$$;

revoke execute on function public.agency_hq_summary() from public, anon;
grant execute on function public.agency_hq_summary() to authenticated;
