-- Task 100b (template quality): the two engine changes the upgraded templates need.
--  * payment_settings.deposit_percent_bp and deposit_state: the deposit a "Create a payment link" step with the amount "deposit" asks for, a
--    percent of the deal's value that the state's cap limits (src/lib/payments/deposit-caps.ts, with sources: California the lesser of
--    $1,000 or 10%, Maryland and Pennsylvania one third). With no state the strictest cap (California's) applies. 10% by default [A].
--  * private.subscription_sweep re-created from its newest body (20261015162210_subscriptions.sql) with two changes:
--    - subscription.charge_upcoming also carries the plan's amount ({{event.amount}}, never for a status-only client: EN10) and how often it
--      renews ({{event.frequency}}), which California's renewal reminder must state (AB 2863);
--    - subscription.renewal_notice: for each distinct days_before (7 to 60) among the subscription.renewal_notice triggers of the current
--      versions of enabled, not deleted workflows, each running subscription of that client whose next charge is that many days ahead (or up to
--      2 days fewer, so an hour or a day the sweep misses loses nothing) gets one event, the external id
--      renewal_notice:<subscription>:<next charge>:<days> keeping it once per renewal and lead time. match carries the provider, the plan's
--      interval and days_before, so a trigger's params (days_before, an interval) pick their own. Same vars as the 3-day reminder.

alter table public.payment_settings
  add column deposit_percent_bp int not null default 1000 check (deposit_percent_bp between 100 and 10000),
  add column deposit_state char(2) check (deposit_state ~ '^[A-Z]{2}$');
grant insert (deposit_percent_bp, deposit_state), update (deposit_percent_bp, deposit_state) on public.payment_settings to authenticated;

-- The event's vars: the subscription, the renewal day in words, how often it renews, and its amount (left out for a status-only client).
create function private.subscription_vars(p_sub public.subscriptions) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'subscription_id', p_sub.id::text,
    'renews_on', to_char(p_sub.next_charge_on, 'FMDay, FMMonth FMDD'),
    'frequency', case when p_sub.interval_count = 1 then 'every ' || p_sub.interval
                      else format('every %s %ss', p_sub.interval_count, p_sub.interval) end,
    'amount', case when not private.status_only_sms(p_sub.client_id)
                   then '$' || to_char(p_sub.amount_cents / 100.0, 'FM999,999,999,990.00') end));
$$;
revoke execute on function private.subscription_vars(public.subscriptions) from public, anon, authenticated, service_role;

create or replace function private.subscription_sweep(p_limit int default 200) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r public.subscriptions;
  v_n int := 0;
  v_added int;
begin
  for r in
    with due as materialized (
      select s.id
      from public.subscriptions s
      join public.clients c on c.id = s.client_id
      where c.deleted_at is null and s.status in ('trialing', 'active') and not s.cancel_at_period_end and s.contact_id is not null
        and s.next_charge_on is not null and s.reminded_for is distinct from s.next_charge_on
        and s.next_charge_on between (now() at time zone c.timezone)::date and (now() at time zone c.timezone)::date + 3
      order by s.next_charge_on, s.id
      limit greatest(coalesce(p_limit, 0), 0)
      for update of s skip locked)
    update public.subscriptions s set reminded_for = s.next_charge_on from due where s.id = due.id
    returning s.*
  loop
    perform private.engine_emit(r.client_id, 'subscription.charge_upcoming', 'contact', r.contact_id, r.contact_id,
                                jsonb_build_object('match', jsonb_build_object('provider', r.provider),
                                                   'vars', private.subscription_vars(r)));
    v_n := v_n + 1;
  end loop;

  -- ponytail: one statement for all clients, like the stale-deal sweep; split it by client if one run gets slow
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  select s.client_id, 'subscription.renewal_notice', 'db', format('renewal_notice:%s:%s:%s', s.id, s.next_charge_on, t.days),
         'contact', s.contact_id, s.contact_id,
         jsonb_build_object('match', jsonb_build_object('provider', s.provider, 'interval', s.interval, 'days_before', t.days),
                            'vars', private.subscription_vars(s))
  from (
    select distinct wf.client_id,
           -- a version holds days_before as published (a whole number from 7 to 60); anything else is skipped, never cast into an error
           case when tr.value #>> '{params,days_before}' ~ '^[0-9]{1,2}$' then (tr.value #>> '{params,days_before}')::int end as days
    from public.workflows wf
    join public.workflow_versions v on v.id = wf.current_version_id
    cross join lateral jsonb_array_elements(v.definition -> 'triggers') tr (value)
    where wf.enabled and wf.deleted_at is null and wf.trigger_kinds @> array['subscription.renewal_notice']
      and tr.value ->> 'kind' = 'subscription.renewal_notice'
  ) t
  join public.clients c on c.id = t.client_id and c.deleted_at is null
  join public.subscriptions s on s.client_id = t.client_id
  where t.days between 7 and 60
    and s.status in ('trialing', 'active') and not s.cancel_at_period_end and s.contact_id is not null and s.next_charge_on is not null
    and s.next_charge_on between (now() at time zone c.timezone)::date + t.days - 2 and (now() at time zone c.timezone)::date + t.days
  on conflict (client_id, source, external_id) do nothing;
  get diagnostics v_added = row_count;
  return v_n + v_added;
end;
$$;
revoke execute on function private.subscription_sweep(int) from public, anon, authenticated, service_role;
