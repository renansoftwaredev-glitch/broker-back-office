-- Engine Task 16, fix round 1.
--  * EN61: the workflow list names every reason Agency HQ's "Workflow failing" counts. public.workflow_problems(p_client_id) returns them
--    per workflow (a broken connection per provider), from the same sources as agency_hq_summary's problems CTE; the page words them.
--  * Nothing of a workflow in the trash counts: its failed and paused runs, its RUNS_PER_DAY refusals, its stalled runs and the events set
--    aside for it (the connection and schedule sources already left trashed workflows out). Stalled runs filter out test runs explicitly.
--  * public.hq_engine_problems() now returns one row per client, workflow and reason ('stalled', 'set_aside'), so the workflow list can say
--    which workflow. A set-aside event counts once for each workflow not in the trash that it was meant to start, by the rule of
--    workflow_set_aside_events (its kind is one of the workflow's trigger kinds; a manual start only on the workflow it names): that
--    workflow's run log lists it, so the flag never fires for an event no page shows. A new return type: dropped and re-created.
--  * agency_hq_summary re-created from its newest body (20261011073329_hq_workflow_problems.sql) with the trash filters; same signature, so
--    create or replace; grants restated.
--  * EN62: the GIN index workflows_trigger_kinds is dropped. Task 16's scale EXPLAIN at 5,000 workflows never chose it: the matcher filters
--    workflows by client_id (workflows_client_id_key_key) and the schedule tick reads workflows_next_fire_idx.
--  EN13: this migration is re-stamped before the engine merges to main.

drop index public.workflows_trigger_kinds;

drop function public.hq_engine_problems();

-- Per client the caller reaches, per workflow not in the trash: its stalled runs (EN43) and the events set aside for it in the last 24
-- hours. accessible_client_ids is empty without aal2, so a member without MFA gets nothing. In public, as workflow_set_aside_events is:
-- members have no usage on schema private, so the invoker summary cannot call a private function by name.
create function public.hq_engine_problems() returns table (client_id bigint, workflow_id bigint, reason text, problems int)
language sql stable security definer set search_path = ''
as $$
  select x.client_id, x.workflow_id, x.reason, count(*)::int
  from (
    -- Test runs are written completed by workflow_test_log today, so none is active; the filter keeps it that way if that changes.
    select s.client_id, s.workflow_id, 'stalled' as reason
    from private.engine_stalled_runs s
    join public.enrollments e on e.id = s.enrollment_id
    join public.workflows w on w.client_id = s.client_id and w.id = s.workflow_id
    where not e.test and w.deleted_at is null
    union all
    select a.client_id, w.id, 'set_aside'
    from private.automation_events a
    join public.workflows w on w.client_id = a.client_id and a.kind = any (w.trigger_kinds)
    where a.error_code is not null and a.processed_at >= now() - interval '24 hours' and w.deleted_at is null
      and (a.kind <> 'manual' or a.payload -> 'match' ->> 'workflow_id' = w.id::text)
  ) x
  where x.client_id = any (array(select private.accessible_client_ids()))
  group by x.client_id, x.workflow_id, x.reason;
$$;
revoke execute on function public.hq_engine_problems() from public, anon, service_role;
grant execute on function public.hq_engine_problems() to authenticated; -- agency_hq_summary and workflow_problems run as the caller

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
  -- each source. Test runs never count, nor a run paused because its workflow is off (it goes on by itself when the workflow is on), nor
  -- anything of a workflow in the trash. public.workflow_problems(client) names the same reasons per workflow for the workflow list (EN61):
  -- change both together (agency_hq_summary.test.sql checks that the two agree for every client).
  problems as (
    select p.client_id, sum(p.n)::int as workflow_problems
    from (
      -- runs that failed, or that a loop guard paused (spec §4.6); read through enrollments_problem_idx
      select e.client_id, 1 as n
      from public.enrollments e
      join public.workflows w on w.client_id = e.client_id and w.id = e.workflow_id
      where (e.status = 'failed' or (e.status = 'paused' and e.error_code in ('SELF_TRIGGER', 'LOOP_NODE_VISITS'))) and not e.test
        and w.deleted_at is null
      union all
      -- starts the 10-runs-a-day guard refused in the last 24 hours (the matcher's lines, which belong to no run)
      select h.client_id, 1
      from public.enrollment_events h
      join public.workflows w on w.client_id = h.client_id and w.id = h.workflow_id
      where h.enrollment_id is null and h.kind = 'blocked' and h.reason_code = 'RUNS_PER_DAY' and not h.test
        and h.created_at >= now() - interval '24 hours' and w.deleted_at is null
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
      -- stalled runs and events set aside in the last 24 hours, per workflow: members cannot read them, so a definer counts them for the
      -- caller's clients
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

-- The reasons one client's workflows need a person, for the workflow list's banner (EN61): per workflow, the failed runs and the runs a
-- loop guard paused ('failed', 'paused'), the RUNS_PER_DAY refusals of the last 24 hours ('refused'), a schedule that stopped
-- ('schedule'), the stalled runs and set-aside events ('stalled', 'set_aside'); per provider, a connection that stopped working while a
-- workflow that is on needs it ('connection', workflow_id null). The same sources and counts as agency_hq_summary's problems CTE, so
-- sum(problems) is the client's workflow_problems there. Security invoker: RLS decides what the caller reads (nothing without access or MFA).
create function public.workflow_problems(p_client_id bigint)
returns table (workflow_id bigint, reason text, problems int, provider text)
language sql stable security invoker set search_path = ''
as $$
  select e.workflow_id, e.status, count(*)::int, null::text
  from public.enrollments e
  join public.workflows w on w.client_id = e.client_id and w.id = e.workflow_id
  where e.client_id = p_client_id
    and (e.status = 'failed' or (e.status = 'paused' and e.error_code in ('SELF_TRIGGER', 'LOOP_NODE_VISITS'))) and not e.test
    and w.deleted_at is null
  group by e.workflow_id, e.status
  union all
  select h.workflow_id, 'refused', count(*)::int, null
  from public.enrollment_events h
  join public.workflows w on w.client_id = h.client_id and w.id = h.workflow_id
  where h.client_id = p_client_id and h.enrollment_id is null and h.kind = 'blocked' and h.reason_code = 'RUNS_PER_DAY' and not h.test
    and h.created_at >= now() - interval '24 hours' and w.deleted_at is null
  group by h.workflow_id
  union all
  select null, 'connection', 1, k.provider
  from public.connections k
  where k.client_id = p_client_id and k.status = 'invalid'
    and exists (select from public.workflows w
                join public.workflow_versions v on v.client_id = w.client_id and v.id = w.current_version_id
                where w.client_id = k.client_id and w.enabled and w.deleted_at is null and k.provider = any (v.needs))
  union all
  select w.id, 'schedule', 1, null
  from public.workflows w
  where w.client_id = p_client_id and w.enabled and w.deleted_at is null and w.next_fire_at is null and w.trigger_kinds @> array['schedule']
  union all
  select x.workflow_id, x.reason, x.problems, null
  from public.hq_engine_problems() x
  where x.client_id = p_client_id;
$$;
revoke execute on function public.workflow_problems(bigint) from public, anon, service_role;
grant execute on function public.workflow_problems(bigint) to authenticated;
