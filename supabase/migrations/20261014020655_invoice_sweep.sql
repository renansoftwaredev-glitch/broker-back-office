-- Engine Task 26: Stripe Connect for clients, the overdue sweep and the invoice chaser's events.
--  * PY001 on connections (EN3, A7): private.refuse_stripe_connection (definer, before insert or update) refuses a stripe row for a funding
--    or credit-repair client, so even an OAuth callback with a valid state cannot connect Stripe there. Same words as Task 24's PY001.
--  * One Stripe account belongs to one client (a partial unique index on account_ref): a Connect event names its account, and that must
--    find one client.
--  * invoices.provider_number (EN169): a provider's own invoice number lives in its own column; our per-client INV-0001 sequence is the
--    only `number`. private.invoice_number is re-created from its newest body (20261013233401_payments_fixes.sql) and now always numbers.
--  * private.invoice_overdue_sweep() at five past every hour (spec 4.1: a missed Stripe event cannot lose a chase): every open or partly
--    paid invoice (kind invoice) of a client not in Deleted whose due date is before the client's own local today emits invoice.overdue
--    once per invoice per local day (source sweep, external id overdue:<id>:<local date>). At most 1,000 [A] per run; the rest go on
--    the next run (those already emitted today are skipped before the limit).
--  * public.payment_disputed (service role): a provider's dispute on a payment it recorded emits payment.disputed for its invoice (the
--    chaser's goal) and a timeline line with no amount (EN10).
--  * public.invoice_closed_by_provider (service role): an invoice voided or marked uncollectible at the provider (in the client's own
--    Stripe dashboard) is closed here too and emits invoice.voided once, so the sweep and the chaser stop (EN168).
--  * private.client_billing_stripe_guard re-created from its newest body (20261014013557_stripe_customer_relink.sql): a member cannot
--    change the billing status of a client linked to a Stripe customer; Stripe's events write it (Task 25 re-review, EN174).

-- ---------------------------------------------------------------- PY001 on connections (EN3)

create function private.refuse_stripe_connection() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.provider = 'stripe' and exists (select 1 from public.clients c where c.id = new.client_id and c.pack_key in ('funding', 'credit-repair')) then
    raise exception 'Stripe cannot be used for funding or credit repair clients. Use Authorize.net or NMI.' using errcode = 'PY001';
  end if;
  return new;
end;
$$;
revoke execute on function private.refuse_stripe_connection() from public, anon, authenticated, service_role;
create trigger refuse_stripe_connection before insert or update on public.connections
  for each row execute function private.refuse_stripe_connection();

create unique index connections_stripe_account_key on public.connections (account_ref) where provider = 'stripe' and account_ref is not null;

-- ---------------------------------------------------------------- a provider's own number (EN169)

alter table public.invoices add column provider_number text check (char_length(provider_number) between 1 and 100);
comment on column public.invoices.provider_number is 'The provider''s own invoice number (Stripe''s), shown beside ours; never in number (EN169).';
comment on column public.invoices.number is 'INV-0001 up, counted per client (private.invoice_counters, EN158); the only number (EN169).';

-- As in 20261013233401_payments_fixes.sql, except that a number given on insert is replaced: ours is the only one.
create or replace function private.invoice_number() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_n bigint;
begin
  insert into private.invoice_counters as k (client_id, last_number) values (new.client_id, 1)
  on conflict (client_id) do update set last_number = k.last_number + 1
  returning k.last_number into v_n;
  new.number := 'INV-' || lpad(v_n::text, 4, '0');
  return new;
end;
$$;
revoke execute on function private.invoice_number() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the overdue sweep

create function private.invoice_overdue_sweep(p_limit int default 1000) returns int
language plpgsql set search_path = ''
as $$
declare
  v_n int;
begin
  with due as (
    select i.id, i.client_id, i.contact_id, (now() at time zone c.timezone)::date as today
    from public.invoices i
    join public.clients c on c.id = i.client_id
    where c.deleted_at is null and i.kind = 'invoice' and i.status in ('open', 'partially_paid') and i.due_on is not null
      and i.due_on < (now() at time zone c.timezone)::date
  ), todo as (
    select d.* from due d
    where not exists (select 1 from private.automation_events e
                      where e.client_id = d.client_id and e.source = 'sweep' and e.external_id = 'overdue:' || d.id || ':' || d.today)
    order by d.id
    limit greatest(coalesce(p_limit, 0), 0)
  ), added as (
    insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
    select t.client_id, 'invoice.overdue', 'sweep', 'overdue:' || t.id || ':' || t.today, 'invoice', t.id, t.contact_id, '{"match": {}}'
    from todo t
    on conflict (client_id, source, external_id) do nothing
    returning 1
  )
  select count(*) into v_n from added;
  return v_n;
