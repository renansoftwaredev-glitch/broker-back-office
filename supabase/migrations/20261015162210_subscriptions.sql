-- Subscriptions at the payment provider, mirrored here (engine Task 37). Distinct from repeating invoices (Task 35), which are Trifecta's own
-- scheduler: a subscription lives at the provider (Stripe today), which charges the saved card itself; Trifecta keeps a copy of what the
-- provider says, reminds before each renewal, retries a failed payment and cancels when a workflow or a person says so.
--  * public.subscriptions: one row per provider subscription, written only by the functions below (service role) from re-fetched provider
--    objects. Money data (EN10): members read it through private.payment_reader_ids(); members write nothing.
--  * public.subscription_from_provider (service role): the mirror upserted; the contact found by the customer's email (kept once found);
--    subscription.created the first time it is running (trialing, active or past due: an incomplete one that never starts emits nothing,
--    so a plan change never ends the old plan for a payment that failed); subscription.cancelled the first time it is canceled.
--  * public.subscription_invoice_keep (service role): a failed payment of a mirrored subscription's invoice keeps that invoice here (kind
--    invoice, open, our number with the provider's beside it (EN169), its hosted page), so payment_record records the failure
--    (payment.failed) and later the recovery (payment.received) on it. A renewal paid at once is not copied (the provider's own record).
--  * public.subscription_cancel_begin (a member, owners and admins only, money rule: 42501 "client not found") checks and audits a person's
--    cancel before the provider is called; public.subscription_cancelled_here (service role) records the cancel the provider accepted and
--    audits it with the actor (null for an engine step: "System").
--  * private.subscription_sweep: hourly, on each client's local date, emits subscription.charge_upcoming 3 days [A] before the next charge,
--    once per subscription per renewal (reminded_for), a batch at a time (the CTE claim with a cap, EN190).
--  * invoices.subscription_id: the subscription an invoice was kept for.

-- ---------------------------------------------------------------- the mirror

create table public.subscriptions (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint,
  provider text not null check (provider in ('stripe', 'square', 'paypal', 'authorize_net', 'nmi', 'quickbooks', 'lawpay')),
  provider_subscription_id text not null check (char_length(provider_subscription_id) between 1 and 255),
  provider_customer_id text check (char_length(provider_customer_id) between 1 and 255),
  -- the provider's own status (Stripe's words; incomplete_expired is canceled)
  status text not null check (status in ('incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused', 'canceled')),
  description text check (char_length(description) between 1 and 200),
  amount_cents bigint not null check (amount_cents >= 0 and amount_cents <= 100000000000),
  interval text not null check (interval in ('day', 'week', 'month', 'year')),
  interval_count int not null default 1 check (interval_count between 1 and 365),
  next_charge_on date, -- the end of the current period, on the client's local date (a trial's end while trialing)
  trial_ends_on date,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  started_at timestamptz, -- first seen running: subscription.created was emitted
  reminded_for date, -- the renewal subscription.charge_upcoming was emitted for
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, provider, provider_subscription_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id)
);
create index subscriptions_contact_idx on public.subscriptions (client_id, contact_id);
create index subscriptions_due_idx on public.subscriptions (next_charge_on) where status in ('trialing', 'active') and not cancel_at_period_end;

create trigger set_updated_at before update on public.subscriptions for each row execute function private.set_updated_at();

alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from anon, authenticated, service_role;
grant select on public.subscriptions to authenticated;
grant select, insert, update, delete on public.subscriptions to service_role;
create policy subscriptions_select on public.subscriptions for select to authenticated
  using (client_id = any (array(select private.payment_reader_ids())));

alter table public.invoices add column subscription_id bigint;
alter table public.invoices add constraint invoices_subscription_fkey foreign key (client_id, subscription_id)
  references public.subscriptions (client_id, id) on delete set null (subscription_id);
create index invoices_subscription_idx on public.invoices (client_id, subscription_id);

-- ---------------------------------------------------------------- from the provider

