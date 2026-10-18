-- Task 101 item 9: agency.payment_received, a client's subscription payment to the agency (Trifecta's own Stripe account) went through.
-- Internal: it starts or ends workflows of the agency's own client for alerts only (the dunning ends on it), never a client's.
--  * public.billing_payment_received(p_customer_id, p_invoice_id): the platform webhook's invoice.paid for a subscription invoice, re-fetched
--    and paid. For the client linked to that Stripe customer (not in Deleted), with a billing contact in the agency's alert client, one
--    agency.payment_received event there, subject that contact, once per invoice (engine_event_add's (client, source, external id) key),
--    with the Stripe invoice id in its vars (nothing from client_billing goes into a run, carry 7). Service role only.

create function public.billing_payment_received(p_customer_id text, p_invoice_id text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_alert bigint;
  v_contact bigint;
begin
  if p_customer_id is null or p_customer_id !~ '^cus_[A-Za-z0-9]{1,250}$' or p_invoice_id is null or p_invoice_id !~ '^in_[A-Za-z0-9]{1,250}$' then
    raise exception 'not a Stripe invoice' using errcode = '22023';
  end if;
  select a.alert_client_id, k.id into v_alert, v_contact
  from public.client_billing b
  join public.clients c on c.id = b.client_id and c.deleted_at is null
  join public.agencies a on a.id = c.agency_id
  join public.contacts k on k.id = b.billing_contact_id and k.client_id = a.alert_client_id
  join public.clients ac on ac.id = k.client_id and ac.deleted_at is null
  where b.stripe_customer_id = p_customer_id;
  if v_contact is null then
    return;
  end if;
  perform public.engine_event_add(v_alert, 'agency.payment_received', 'stripe', 'paid:' || p_invoice_id, 'contact', v_contact, v_contact,
                                  jsonb_build_object('match', '{}'::jsonb, 'vars', jsonb_build_object('stripe_invoice_id', p_invoice_id)));
end;
$$;
revoke execute on function public.billing_payment_received(text, text) from public, anon, authenticated;
grant execute on function public.billing_payment_received(text, text) to service_role;
