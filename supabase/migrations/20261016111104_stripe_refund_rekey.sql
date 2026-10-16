-- Task 92-4 (C87, task-34a-review.md M6, task-34b-review.md "M6 only partly closed"): a Stripe refund of a payment recorded from a
-- snapshot never matched it.
--   An invoice paid while the client's Stripe account could not be read is recorded from the event's own payload (Task 34a), keyed
--   '<invoice id>:paid': the payload carries no PaymentIntent. A refund made in Stripe later arrives as charge.refunded, keyed on the
--   PaymentIntent, so it found no payment (the route skipped it: the refund was never recorded) or, once the event named the invoice,
--   would have made a second payment beside the first. The connect route now re-fetches the invoice the PaymentIntent paid
--   (providers/stripe.ts), and payment_record moves such a '<invoice>:paid' row to the PaymentIntent the first time an event names both,
--   before it records the event: the refund lands on the payment it refunds, and later news keyed on the PaymentIntent finds it.
-- payment_record is re-created from its newest (and only) body, 20261013222233_payments.sql; only the re-key block is new. Same
-- signature (no overload); grants restated. payment_effects, payment_refund_once, send_gate, call_record and health_check are untouched.


-- A provider's payment event (the provider route maps its webhook to a PaymentEvent and adds `provider`): {provider, type: succeeded |
-- failed | refunded, providerPaymentId, providerInvoiceId?, amountCents (the payment's amount), refundedCents? (the total refunded so far;
-- a refunded event without it is a full refund), method, failureCode?, occurredAt}. One row per (provider, provider payment id): the insert
-- or the row lock makes two deliveries of one event apply once, and a status only moves forward (pending, failed, succeeded, partially
-- refunded, refunded; refunds only grow). Returns the payment's id. Service role only (the webhook routes, through scopedDb). Security
-- definer: it writes private.automation_events through payment_effects.
create or replace function public.payment_record(p_client_id bigint, p_event jsonb) returns bigint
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
  -- Task 92-4 (C87): a Stripe payment kept as '<invoice>:paid' (recorded from a snapshot) takes the PaymentIntent the first event naming
  -- both brings, unless a payment already holds that PaymentIntent. The row lock makes a second event wait and then find the new key.
  if v_provider = 'stripe' and v_ref ~ '^pi_' and v_invoice.id is not null then
    update public.payments x set provider_payment_id = v_ref
    where x.client_id = p_client_id and x.provider = 'stripe' and x.invoice_id = v_invoice.id
      and x.provider_payment_id = v_invoice.provider_invoice_id || ':paid'
      and not exists (select 1 from public.payments y where y.client_id = p_client_id and y.provider = 'stripe' and y.provider_payment_id = v_ref);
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
