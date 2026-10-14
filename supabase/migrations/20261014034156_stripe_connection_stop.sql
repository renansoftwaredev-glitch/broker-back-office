-- Engine Task 26, fix round 1 (review M6): a client that connected Stripe and was later moved onto the funding or credit-repair pack
-- (apply_pack lets a client with no pack take one) must still be able to let its Stripe connection go. PY001 keeps refusing a new or
-- reconnected stripe row there; an update that only marks the row stopped (status invalid: Stripe's deauthorization, or Disconnect's
-- STRIPE_DISCONNECTING before the delete) goes through. As in 20261014020655_invoice_sweep.sql (the only body), grants restated.

create or replace function private.refuse_stripe_connection() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.status = 'invalid' and new.provider = old.provider and new.client_id = old.client_id
     and new.account_ref is not distinct from old.account_ref then
    return new;
  end if;
  if new.provider = 'stripe' and exists (select 1 from public.clients c where c.id = new.client_id and c.pack_key in ('funding', 'credit-repair')) then
    raise exception 'Stripe cannot be used for funding or credit repair clients. Use Authorize.net or NMI.' using errcode = 'PY001';
  end if;
  return new;
end;
$$;
revoke execute on function private.refuse_stripe_connection() from public, anon, authenticated, service_role;
