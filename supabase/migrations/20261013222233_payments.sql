-- The payment seam (engine Task 24): invoices, payments, each client's default provider, manual payments, their effects and the numbers.
--  * public.payment_settings: one row per client, the default provider (manual until an owner or admin picks another, one default per
--    client). Members read it; owners and admins insert and update default_provider (column grants, admin_client_ids policies); the settings
--    audit trigger. PY001 (private.refuse_stripe_for_status_only, EF4/EN3): Stripe is never the default of a funding or credit-repair client
--    (Stripe prohibits credit repair, F spec section 10; its stance on loan brokers is not researched).
--  * public.invoices and public.payments: client conventions, money data (EN10): members read them through private.payment_reader_ids()
--    (accessible clients minus the funding and credit-repair clients outside private.money_client_ids()); members write none of them.
--    Invoices are written by server code after an access check (the service role, through scopedDb); payments only by the functions below.
--    Credit repair is on hold (EN7): there is no charge link, and PY002 refuses every invoice of a credit-repair client (fail closed; the
--    resume task replaces the trigger with the payable-charge check).
--  * public.payment_record(client, event) (service role): one payment per provider payment id; a repeated event changes nothing, and a
--    payment's status only moves forward. public.payment_record_manual (any member who reaches the invoice's money, cash, check or other)
--    and public.payment_void_manual (owners and admins: a manual payment recorded by mistake). All three go through
--    private.payment_effects: the invoice's amount paid and status; a succeeded payment that fully pays an invoice of an open deal moves the
--    deal to its pipeline's won stage with its value = the net paid on its paid invoices (never a deal of a business_funding or
--    personal_funding pipeline: Mark funded closes those, CR024, EF5; and a refusal there never rolls the payment back); the timeline line;
--    payment.received / payment.failed / payment.refunded / invoice.paid (match {provider, kind}); recovered_by_enrollment_id (a run of
--    the invoice exists: the chaser). invoice.sent when an invoice's sent_at is first set.
--  * public.payment_summary(client, from, to) (security invoker): collected (net of refunds), recovered, refunded, payments, on the
--    client's local days.
--  * public.agency_hq_summary gains collected_month_cents (the client's local month; null where the caller may not read the client's
--    payments, EN10). Dropped and re-created from its newest body (20261011080303_hq_problems_fixes.sql); grants restated.

-- ---------------------------------------------------------------- who reads payments (EN10)

-- The clients whose invoices and payments the caller reads: every client they reach (accessible_client_ids: aal2, none in Deleted),
-- except a funding or credit-repair client outside money_client_ids (staff without the money grant).
create function private.payment_reader_ids() returns setof bigint
language sql stable security definer set search_path = ''
as $$
  select c.id
  from public.clients c
  where c.id = any (array(select private.accessible_client_ids()))
    and (coalesce(c.pack_key, '') not in ('funding', 'credit-repair') or c.id = any (array(select private.money_client_ids())));
$$;
revoke execute on function private.payment_reader_ids() from public, anon, authenticated, service_role;
grant execute on function private.payment_reader_ids() to authenticated; -- policies run as the caller

-- ---------------------------------------------------------------- payment_settings

create table public.payment_settings (
  client_id bigint primary key references public.clients (id) on delete cascade,
  default_provider text not null default 'manual'
    check (default_provider in ('manual', 'stripe', 'square', 'paypal', 'authorize_net', 'nmi', 'quickbooks', 'lawpay')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_updated_at before update on public.payment_settings for each row execute function private.set_updated_at();
create trigger audit_settings after insert or update or delete on public.payment_settings
  for each row execute function private.audit_settings();

-- PY001 (EF4): the pack list is STATUS_ONLY_PACKS (NO_STRIPE_PACKS in src/lib/payments/provider.ts). Security definer: it reads the client.
create function private.refuse_stripe_for_status_only() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.default_provider = 'stripe' and exists (select 1 from public.clients c where c.id = new.client_id and c.pack_key in ('funding', 'credit-repair')) then
    raise exception 'Stripe cannot be used for funding or credit repair clients. Use Authorize.net or NMI.' using errcode = 'PY001';
  end if;
  return new;
end;
$$;
revoke execute on function private.refuse_stripe_for_status_only() from public, anon, authenticated, service_role;
create trigger refuse_stripe_for_status_only before insert or update on public.payment_settings
  for each row execute function private.refuse_stripe_for_status_only();

alter table public.payment_settings enable row level security;
revoke all on public.payment_settings from anon, authenticated, service_role;
grant select on public.payment_settings to authenticated;
grant insert (client_id, default_provider), update (default_provider) on public.payment_settings to authenticated;
grant select, insert, update, delete on public.payment_settings to service_role;
create policy payment_settings_select on public.payment_settings for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy payment_settings_insert on public.payment_settings for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy payment_settings_update on public.payment_settings for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));

