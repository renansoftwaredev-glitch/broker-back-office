-- Task 25 fix round 1 (review M2, ruling EN167): a client linked to another Stripe customer, or unlinked, keeps nothing Stripe wrote for
-- the old one. When stripe_customer_id changes, the row's stripe_subscription_id and ai_addon are cleared, so a wrong link never leaves
-- "AI add-on: Unlimited" behind (Task 33 reads it) and the new customer's first event, even a canceled one, is written (billing_from_stripe
-- skips only another subscription of the same customer). A member still cannot set either column. As in 20261014000707_stripe_billing.sql
-- (the only body), with the clearing after the check; grants restated.

create or replace function private.client_billing_stripe_guard() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user = 'authenticated'
     and ((tg_op = 'INSERT' and (new.stripe_subscription_id is not null or new.ai_addon is not null))
          or (tg_op = 'UPDATE' and (new.stripe_subscription_id is distinct from old.stripe_subscription_id or new.ai_addon is distinct from old.ai_addon))) then
    raise exception 'The subscription and the AI add-on come from Stripe.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.stripe_customer_id is distinct from old.stripe_customer_id then
    new.stripe_subscription_id := null;
    new.ai_addon := null;
  end if;
  return new;
end;
$$;
revoke execute on function private.client_billing_stripe_guard() from public, anon, authenticated;