end;
$$;
revoke execute on function private.invoice_overdue_sweep(int) from public, anon, authenticated, service_role;

select cron.schedule('invoice-overdue-sweep', '5 * * * *', 'select private.invoice_overdue_sweep()');

-- ---------------------------------------------------------------- what a provider's events change (service role)

create function public.payment_disputed(p_client_id bigint, p_provider text, p_provider_payment_id text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  p public.payments;
  v_kind text;
begin
  select * into p from public.payments x where x.client_id = p_client_id and x.provider = p_provider and x.provider_payment_id = p_provider_payment_id;
  if not found then
    return false;
  end if;
  select i.kind into v_kind from public.invoices i where i.id = p.invoice_id;
  if p.contact_id is not null or p.opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body)
    values (p.client_id, p.contact_id, p.opportunity_id, 'system',
            jsonb_build_object('text', format('Payment disputed (%s)', private.provider_words(p.provider)), 'payment_id', p.id));
  end if;
  if p.invoice_id is not null or p.contact_id is not null then
    perform private.engine_emit(p.client_id, 'payment.disputed', case when p.invoice_id is not null then 'invoice' else 'contact' end,
                                coalesce(p.invoice_id, p.contact_id), p.contact_id,
                                jsonb_build_object('match', jsonb_strip_nulls(jsonb_build_object('provider', p.provider, 'kind', v_kind))));
  end if;
  return true;
end;
$$;
revoke execute on function public.payment_disputed(bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.payment_disputed(bigint, text, text) to service_role;

create function public.invoice_closed_by_provider(p_client_id bigint, p_provider text, p_provider_invoice_id text, p_status text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_inv public.invoices;
begin
  if p_status is null or p_status not in ('void', 'uncollectible') then
    raise exception 'p_status must be void or uncollectible' using errcode = '22023';
  end if;
  update public.invoices i set status = p_status
  where i.client_id = p_client_id and i.provider = p_provider and i.provider_invoice_id = p_provider_invoice_id
    and i.status in ('draft', 'open', 'partially_paid')
  returning * into v_inv;
  if not found then
    return false;
  end if;
  perform private.engine_emit(v_inv.client_id, 'invoice.voided', 'invoice', v_inv.id, v_inv.contact_id,
                              jsonb_build_object('match', jsonb_build_object('provider', v_inv.provider, 'kind', v_inv.kind)));
  return true;
end;
$$;
revoke execute on function public.invoice_closed_by_provider(bigint, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.invoice_closed_by_provider(bigint, text, text, text) to service_role;

-- ---------------------------------------------------------------- billing status of a client linked to Stripe (EN174)

-- As in 20261014013557_stripe_customer_relink.sql, plus: a member's write that changes billing_status on a row already linked to a Stripe
-- customer is refused; Stripe's events write it (billing_from_stripe).
create or replace function private.client_billing_stripe_guard() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user = 'authenticated'
     and ((tg_op = 'INSERT' and (new.stripe_subscription_id is not null or new.ai_addon is not null))
          or (tg_op = 'UPDATE' and (new.stripe_subscription_id is distinct from old.stripe_subscription_id or new.ai_addon is distinct from old.ai_addon))) then
    raise exception 'The subscription and the AI add-on come from Stripe.' using errcode = '42501';
  end if;
  if current_user = 'authenticated' and tg_op = 'UPDATE' and old.stripe_customer_id is not null
     and new.billing_status is distinct from old.billing_status then
    raise exception 'The billing status of a client linked to Stripe comes from Stripe.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.stripe_customer_id is distinct from old.stripe_customer_id then
    new.stripe_subscription_id := null;
    new.ai_addon := null;
  end if;
  return new;
end;
$$;
revoke execute on function private.client_billing_stripe_guard() from public, anon, authenticated;