-- ---------------------------------------------------------------- invoices

-- provider + provider_invoice_id (spec section 10's stripe_invoice_id, with the provider seam). A manual invoice has no provider id and
-- no link. number: the provider's, else INV-<id>.
create table public.invoices (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint,
  opportunity_id bigint,
  provider text not null check (provider in ('manual', 'stripe', 'square', 'paypal', 'authorize_net', 'nmi', 'quickbooks', 'lawpay')),
  provider_invoice_id text check (char_length(provider_invoice_id) between 1 and 255),
  number text check (char_length(number) between 1 and 64),
  description text check (char_length(description) between 1 and 200),
  kind text not null default 'invoice' check (kind in ('invoice', 'payment_link', 'estimate')),
  status text not null check (status in ('draft', 'open', 'paid', 'partially_paid', 'void', 'uncollectible', 'accepted', 'declined', 'expired')),
  currency text not null default 'usd' check (currency = 'usd'),
  total_cents bigint not null check (total_cents >= 0 and total_cents <= 100000000000),
  amount_paid_cents bigint not null default 0 check (amount_paid_cents >= 0),
  due_on date,
  hosted_url text check (hosted_url is null or (hosted_url ~ '^https://' and char_length(hosted_url) <= 2048)),
  sent_at timestamptz,
  paid_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, provider, provider_invoice_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
create index invoices_contact_idx on public.invoices (client_id, contact_id);
create index invoices_opportunity_idx on public.invoices (client_id, opportunity_id);

create trigger set_updated_at before update on public.invoices for each row execute function private.set_updated_at();
create trigger reject_sensitive before insert or update of description on public.invoices
  for each row execute function private.reject_sensitive('description');

-- INV-<id> when the provider gave no number.
create function private.invoice_number() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.number := coalesce(new.number, 'INV-' || new.id);
  return new;
end;
$$;
revoke execute on function private.invoice_number() from public, anon, authenticated, service_role;
create trigger invoice_number before insert on public.invoices for each row execute function private.invoice_number();

-- PY002 (EN7, credit repair on hold): no charge can be payable yet, so no credit-repair client gets an invoice, from any path (F rule 2).
create function private.refuse_credit_repair_invoice() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.clients c where c.id = new.client_id and c.pack_key = 'credit-repair') then
    raise exception 'Credit repair is billed only from a charge that is payable.' using errcode = 'PY002';
  end if;
  return new;
end;
$$;
revoke execute on function private.refuse_credit_repair_invoice() from public, anon, authenticated, service_role;
create trigger refuse_credit_repair_invoice before insert on public.invoices for each row execute function private.refuse_credit_repair_invoice();

-- invoice.sent, once, when sent_at is first set. Security definer: private.engine_emit.
create function private.engine_invoice_sent() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.engine_emit(new.client_id, 'invoice.sent', 'invoice', new.id, new.contact_id,
                              jsonb_build_object('match', jsonb_build_object('provider', new.provider, 'kind', new.kind)));
  return null;
end;
$$;
revoke execute on function private.engine_invoice_sent() from public, anon, authenticated, service_role;
create trigger engine_invoice_sent_insert after insert on public.invoices
  for each row when (new.sent_at is not null) execute function private.engine_invoice_sent();
create trigger engine_invoice_sent_update after update of sent_at on public.invoices
  for each row when (old.sent_at is null and new.sent_at is not null) execute function private.engine_invoice_sent();

alter table public.invoices enable row level security;
revoke all on public.invoices from anon, authenticated, service_role;
grant select on public.invoices to authenticated;
grant select, insert, update, delete on public.invoices to service_role;
create policy invoices_select on public.invoices for select to authenticated
  using (client_id = any (array(select private.payment_reader_ids())));

-- ---------------------------------------------------------------- payments

create table public.payments (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  invoice_id bigint,
  contact_id bigint,
  opportunity_id bigint,
  provider text not null check (provider in ('manual', 'stripe', 'square', 'paypal', 'authorize_net', 'nmi', 'quickbooks', 'lawpay')),
  provider_payment_id text not null check (char_length(provider_payment_id) between 1 and 255),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 100000000000),
  refunded_cents bigint not null default 0 check (refunded_cents >= 0 and refunded_cents <= amount_cents),
  method text check (method in ('card', 'ach', 'wallet', 'cash', 'check', 'financing', 'other')),
  status text not null check (status in ('pending', 'succeeded', 'failed', 'refunded', 'partially_refunded')),
  failure_code text check (char_length(failure_code) between 1 and 100),
  note text check (char_length(note) between 1 and 500),
  paid_at timestamptz,
  recorded_by uuid,
  recovered_by_enrollment_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, provider, provider_payment_id),
  foreign key (client_id, invoice_id) references public.invoices (client_id, id) on delete set null (invoice_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, opportunity_id) references public.opportunities (client_id, id) on delete set null (opportunity_id)
);
create index payments_invoice_idx on public.payments (client_id, invoice_id);
create index payments_contact_idx on public.payments (client_id, contact_id);
create index payments_opportunity_idx on public.payments (client_id, opportunity_id);
create index payments_paid_idx on public.payments (client_id, paid_at); -- payment_summary, the dashboard and HQ