-- Service role, from the provider's re-fetched subscription (its period's end and trial's end as times, kept as the client's local dates).
-- Returns the row's id. The contact is the client's contact with the customer's
-- email (case-insensitive, the oldest when several), looked up until one is found. Events carry vars.subscription_id (the row's id).
create function public.subscription_from_provider(
  p_client_id bigint, p_provider text, p_subscription_id text, p_customer_id text, p_email text, p_status text, p_description text,
  p_amount_cents bigint, p_interval text, p_interval_count int, p_next_charge_at timestamptz, p_trial_ends_at timestamptz,
  p_cancel_at_period_end boolean, p_canceled_at timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.subscriptions;
  v_new public.subscriptions;
  v_contact bigint;
  v_zone text;
begin
  select c.timezone into v_zone from public.clients c where c.id = p_client_id;
  if v_zone is null or not private.provider_args_ok(p_provider, p_subscription_id) then
    raise exception 'not a provider subscription' using errcode = '22023';
  end if;
  select * into v_old from public.subscriptions s
  where s.client_id = p_client_id and s.provider = p_provider and s.provider_subscription_id = p_subscription_id for update;
  v_contact := v_old.contact_id;
  if v_contact is null and nullif(btrim(p_email), '') is not null then
    select c.id into v_contact from public.contacts c
    where c.client_id = p_client_id and lower(c.email) = lower(btrim(p_email)) order by c.id limit 1;
  end if;
  insert into public.subscriptions as s (client_id, contact_id, provider, provider_subscription_id, provider_customer_id, status, description,
                                         amount_cents, interval, interval_count, next_charge_on, trial_ends_on, cancel_at_period_end, canceled_at)
  values (p_client_id, v_contact, p_provider, p_subscription_id, p_customer_id, p_status, nullif(btrim(p_description), ''), p_amount_cents,
          p_interval, coalesce(p_interval_count, 1), (p_next_charge_at at time zone v_zone)::date, (p_trial_ends_at at time zone v_zone)::date, coalesce(p_cancel_at_period_end, false), p_canceled_at)
  on conflict (client_id, provider, provider_subscription_id) do update
    set contact_id = excluded.contact_id, provider_customer_id = excluded.provider_customer_id,
        -- a canceled subscription never comes back (Stripe: "You can't reactivate a canceled subscription")
        status = case when s.status = 'canceled' then 'canceled' else excluded.status end,
        description = excluded.description, amount_cents = excluded.amount_cents, interval = excluded.interval,
        interval_count = excluded.interval_count, next_charge_on = excluded.next_charge_on, trial_ends_on = excluded.trial_ends_on,
        cancel_at_period_end = excluded.cancel_at_period_end, canceled_at = coalesce(excluded.canceled_at, s.canceled_at)
  returning * into v_new;
  if v_new.started_at is null and v_new.status in ('trialing', 'active', 'past_due') then
    update public.subscriptions s set started_at = now() where s.id = v_new.id;
    if v_new.contact_id is not null then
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
revoke execute on function public.subscription_from_provider(bigint, text, text, text, text, text, text, bigint, text, int, timestamptz, timestamptz, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.subscription_from_provider(bigint, text, text, text, text, text, text, bigint, text, int, timestamptz, timestamptz, boolean, timestamptz)
  to service_role;

-- Service role: a failed payment of a mirrored subscription's invoice keeps that invoice (once; the provider's id is unique per client).
-- Returns the invoice's id, or null when the subscription is not mirrored here (not ours to chase).
create function public.subscription_invoice_keep(p_client_id bigint, p_provider text, p_subscription_id text, p_invoice_id text, p_number text,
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

-- ---------------------------------------------------------------- cancelling

-- A person's cancel (the app calls it in the member's own session, then the provider, then subscription_cancelled_here). Owners and admins
-- of the client (CR007 for staff), who reach its money (EN10), else 42501 "client not found". Refused for one already canceled, or already
-- set to end when the cancel is at the period's end. Audited (subscription.cancel_requested) with the member; answers the provider's ids.
create function public.subscription_cancel_begin(p_subscription_id bigint, p_at_period_end boolean)
returns table (client_id bigint, provider text, provider_subscription_id text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_sub public.subscriptions;
begin
  select * into v_sub from public.subscriptions s where s.id = p_subscription_id;
  if not found or not private.has_client_access(v_sub.client_id) or not v_sub.client_id = any (array(select private.payment_reader_ids())) then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_client_admin(v_sub.client_id);
  if p_at_period_end is null then
    raise exception 'Choose when it ends.' using errcode = '22023';
  end if;
  if v_sub.status = 'canceled' then
    raise exception 'This subscription is already cancelled.' using errcode = '22023';
  end if;
  if p_at_period_end and v_sub.cancel_at_period_end then
    raise exception 'This subscription already ends at the end of its period.' using errcode = '22023';
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = v_sub.client_id), v_sub.client_id, 'subscription.cancel_requested',
                        'subscription', v_sub.id::text, null, jsonb_build_object('at_period_end', p_at_period_end), auth.uid());
  return query select v_sub.client_id, v_sub.provider, v_sub.provider_subscription_id;
end;
$$;
revoke execute on function public.subscription_cancel_begin(bigint, boolean) from public, anon, service_role;
grant execute on function public.subscription_cancel_begin(bigint, boolean) to authenticated;

-- Service role: what the provider answered to a cancel (Trifecta's own, by a person or an engine step), written at once rather than waiting
-- for the provider's event (which then agrees). Audited as subscription.cancel with the actor (null: an engine step, "System").
-- subscription.cancelled is emitted here for an immediate cancel. Returns false when nothing changed (already so).
create function public.subscription_cancelled_here(p_client_id bigint, p_subscription_id bigint, p_at_period_end boolean, p_actor uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_sub public.subscriptions;
begin
  if p_client_id is null or p_subscription_id is null or p_at_period_end is null then
    raise exception 'not a subscription' using errcode = '22023';
  end if;
  update public.subscriptions s
  set cancel_at_period_end = p_at_period_end or s.cancel_at_period_end,
      status = case when p_at_period_end then s.status else 'canceled' end,
      canceled_at = coalesce(s.canceled_at, now())
  where s.client_id = p_client_id and s.id = p_subscription_id and s.status <> 'canceled' and (not p_at_period_end or not s.cancel_at_period_end)
  returning * into v_sub;
  if not found then
    return false;
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = p_client_id), p_client_id, 'subscription.cancel', 'subscription',
                        v_sub.id::text, null, jsonb_build_object('at_period_end', p_at_period_end), p_actor);
  if v_sub.status = 'canceled' and v_sub.contact_id is not null and v_sub.started_at is not null then
    perform private.engine_emit(p_client_id, 'subscription.cancelled', 'contact', v_sub.contact_id, v_sub.contact_id,
                                jsonb_build_object('match', jsonb_build_object('provider', v_sub.provider),
                                                   'vars', jsonb_build_object('subscription_id', v_sub.id::text)));
  end if;
  return true;
end;
$$;
revoke execute on function public.subscription_cancelled_here(bigint, bigint, boolean, uuid) from public, anon, authenticated;
grant execute on function public.subscription_cancelled_here(bigint, bigint, boolean, uuid) to service_role;

-- ---------------------------------------------------------------- renewal reminders

-- Hourly: a running subscription (trialing or active, not ending at its period's end) of a client not in Deleted, with a contact, whose next
-- charge is from today to 3 days [A] ahead on the client's local date and not yet reminded for that charge, emits
-- subscription.charge_upcoming once (vars: the subscription and the day in words). The rows are claimed first (EN190: a materialized CTE that
-- picks and locks at most p_limit, skip locked, so an overlapping run takes others), then marked.
create function private.subscription_sweep(p_limit int default 200) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_n int := 0;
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
    returning s.id, s.client_id, s.contact_id, s.provider, s.next_charge_on
  loop
    perform private.engine_emit(r.client_id, 'subscription.charge_upcoming', 'contact', r.contact_id, r.contact_id,
                                jsonb_build_object('match', jsonb_build_object('provider', r.provider),
                                                   'vars', jsonb_build_object('subscription_id', r.id::text,
                                                                              'renews_on', to_char(r.next_charge_on, 'FMDay, FMMonth FMDD'))));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.subscription_sweep(int) from public, anon, authenticated, service_role;
select cron.schedule('subscription-reminders', '17 * * * *', 'select private.subscription_sweep()');
