-- Task 21 fix round 1 (review I1, I2, M7). Each function is re-created from its newest body (20261012201958_email_and_alerts.sql),
-- grants restated.

-- ---------------------------------------------------------------- I2: only alert clients that can send are due

-- The workflows with a problem, per workflow not in the trash, of agencies that chose an alert client (never a demo agency) whose
-- email sender is set, not yet alerted today in the client's own date. An alert client with no sender gives no rows, so its agency's
-- rows never fill the 100-row window ahead of other agencies (the HQ flag still shows). The sources of workflow_problems that name a
-- workflow: runs that failed or a loop guard paused, RUNS_PER_DAY refusals in the last 24 hours, schedules that stopped firing, and
-- private.engine_problems(). At most 100 a call.
create or replace function public.engine_due_alerts() returns table (client_id bigint, workflow_id bigint, workflow_name text, problems int, alert_client_id bigint)
language sql stable security definer set search_path = ''
as $$
  with targets as (
    select c.id, c.timezone, a.alert_client_id
    from public.clients c
    join public.agencies a on a.id = c.agency_id
    join public.messaging_settings s on s.client_id = a.alert_client_id and s.email_provider is not null
    where a.alert_client_id is not null and not a.is_demo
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

-- ---------------------------------------------------------------- I1: the mark is a claim

-- Claims today's alert for this workflow (the client's own date): true for the one caller that marked it, false when it was already
-- alerted today (another tick got there first) or the workflow is not this client's. Only the caller that got true sends.
drop function public.engine_alert_sent(bigint, bigint);
create function public.engine_alert_sent(p_client_id bigint, p_workflow_id bigint) returns boolean
language sql security definer set search_path = ''
as $$
  with claimed as (
    update public.workflows w
    set alerted_on = (now() at time zone c.timezone)::date
    from public.clients c
    where c.id = w.client_id and w.client_id = p_client_id and w.id = p_workflow_id
      and (w.alerted_on is null or w.alerted_on < (now() at time zone c.timezone)::date)
    returning 1
  )
  select exists (select 1 from claimed);
$$;
revoke execute on function public.engine_alert_sent(bigint, bigint) from public, anon, authenticated;
grant execute on function public.engine_alert_sent(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- M7: only the link records a link unsubscribe

-- A member (role authenticated) cannot record a consent with source 'unsubscribe_link' (that is the contact's own act, written by
-- /u/ through the service role: 42501), nor grant email marketing to a contact whose link unsubscribe no grant has followed since.
-- Only the contact undoes it: a sign-up of theirs arrives through the service role (a form's webhook), which members cannot write as.
-- Revokes and every other channel and purpose stay the member's to record. Security invoker, so current_user tells a member from the
-- engine; it reads consents through the member's own row-level security (they are inserting for that contact).
create or replace function private.consents_unsubscribe_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.source = 'unsubscribe_link' then
    raise exception 'Only the unsubscribe link in an email can record this.' using errcode = '42501';
  end if;
  if current_user = 'authenticated' and new.channel = 'email' and new.purpose = 'marketing' and new.status = 'granted'
     and exists (select 1 from public.consents u
                 where u.client_id = new.client_id and u.contact_id = new.contact_id and u.channel = 'email' and u.purpose = 'marketing'
                   and u.status = 'revoked' and u.source = 'unsubscribe_link'
                   and not exists (select 1 from public.consents g
                                   where g.client_id = u.client_id and g.contact_id = u.contact_id and g.channel = 'email'
                                     and g.purpose = 'marketing' and g.status = 'granted'
                                     and (g.captured_at, g.id) > (u.captured_at, u.id))) then
    raise exception 'This contact unsubscribed with the link in an email. Only they can sign up again, for example through a form.'
      using errcode = 'EN005';
  end if;
  return new;
end;
$$;
revoke execute on function private.consents_unsubscribe_guard() from public, anon, authenticated, service_role;