create trigger set_updated_at before update on public.payments for each row execute function private.set_updated_at();
create trigger reject_sensitive before insert or update of note on public.payments
  for each row execute function private.reject_sensitive('note');

alter table public.payments enable row level security;
revoke all on public.payments from anon, authenticated, service_role;
grant select on public.payments to authenticated;
grant select, insert, update, delete on public.payments to service_role;
create policy payments_select on public.payments for select to authenticated
  using (client_id = any (array(select private.payment_reader_ids())));

-- ---------------------------------------------------------------- effects

-- "$1,234.50"
create function private.money_words(p_cents bigint) returns text
language sql immutable set search_path = ''
as $$
  select '$' || to_char(p_cents / 100.0, 'FM999,999,999,990.00');
$$;
revoke execute on function private.money_words(bigint) from public, anon, authenticated, service_role;

create function private.provider_words(p_provider text) returns text
language sql immutable set search_path = ''
as $$
  select case p_provider when 'manual' then 'Manual' when 'stripe' then 'Stripe' when 'square' then 'Square' when 'paypal' then 'PayPal'
                         when 'authorize_net' then 'Authorize.net' when 'nmi' then 'NMI' when 'quickbooks' then 'QuickBooks' when 'lawpay' then 'LawPay'
                         else p_provider end;
$$;
revoke execute on function private.provider_words(text) from public, anon, authenticated, service_role;

