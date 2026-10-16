-- Task 100 fix round 2 (re-review 1: R1-m2): a metered or tiered plan's amount reads in the sentence it fills: "your plan renews Friday,
-- November 14 for an amount that varies with your use (every month)", and after "Amount:" in the emails. Everything else is as in the
-- newest body (20261016082340_template_quality_fixes.sql): no amount for a status-only client (EN10), a fixed amount in dollars.
create or replace function private.subscription_vars(p_sub public.subscriptions) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'subscription_id', p_sub.id::text,
    'renews_on', to_char(p_sub.next_charge_on, 'FMDay, FMMonth FMDD'),
    'frequency', case when p_sub.interval_count = 1 then 'every ' || p_sub.interval
                      else format('every %s %ss', p_sub.interval_count, p_sub.interval) end,
    'amount', case when private.status_only_sms(p_sub.client_id) then null
                   when p_sub.amount_varies then 'an amount that varies with your use'
                   else '$' || to_char(p_sub.amount_cents / 100.0, 'FM999,999,999,990.00') end));
$$;
revoke execute on function private.subscription_vars(public.subscriptions) from public, anon, authenticated, service_role;
