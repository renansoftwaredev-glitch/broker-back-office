-- Task 101 item 7 (EN245 b): a hard decline stops the retries and takes the "card can't be used" path; a soft decline keeps the ladder.
--  * invoices.card_unusable_at: when the invoice's card was last refused for good (a hard decline: the providers' codes in
--    src/lib/payments/declines.ts, checked against Stripe's and Authorize.net's own lists on 2026-10-18). Set by a failed payment whose code
--    ends in CARD_UNUSABLE (STRIPE_CARD_UNUSABLE, ANET_CARD_UNUSABLE; payment_record keeps the code the provider's webhook gave) and by
--    "Try the payment again" when its own charge is refused that way; a later soft decline (a card that can be tried again) clears it.
--    Fix round 1 (M-1): a failure whose decline could not be read (code ending in DECLINE_UNREAD: Stripe's PaymentIntent read failed)
--    neither sets nor clears it, so a known hard decline is never cleared by a failed read.
--    "Try the payment again" charges nothing and sends nothing while it is set; the workflows' condition "Card can't be used" reads it.
--  * private.payment_card_unusable(): after a payment row is added or its status or code changes. Security definer (payment_record and
--    the actions write payments as the service role or through definers; the invoice is written for them).

alter table public.invoices add column card_unusable_at timestamptz;
comment on column public.invoices.card_unusable_at is 'When the card was last refused for good (a hard decline, Task 101): no retry charges or re-sends while set.';

create function private.payment_card_unusable() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status <> 'failed' or new.invoice_id is null or new.failure_code like '%DECLINE_UNREAD' then
    return null;
  end if;
  update public.invoices i
  set card_unusable_at = case when new.failure_code like '%CARD_UNUSABLE' then coalesce(i.card_unusable_at, now()) end
  where i.client_id = new.client_id and i.id = new.invoice_id
    and i.card_unusable_at is distinct from case when new.failure_code like '%CARD_UNUSABLE' then coalesce(i.card_unusable_at, now()) end;
  return null;
end;
$$;
revoke execute on function private.payment_card_unusable() from public, anon, authenticated, service_role;

create trigger payment_card_unusable after insert or update of status, failure_code on public.payments
  for each row execute function private.payment_card_unusable();