-- What a payment's change does, after the row is written: p_old_status / p_old_refunded are the row before (null / 0 for a new one).
--  1. Its invoice (draft, open, partially paid or paid): amount_paid_cents = the net of its counted payments, and the status from it.
--  2. The invoice just became paid by a counted payment, on an open deal outside a funding pipeline: the deal moves to its pipeline's first
--     won stage (as move_opportunity: status, closed_at, a stage_change line) with value_cents = the net paid on the deal's paid invoices.
--     In a subtransaction: a guard that refuses the move leaves the deal as it was and never rolls the payment back.
--  3. A newly counted payment: the timeline line "Payment received: $X (Provider)" on its contact and deal, and its chaser
--     (recovered_by_enrollment_id: the newest run whose subject is the invoice).
--  4. The events, subject the invoice (else the contact): payment.received, payment.failed (not a voided manual payment),
--     payment.refunded (the refunded amount grew), invoice.paid.
-- Owned by postgres, no API role: called by the three functions below.
create function private.payment_effects(p_payment_id bigint, p_old_status text, p_old_refunded bigint, p_actor uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  p public.payments;
  v_inv public.invoices;
  v_paid bigint;
  v_status text;
  v_became_paid boolean := false;
  v_counted constant text[] := array['succeeded', 'partially_refunded', 'refunded'];
  v_newly boolean;
  v_deal public.opportunities;
  v_won bigint;
  v_subject text;
  v_payload jsonb;
begin
  select * into p from public.payments x where x.id = p_payment_id;
  v_newly := p.status = any (v_counted) and (p_old_status is null or not p_old_status = any (v_counted));

  if p.invoice_id is not null then
    select * into v_inv from public.invoices i where i.client_id = p.client_id and i.id = p.invoice_id for update;
    if v_inv.status in ('draft', 'open', 'partially_paid', 'paid') then
      select coalesce(sum(x.amount_cents - x.refunded_cents), 0) into v_paid
      from public.payments x where x.client_id = p.client_id and x.invoice_id = v_inv.id and x.status = any (v_counted);
      v_status := case when v_paid > 0 and v_paid >= v_inv.total_cents then 'paid'
                       when v_paid > 0 then 'partially_paid'
                       when v_inv.status = 'draft' then 'draft'
                       else 'open' end;
      v_became_paid := v_status = 'paid' and v_inv.status <> 'paid';
      update public.invoices i
      set amount_paid_cents = v_paid, status = v_status,
          paid_at = case when v_status = 'paid' then coalesce(i.paid_at, p.paid_at, now()) end
      where i.id = v_inv.id and (i.amount_paid_cents, i.status) is distinct from (v_paid, v_status);
    end if;
  end if;

  if v_became_paid and p.status = any (v_counted) and v_inv.opportunity_id is not null then
    select * into v_deal from public.opportunities o where o.client_id = p.client_id and o.id = v_inv.opportunity_id for update;
    if v_deal.status = 'open'
       and not exists (select 1 from public.pipelines pl where pl.id = v_deal.pipeline_id and pl.key in ('business_funding', 'personal_funding')) then
      select s.id into v_won from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.kind = 'won' order by s.position, s.id limit 1;
      if v_won is not null then
        begin
          update public.opportunities o
          set stage_id = v_won, status = 'won', closed_at = now(),
              value_cents = (select coalesce(sum(i.amount_paid_cents), 0) from public.invoices i
                             where i.client_id = p.client_id and i.opportunity_id = v_deal.id and i.status = 'paid')
          where o.id = v_deal.id;
          insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
          values (p.client_id, v_deal.contact_id, v_deal.id, 'stage_change',
                  jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_won), p_actor);
        exception when others then
          null; -- a guard refused the move: the payment stands and the deal stays where it was
        end;
      end if;
    end if;
  end if;

  if v_newly then
    if p.contact_id is not null or p.opportunity_id is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (p.client_id, p.contact_id, p.opportunity_id, 'system',
              jsonb_build_object('text', format('Payment received: %s (%s)', private.money_words(p.amount_cents), private.provider_words(p.provider)),
                                 'payment_id', p.id),
              p_actor);
    end if;
    if p.invoice_id is not null then
      update public.payments x
      set recovered_by_enrollment_id = (select max(e.id) from public.enrollments e
                                        where e.client_id = p.client_id and e.subject_type = 'invoice' and e.subject_id = p.invoice_id and not e.test)
      where x.id = p.id;
    end if;
  end if;

  v_subject := case when p.invoice_id is not null then 'invoice' when p.contact_id is not null then 'contact' end;
  if v_subject is not null then
    v_payload := jsonb_build_object('match', jsonb_strip_nulls(jsonb_build_object('provider', p.provider, 'kind', v_inv.kind)));
    if v_newly then
      perform private.engine_emit(p.client_id, 'payment.received', v_subject, coalesce(p.invoice_id, p.contact_id), p.contact_id, v_payload);
    end if;
    if p.status = 'failed' and p_old_status is distinct from 'failed' and p.failure_code is distinct from 'VOIDED' then
      perform private.engine_emit(p.client_id, 'payment.failed', v_subject, coalesce(p.invoice_id, p.contact_id), p.contact_id, v_payload);
    end if;
    if p.refunded_cents > coalesce(p_old_refunded, 0) then
      perform private.engine_emit(p.client_id, 'payment.refunded', v_subject, coalesce(p.invoice_id, p.contact_id), p.contact_id, v_payload);
    end if;
    if v_became_paid then
      perform private.engine_emit(p.client_id, 'invoice.paid', 'invoice', p.invoice_id, p.contact_id, v_payload);
    end if;
  end if;
