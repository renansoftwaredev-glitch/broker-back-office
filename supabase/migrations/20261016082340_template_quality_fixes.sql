-- Task 100 fix round 1 (review I4): a metered or tiered plan (subscriptions.amount_varies, ruling M-4) has no fixed amount, so its renewal
-- events never say "$0.00" or a stale unit amount: the amount reads "varies with your use", as the screen says "Varies". Everything else is
-- as in the newest body (20261016055309_template_quality.sql): no amount for a status-only client (EN10).
create or replace function private.subscription_vars(p_sub public.subscriptions) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'subscription_id', p_sub.id::text,
    'renews_on', to_char(p_sub.next_charge_on, 'FMDay, FMMonth FMDD'),
    'frequency', case when p_sub.interval_count = 1 then 'every ' || p_sub.interval
                      else format('every %s %ss', p_sub.interval_count, p_sub.interval) end,
    'amount', case when private.status_only_sms(p_sub.client_id) then null
                   when p_sub.amount_varies then 'varies with your use'
                   else '$' || to_char(p_sub.amount_cents / 100.0, 'FM999,999,999,990.00') end));
$$;
revoke execute on function private.subscription_vars(public.subscriptions) from public, anon, authenticated, service_role;
