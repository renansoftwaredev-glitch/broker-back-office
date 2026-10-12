-- Merge of main 4 (Delete client, EN100–EN102, into the engine, EN103): engine Task 21's alert functions skip a client in Deleted.
-- No function was re-created on both sides (Delete client's three migrations and Task 21's two re-create disjoint sets), so no body is
-- merged here; these are Task 21's new service-role paths, each re-created from its newest body with only the deleted_at condition added,
-- grants restated.
--  * engine_due_alerts (20261012214944_email_alerts_fixes.sql): no alert about a workflow of a client in Deleted, and none through an
--    alert client in Deleted (its agency's alerts wait; the choice stays, so a Restore brings them back).
--  * engine_alert_sent (20261012214944_email_alerts_fixes.sql): a workflow of a client in Deleted cannot be claimed (false), so a client
--    moved to Deleted between the read and the claim gets nothing sent.
--  * engine_owners_and_admins (20261012201958_email_and_alerts.sql): nobody for a client in Deleted, so neither a "Notify the team" email
--    nor an alert goes through it.
-- agency_set_alert_client needs no change: its require_client_access (client_ids_of) already refuses a client in Deleted with 42501.

create or replace function public.engine_due_alerts() returns table (client_id bigint, workflow_id bigint, workflow_name text, problems int, alert_client_id bigint)
language sql stable security definer set search_path = ''
as $$
  with targets as (
    select c.id, c.timezone, a.alert_client_id
    from public.clients c
    join public.agencies a on a.id = c.agency_id
    join public.messaging_settings s on s.client_id = a.alert_client_id and s.email_provider is not null
    join public.clients ac on ac.id = a.alert_client_id and ac.deleted_at is null
    where a.alert_client_id is not null and not a.is_demo and c.deleted_at is null
  ),
  problems as (
    select e.client_id, e.workflow_id, count(*)::int as n
    from public.enrollments e
    where e.client_id in (select t.id from targets t)
      and (e.status = 'failed' or (e.status = 'paused' and e.error_code in ('SELF_TRIGGER', 'LOOP_NODE_VISITS'))) and not e.test
    group by e.client_id, e.workflow_id
    union all
    select h.client_id, h.workflow_id, count(*)::int
    from public.enrollment_events h
    where h.client_id in (select t.id from targets t) and h.enrollment_id is null and h.kind = 'blocked' and h.reason_code = 'RUNS_PER_DAY'
      and not h.test and h.created_at >= now() - interval '24 hours'
    group by h.client_id, h.workflow_id
    union all
    select w.client_id, w.id, 1
    from public.workflows w
    where w.client_id in (select t.id from targets t) and w.enabled and w.next_fire_at is null and w.trigger_kinds @> array['schedule']
    union all
    select p.client_id, p.workflow_id, p.problems from private.engine_problems() p where p.client_id in (select t.id from targets t)
  )
  select w.client_id, w.id, w.name, sum(p.n)::int, t.alert_client_id
  from problems p
  join public.workflows w on w.client_id = p.client_id and w.id = p.workflow_id
  join targets t on t.id = w.client_id
  where w.deleted_at is null and (w.alerted_on is null or w.alerted_on < (now() at time zone t.timezone)::date)
  group by w.client_id, w.id, w.name, t.alert_client_id
  order by w.client_id, w.id
  limit 100;
$$;
revoke execute on function public.engine_due_alerts() from public, anon, authenticated;
grant execute on function public.engine_due_alerts() to service_role;

create or replace function public.engine_alert_sent(p_client_id bigint, p_workflow_id bigint) returns boolean
language sql security definer set search_path = ''
as $$
  with claimed as (
    update public.workflows w
    set alerted_on = (now() at time zone c.timezone)::date
    from public.clients c
    where c.id = w.client_id and w.client_id = p_client_id and w.id = p_workflow_id and c.deleted_at is null
      and (w.alerted_on is null or w.alerted_on < (now() at time zone c.timezone)::date)
    returning 1
  )
  select exists (select 1 from claimed);
$$;
revoke execute on function public.engine_alert_sent(bigint, bigint) from public, anon, authenticated;
grant execute on function public.engine_alert_sent(bigint, bigint) to service_role;

create or replace function public.engine_owners_and_admins(p_client_id bigint) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select m.user_id
  from public.agency_members m
  join public.clients c on c.agency_id = m.agency_id
  where c.id = p_client_id and c.deleted_at is null and m.role in ('owner', 'admin')
  order by m.user_id;
$$;
revoke execute on function public.engine_owners_and_admins(bigint) from public, anon, authenticated;
grant execute on function public.engine_owners_and_admins(bigint) to service_role;