end;
$$;
revoke execute on function private.payment_effects(bigint, text, bigint, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- recording payments

-- A provider's payment event (the provider route maps its webhook to a PaymentEvent and adds `provider`): {provider, type: succeeded |
-- failed | refunded, providerPaymentId, providerInvoiceId?, amountCents (the payment's amount), refundedCents? (the total refunded so far;
-- a refunded event without it is a full refund), method, failureCode?, occurredAt}. One row per (provider, provider payment id): the insert
-- or the row lock makes two deliveries of one event apply once, and a status only moves forward (pending, failed, succeeded, partially
-- refunded, refunded; refunds only grow). Returns the payment's id. Service role only (the webhook routes, through scopedDb). Security
-- definer: it writes private.automation_events through payment_effects.
create function public.payment_record(p_client_id bigint, p_event jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_provider text := p_event ->> 'provider';
  v_type text := p_event ->> 'type';
  v_ref text := p_event ->> 'providerPaymentId';
  v_amount bigint;
  v_refunded bigint;
  v_status text;
  v_method text;
  v_failure text;
  v_at timestamptz;
  v_invoice public.invoices;
  v_old public.payments;
  v_id bigint;
  v_rank constant text[] := array['pending', 'failed', 'succeeded', 'partially_refunded', 'refunded'];
begin
  if jsonb_typeof(p_event) is distinct from 'object' or v_type is null or v_type not in ('succeeded', 'failed', 'refunded')
     or v_provider is null or v_provider not in ('manual', 'stripe', 'square', 'paypal', 'authorize_net', 'nmi', 'quickbooks', 'lawpay')
     or coalesce(char_length(v_ref), 0) not between 1 and 255
     or jsonb_typeof(p_event -> 'amountCents') is distinct from 'number'
     or (p_event ? 'refundedCents' and jsonb_typeof(p_event -> 'refundedCents') is distinct from 'number') then
    raise exception 'not a payment event' using errcode = '22023';
  end if;
  v_amount := (p_event ->> 'amountCents')::bigint;
  v_refunded := least(coalesce((p_event ->> 'refundedCents')::bigint, case when v_type = 'refunded' then v_amount else 0 end), v_amount);
  if v_amount <= 0 or v_amount > 100000000000 or v_refunded < 0 then
    raise exception 'not a payment amount' using errcode = '22023';
  end if;
  v_status := case v_type when 'succeeded' then 'succeeded' when 'failed' then 'failed'
                          else case when v_refunded >= v_amount then 'refunded' else 'partially_refunded' end end;
  v_method := case when p_event ->> 'method' in ('card', 'ach', 'wallet', 'cash', 'check', 'financing', 'other') then p_event ->> 'method' else 'other' end;
  v_failure := case when v_type = 'failed' then left(coalesce(nullif(p_event ->> 'failureCode', ''), 'FAILED'), 100) end;
  v_at := coalesce((p_event ->> 'occurredAt')::timestamptz, now());
  if nullif(p_event ->> 'providerInvoiceId', '') is not null then
    select * into v_invoice from public.invoices i
    where i.client_id = p_client_id and i.provider = v_provider and i.provider_invoice_id = p_event ->> 'providerInvoiceId';
  end if;

  insert into public.payments (client_id, invoice_id, contact_id, opportunity_id, provider, provider_payment_id, amount_cents, refunded_cents,
                               method, status, failure_code, paid_at)
  values (p_client_id, v_invoice.id, v_invoice.contact_id, v_invoice.opportunity_id, v_provider, v_ref, v_amount,
          case when v_type = 'refunded' then v_refunded else 0 end, v_method, v_status, v_failure, case when v_status <> 'failed' then v_at end)
  on conflict (client_id, provider, provider_payment_id) do nothing
  returning id into v_id;
  if v_id is not null then
    perform private.payment_effects(v_id, null, 0, null);
    return v_id;
  end if;

  select * into v_old from public.payments x where x.client_id = p_client_id and x.provider = v_provider and x.provider_payment_id = v_ref for update;
  if array_position(v_rank, v_status) <= array_position(v_rank, v_old.status) and v_refunded <= v_old.refunded_cents then
    return v_old.id; -- a repeat, or older news
  end if;
  update public.payments x
  set status = case when array_position(v_rank, v_status) > array_position(v_rank, x.status) then v_status else x.status end,
      refunded_cents = greatest(x.refunded_cents, case when v_type = 'refunded' then v_refunded else 0 end),
      failure_code = case when array_position(v_rank, v_status) > array_position(v_rank, x.status) then v_failure else x.failure_code end,
      paid_at = coalesce(x.paid_at, case when v_status <> 'failed' then v_at end)
  where x.id = v_old.id;
  perform private.payment_effects(v_old.id, v_old.status, v_old.refunded_cents, null);
  return v_old.id;
end;
$$;
revoke execute on function public.payment_record(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.payment_record(bigint, jsonb) to service_role;

-- Cash, a check or another offline payment on an invoice (draft, open or partly paid), by any member who reaches the client's payments
-- (42501 otherwise, as a client they cannot reach), up to the amount still due when the invoice has a total. Provider manual, in the
-- member's name; the same effects as a provider's payment. Returns the payment's id.
create function public.payment_record_manual(p_invoice_id bigint, p_amount_cents bigint, p_method text, p_note text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_inv public.invoices;
  v_id bigint;
begin
  select i.client_id into v_client from public.invoices i where i.id = p_invoice_id;
  if not found then
    raise exception 'invoice not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if not v_client = any (array(select private.payment_reader_ids())) then
    raise exception 'invoice not found' using errcode = '42501';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > 100000000000 or p_method is null or p_method not in ('cash', 'check', 'other')
     or char_length(btrim(coalesce(p_note, ''))) > 500 then
    raise exception 'not a payment' using errcode = '22023';
  end if;
  select * into v_inv from public.invoices i where i.id = p_invoice_id for update;
  if v_inv.status not in ('draft', 'open', 'partially_paid') then
    raise exception 'this invoice takes no payment' using errcode = '22023';
  end if;
  if v_inv.total_cents > 0 and p_amount_cents > v_inv.total_cents - v_inv.amount_paid_cents then
    raise exception 'more than the amount due' using errcode = '22023';
  end if;
  insert into public.payments (client_id, invoice_id, contact_id, opportunity_id, provider, provider_payment_id, amount_cents, method, status,
                               paid_at, recorded_by, note)
  values (v_inv.client_id, v_inv.id, v_inv.contact_id, v_inv.opportunity_id, 'manual', 'manual_' || gen_random_uuid(), p_amount_cents,
          p_method, 'succeeded', now(), (select auth.uid()), nullif(btrim(p_note), ''))
  returning id into v_id;
  perform private.payment_effects(v_id, null, 0, (select auth.uid()));
  return v_id;
end;
$$;
revoke execute on function public.payment_record_manual(bigint, bigint, text, text) from public, anon, service_role;
grant execute on function public.payment_record_manual(bigint, bigint, text, text) to authenticated;

-- A manual payment recorded by mistake (GoHighLevel cannot revert "Paid", GP A1): owners and admins only (CR007 for staff). The payment is
-- kept, failed with failure_code VOIDED, so it counts nowhere; its invoice is worked out again and the timeline says so. The deal stays
-- where it is (a person moves it back if it should be). Audited as payment.void, ids only.
create function public.payment_void_manual(p_payment_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint;
  p public.payments;
begin
  select x.client_id into v_client from public.payments x where x.id = p_payment_id;
  if not found then
    raise exception 'payment not found' using errcode = '42501';
  end if;
  perform private.require_client_admin(v_client);
  select * into p from public.payments x where x.id = p_payment_id for update;
  if p.provider <> 'manual' or p.status <> 'succeeded' then
    raise exception 'only a manual payment that counts can be removed' using errcode = '22023';
  end if;
  update public.payments x set status = 'failed', failure_code = 'VOIDED' where x.id = p.id;
  perform private.payment_effects(p.id, p.status, p.refunded_cents, (select auth.uid()));
  if p.contact_id is not null or p.opportunity_id is not null then
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (p.client_id, p.contact_id, p.opportunity_id, 'system',
            jsonb_build_object('text', format('Payment removed: %s (%s), recorded by mistake', private.money_words(p.amount_cents), private.provider_words(p.provider)),
                               'payment_id', p.id),
            (select auth.uid()));
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = p.client_id), p.client_id, 'payment.void', 'payment', p.id::text,
                        null, null, (select auth.uid()));
end;
$$;
revoke execute on function public.payment_void_manual(bigint) from public, anon, service_role;
grant execute on function public.payment_void_manual(bigint) to authenticated;

-- ---------------------------------------------------------------- the numbers

-- A client's payments paid from p_from to p_to (the client's local days, both included): collected = the net of refunds of the payments
-- that count (succeeded, partly or fully refunded), recovered = the part of it a run of the invoice was chasing, refunded, and how many.
-- Security invoker: a member reads only what row-level security lets them (EN10).
create function public.payment_summary(p_client_id bigint, p_from date, p_to date)
returns table (collected_cents bigint, recovered_cents bigint, refunded_cents bigint, payments int)
language sql stable security invoker set search_path = ''
as $$
  select coalesce(sum(p.amount_cents - p.refunded_cents), 0)::bigint,
         coalesce(sum(p.amount_cents - p.refunded_cents) filter (where p.recovered_by_enrollment_id is not null), 0)::bigint,
         coalesce(sum(p.refunded_cents), 0)::bigint,
         count(p.id)::int
  from public.clients c
  left join public.payments p
    on p.client_id = c.id and p.status in ('succeeded', 'partially_refunded', 'refunded')
   and p.paid_at >= (p_from::timestamp at time zone c.timezone) and p.paid_at < ((p_to + 1)::timestamp at time zone c.timezone)
  where c.id = p_client_id;
$$;
revoke execute on function public.payment_summary(bigint, date, date) from public, anon;
grant execute on function public.payment_summary(bigint, date, date) to authenticated, service_role;

-- As 20261011080303_hq_problems_fixes.sql, plus collected_month_cents: the net collected in the client's local month (payment_summary's
-- rule), null for a funding or credit-repair client whose payments the caller may not read (no money power, EN10). A new return type:
-- dropped and re-created; grants restated.
drop function public.agency_hq_summary();

