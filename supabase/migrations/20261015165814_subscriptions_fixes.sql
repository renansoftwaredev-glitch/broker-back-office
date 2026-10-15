-- Engine Task 37 fix round 1 (task-37-review.md). 20261015152456_subscriptions.sql is committed and stays as it is; the functions changed here
-- are re-created from their only bodies there, grants restated, no overloads (the old subscription_from_provider is dropped first).
--  * I-2: subscriptions.provider_started_at, Stripe's own start. subscription.created is emitted only for a plan that started at the
--    provider within the last 2 days [A]; a plan from before go-live, first seen at its next renewal, is marked started silently (a
--    backfill), so "Plan change ends the old plan" never ends a long-time customer's other plan, and a welcome never greets them.
--    "Older" (the plan change's older_active) is read from this column by the app.
--  * M-1: subscriptions.synced_at, the time the provider's copy was fetched. A copy fetched earlier than the one kept is ignored, so a
--    handler that read the subscription before a cancel and wrote after it cannot undo the cancel. canceled stays sticky.
--  * M-4: subscriptions.amount_varies, true when a price has no unit amount (metered or tiered): the screen says "Varies", never $0.00.
--  * I-4: subscription_invoice_keep keeps nothing for a credit-repair client (PY002 refuses its invoices while credit repair is on hold, and
--    the Connect webhook would fail for that event for days); nothing kept means nothing to chase.

alter table public.subscriptions add column provider_started_at timestamptz;
alter table public.subscriptions add column synced_at timestamptz;
alter table public.subscriptions add column amount_varies boolean not null default false;

drop function public.subscription_from_provider(bigint, text, text, text, text, text, text, bigint, text, int, timestamptz, timestamptz, boolean, timestamptz);

-- As in 20261015152456_subscriptions.sql, except: p_started_at (the provider's start), p_synced_at (when the copy was fetched; an older copy
-- than the kept one changes nothing) and p_amount_varies; subscription.created only for a plan started within 2 days [A].
create function public.subscription_from_provider(
  p_client_id bigint, p_provider text, p_subscription_id text, p_customer_id text, p_email text, p_status text, p_description text,
  p_amount_cents bigint, p_interval text, p_interval_count int, p_next_charge_at timestamptz, p_trial_ends_at timestamptz,
  p_cancel_at_period_end boolean, p_canceled_at timestamptz, p_started_at timestamptz, p_synced_at timestamptz, p_amount_varies boolean) returns bigint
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
                                         provider_started_at, synced_at, amount_varies)
  values (p_client_id, v_contact, p_provider, p_subscription_id, p_customer_id, p_status, nullif(btrim(p_description), ''), p_amount_cents,
          p_interval, coalesce(p_interval_count, 1), (p_next_charge_at at time zone v_zone)::date, (p_trial_ends_at at time zone v_zone)::date,
          coalesce(p_cancel_at_period_end, false), p_canceled_at, p_started_at, p_synced_at, coalesce(p_amount_varies, false))
  on conflict (client_id, provider, provider_subscription_id) do update
    set contact_id = excluded.contact_id, provider_customer_id = excluded.provider_customer_id,
        -- a canceled subscription never comes back (Stripe: "You can't reactivate a canceled subscription")
        status = case when s.status = 'canceled' then 'canceled' else excluded.status end,
        description = excluded.description, amount_cents = excluded.amount_cents, interval = excluded.interval,
        interval_count = excluded.interval_count, next_charge_on = excluded.next_charge_on, trial_ends_on = excluded.trial_ends_on,
        cancel_at_period_end = excluded.cancel_at_period_end, canceled_at = coalesce(excluded.canceled_at, s.canceled_at),
        provider_started_at = coalesce(excluded.provider_started_at, s.provider_started_at), synced_at = excluded.synced_at,
        amount_varies = excluded.amount_varies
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
  timestamptz, timestamptz, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.subscription_from_provider(bigint, text, text, text, text, text, text, bigint, text, int, timestamptz, timestamptz, boolean,
  timestamptz, timestamptz, timestamptz, boolean) to service_role;

-- As in 20261015152456_subscriptions.sql, except: null for a credit-repair client (I-4).
create or replace function public.subscription_invoice_keep(p_client_id bigint, p_provider text, p_subscription_id text, p_invoice_id text, p_number text,
                                                            p_total_cents bigint, p_hosted_url text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_sub public.subscriptions;
  v_id bigint;
begin
  if p_client_id is null or not private.provider_args_ok(p_provider, p_subscription_id) or not private.provider_args_ok(p_provider, p_invoice_id)
     or p_total_cents is null or p_total_cents < 0 then
    raise exception 'not a provider invoice' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients c where c.id = p_client_id and c.pack_key = 'credit-repair') then
    return null;
  end if;
  select * into v_sub from public.subscriptions s
  where s.client_id = p_client_id and s.provider = p_provider and s.provider_subscription_id = p_subscription_id;
  if not found then
    return null;
  end if;
  insert into public.invoices (client_id, contact_id, provider, provider_invoice_id, provider_number, description, kind, status, total_cents,
                               hosted_url, subscription_id)
  values (p_client_id, v_sub.contact_id, p_provider, p_invoice_id, nullif(left(btrim(p_number), 100), ''),
          coalesce(v_sub.description, 'Subscription payment'), 'invoice', 'open', p_total_cents,
          case when p_hosted_url ~ '^https://' and char_length(p_hosted_url) <= 2048 then p_hosted_url end, v_sub.id)
  on conflict (client_id, provider, provider_invoice_id) do nothing
  returning id into v_id;
  if v_id is null then
    select i.id into v_id from public.invoices i where i.client_id = p_client_id and i.provider = p_provider and i.provider_invoice_id = p_invoice_id;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.subscription_invoice_keep(bigint, text, text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.subscription_invoice_keep(bigint, text, text, text, text, bigint, text) to service_role;
