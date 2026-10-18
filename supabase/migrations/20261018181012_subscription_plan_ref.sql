-- Task 101 item 10: "Plan change ends the old plan" ends only the plan it replaces: an older running plan of the same product.
--  * subscriptions.plan_ref: the product the plan is of at its provider (Stripe: the first item's price's product, prod_…); null when the
--    provider names none.
--  * subscription_from_provider (dropped and made again from its newest body, 20261015162211_subscriptions_fixes.sql, no overload):
--    p_plan_ref (default null, so a call without it still reads the same), kept as the provider gives it (a copy without one keeps the
--    one kept). Grants restated.
--  * "Cancel the subscription" (which = replaced) reads it: the contact's older running plans at the same provider of the same product;
--    exactly one is ended; more than one makes a task for a person instead (template research 4.16 [A]).

alter table public.subscriptions add column plan_ref text check (char_length(plan_ref) between 1 and 255);
comment on column public.subscriptions.plan_ref is 'The product the plan is of at its provider (Stripe prod_…), so a plan change ends only the plan it replaces (Task 101).';

drop function public.subscription_from_provider(bigint, text, text, text, text, text, text, bigint, text, int, timestamptz, timestamptz, boolean,
  timestamptz, timestamptz, timestamptz, boolean);

-- As in 20261015162211_subscriptions_fixes.sql, except p_plan_ref (Task 101).
create function public.subscription_from_provider(
  p_client_id bigint, p_provider text, p_subscription_id text, p_customer_id text, p_email text, p_status text, p_description text,
  p_amount_cents bigint, p_interval text, p_interval_count int, p_next_charge_at timestamptz, p_trial_ends_at timestamptz,
  p_cancel_at_period_end boolean, p_canceled_at timestamptz, p_started_at timestamptz, p_synced_at timestamptz, p_amount_varies boolean,
  p_plan_ref text default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.subscriptions;
  v_new public.subscriptions;
  v_contact bigint;
  v_zone text;
begin
  select c.timezone into v_zone from public.clients c where c.id = p_client_id;
  if v_zone is null or not private.provider_args_ok(p_provider, p_subscription_id) or p_synced_at is null then
    raise exception 'not a provider subscription' using errcode = '22023';
  end if;
  select * into v_old from public.subscriptions s
  where s.client_id = p_client_id and s.provider = p_provider and s.provider_subscription_id = p_subscription_id for update;
  -- M-1: a copy fetched before the one kept is older news
  if v_old.id is not null and v_old.synced_at is not null and p_synced_at < v_old.synced_at then
    return v_old.id;
  end if;
  v_contact := v_old.contact_id;
  if v_contact is null and nullif(btrim(p_email), '') is not null then
    select c.id into v_contact from public.contacts c
    where c.client_id = p_client_id and lower(c.email) = lower(btrim(p_email)) order by c.id limit 1;
  end if;
  insert into public.subscriptions as s (client_id, contact_id, provider, provider_subscription_id, provider_customer_id, status, description,
                                         amount_cents, interval, interval_count, next_charge_on, trial_ends_on, cancel_at_period_end, canceled_at,
                                         provider_started_at, synced_at, amount_varies, plan_ref)
  values (p_client_id, v_contact, p_provider, p_subscription_id, p_customer_id, p_status, nullif(btrim(p_description), ''), p_amount_cents,
          p_interval, coalesce(p_interval_count, 1), (p_next_charge_at at time zone v_zone)::date, (p_trial_ends_at at time zone v_zone)::date,
          coalesce(p_cancel_at_period_end, false), p_canceled_at, p_started_at, p_synced_at, coalesce(p_amount_varies, false),
          nullif(left(btrim(p_plan_ref), 255), ''))
  on conflict (client_id, provider, provider_subscription_id) do update
    set contact_id = excluded.contact_id, provider_customer_id = excluded.provider_customer_id,
        -- a canceled subscription never comes back (Stripe: "You can't reactivate a canceled subscription")
        status = case when s.status = 'canceled' then 'canceled' else excluded.status end,
        description = excluded.description, amount_cents = excluded.amount_cents, interval = excluded.interval,
        interval_count = excluded.interval_count, next_charge_on = excluded.next_charge_on, trial_ends_on = excluded.trial_ends_on,
        cancel_at_period_end = excluded.cancel_at_period_end, canceled_at = coalesce(excluded.canceled_at, s.canceled_at),
        provider_started_at = coalesce(excluded.provider_started_at, s.provider_started_at), synced_at = excluded.synced_at,
        amount_varies = excluded.amount_varies, plan_ref = coalesce(excluded.plan_ref, s.plan_ref)
  returning * into v_new;
  if v_new.started_at is null and v_new.status in ('trialing', 'active', 'past_due') then
    update public.subscriptions s set started_at = now() where s.id = v_new.id;
    -- I-2: only a plan that started at the provider just now is new; an older one is a backfill
    if v_new.contact_id is not null and v_new.provider_started_at is not null and v_new.provider_started_at >= now() - interval '2 days' then
      perform private.engine_emit(p_client_id, 'subscription.created', 'contact', v_new.contact_id, v_new.contact_id,
                                  jsonb_build_object('match', jsonb_build_object('provider', p_provider),
                                                     'vars', jsonb_build_object('subscription_id', v_new.id::text)));
    end if;
  end if;
  -- one seen running here, and cancelled now (a cancel made here emitted it already: the status was canceled)
  if v_new.status = 'canceled' and v_old.status is distinct from 'canceled' and v_new.contact_id is not null and v_old.started_at is not null then
    perform private.engine_emit(p_client_id, 'subscription.cancelled', 'contact', v_new.contact_id, v_new.contact_id,
                                jsonb_build_object('match', jsonb_build_object('provider', p_provider),
                                                   'vars', jsonb_build_object('subscription_id', v_new.id::text)));
  end if;
  return v_new.id;
end;
$$;
revoke execute on function public.subscription_from_provider(bigint, text, text, text, text, text, text, bigint, text, int, timestamptz, timestamptz, boolean,
  timestamptz, timestamptz, timestamptz, boolean, text) from public, anon, authenticated;
grant execute on function public.subscription_from_provider(bigint, text, text, text, text, text, text, bigint, text, int, timestamptz, timestamptz, boolean,
  timestamptz, timestamptz, timestamptz, boolean, text) to service_role;