create function public.agency_hq_summary()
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
  workflow_problems int,
  collected_month_cents bigint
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
  ),
  -- Collected (engine Task 24): payment_summary's rule over the client's local month so far. payments are read under row-level security
  -- (payment_reader_ids), through payments_paid_idx.
  collected as (
    select c.id as client_id, coalesce(sum(y.amount_cents - y.refunded_cents), 0)::bigint as collected_cents
    from c
    join public.payments y on y.client_id = c.id
    where y.status in ('succeeded', 'partially_refunded', 'refunded')
      and y.paid_at >= (date_trunc('month', c.today::timestamp) at time zone c.timezone) and y.paid_at <= now()
    group by c.id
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
         coalesce(pr.workflow_problems, 0),
         -- members have no usage on schema private: the money power comes from public.client_powers (security definer)
         case when coalesce(c.pack_key, '') in ('funding', 'credit-repair')
                   and not coalesce((select w.money from public.client_powers(c.id) w), false) then null
              else coalesce(y.collected_cents, 0) end
  from c
  left join leads l on l.client_id = c.id
  left join deals d on d.client_id = c.id
  left join overdue o on o.client_id = c.id
  left join sync s on s.client_id = c.id
  left join public.client_billing b on b.client_id = c.id
  left join public.client_plans p on p.client_id = c.id
  left join problems pr on pr.client_id = c.id
  left join collected y on y.client_id = c.id
  order by c.name, c.id;
$$;

revoke execute on function public.agency_hq_summary() from public, anon;
grant execute on function public.agency_hq_summary() to authenticated;
