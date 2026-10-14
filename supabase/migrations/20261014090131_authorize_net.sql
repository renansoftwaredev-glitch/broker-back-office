-- Task 41: Authorize.net through its hosted payment page (Ruling EN192; facts in task-41-verify.md). Three things the database keeps:
--   1. the webhook notifications already applied, per client and provider (a notificationId, verify row 38), so a redelivery changes
--      nothing; marked done after the event is applied (an event that failed half way is applied again on the retry);
--   2. each refund transaction counted once: Authorize.net's refund events carry the refund's own amount, never the total (row 34), so
--      the total is ours to add up, in one transaction with the key that says it was added (payment_refund_once);
--   3. our own refund or void sent at most once: Authorize.net has no idempotency key (row 46), so a request is written before it is
--      sent; a lost outcome stays 'unknown' and is never sent again by itself.
-- Every function is the service role's only, with p_client_id first (scopedDb). No existing function is re-created here.

create table private.provider_events (
  client_id bigint not null references public.clients (id) on delete cascade,
  provider text not null check (provider in ('stripe', 'square', 'paypal', 'authorize_net', 'nmi', 'quickbooks', 'lawpay')),
  event_id text not null check (char_length(event_id) between 1 and 300),
  received_at timestamptz not null default now(),
  primary key (client_id, provider, event_id)
);
create index provider_events_received_at_idx on private.provider_events (received_at);
revoke all on private.provider_events from public, anon, authenticated, service_role;

create table private.provider_requests (
  client_id bigint not null references public.clients (id) on delete cascade,
  provider text not null check (provider in ('stripe', 'square', 'paypal', 'authorize_net', 'nmi', 'quickbooks', 'lawpay')),
  request_key text not null check (char_length(request_key) between 1 and 300),
  status text not null default 'sending' check (status in ('sending', 'done', 'failed', 'unknown')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, provider, request_key)
);
revoke all on private.provider_requests from public, anon, authenticated, service_role;

-- The checks every function makes on what it is given.
create function private.provider_args_ok(p_provider text, p_id text) returns boolean
language sql immutable set search_path = ''
as $$
  select p_provider in ('stripe', 'square', 'paypal', 'authorize_net', 'nmi', 'quickbooks', 'lawpay') and coalesce(char_length(p_id), 0) between 1 and 255;
$$;
revoke execute on function private.provider_args_ok(text, text) from public, anon, authenticated;

create function public.provider_event_seen(p_client_id bigint, p_provider text, p_event_id text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.provider_events e where e.client_id = p_client_id and e.provider = p_provider and e.event_id = p_event_id);
$$;
revoke execute on function public.provider_event_seen(bigint, text, text) from public, anon, authenticated;
grant execute on function public.provider_event_seen(bigint, text, text) to service_role;

-- Marked once the event is applied. Notification ids older than 30 days go [A]: Authorize.net stops retrying after about 4 days
-- (verify row 36). A refund's own key (refund:<id>, payment_refund_once) stays, so a refund is never counted twice.
create function public.provider_event_done(p_client_id bigint, p_provider text, p_event_id text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_client_id is null or not private.provider_args_ok(p_provider, p_event_id) then
    raise exception 'not a provider event' using errcode = '22023';
  end if;
  insert into private.provider_events (client_id, provider, event_id) values (p_client_id, p_provider, p_event_id) on conflict do nothing;
  delete from private.provider_events e where e.received_at < now() - interval '30 days' and e.event_id not like 'refund:%';
end;
$$;
revoke execute on function public.provider_event_done(bigint, text, text) from public, anon, authenticated;
grant execute on function public.provider_event_done(bigint, text, text) to service_role;

-- A refund transaction (p_refund_id) of a payment we recorded (p_payment_ref, the original transaction), added to its refunds once,
-- capped at the payment's amount, through payment_record (its effects and payment.refunded). Returns the payment's id, or null when the
-- payment is not one of this client's (nothing is written).
create function public.payment_refund_once(p_client_id bigint, p_provider text, p_refund_id text, p_payment_ref text, p_cents bigint,
  p_at timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_pay public.payments;
begin
  if p_client_id is null or not private.provider_args_ok(p_provider, p_refund_id) or not private.provider_args_ok(p_provider, p_payment_ref)
     or p_cents is null or p_cents <= 0 or p_cents > 100000000000 then
    raise exception 'not a refund' using errcode = '22023';
  end if;
  select * into v_pay from public.payments x
  where x.client_id = p_client_id and x.provider = p_provider and x.provider_payment_id = p_payment_ref for update;
  if not found then
    return null;
  end if;
  insert into private.provider_events (client_id, provider, event_id) values (p_client_id, p_provider, 'refund:' || p_refund_id) on conflict do nothing;
  if not found then
    return v_pay.id; -- counted before
  end if;
  return public.payment_record(p_client_id, jsonb_build_object(
    'provider', p_provider, 'type', 'refunded', 'providerPaymentId', p_payment_ref, 'amountCents', v_pay.amount_cents,
    'refundedCents', least(v_pay.refunded_cents + p_cents, v_pay.amount_cents), 'method', v_pay.method, 'occurredAt', coalesce(p_at, now())));
end;
$$;
revoke execute on function public.payment_refund_once(bigint, text, text, text, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.payment_refund_once(bigint, text, text, text, bigint, timestamptz) to service_role;

-- Before a refund or void is sent: 'go' (a new request, or one the provider refused before), 'done' (sent and accepted), or 'unknown'
-- (one being sent now, or one whose outcome was lost: never sent again by itself).
create function public.provider_request_begin(p_client_id bigint, p_provider text, p_request_key text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
begin
  if p_client_id is null or not private.provider_args_ok(p_provider, p_request_key) then
    raise exception 'not a provider request' using errcode = '22023';
  end if;
  insert into private.provider_requests (client_id, provider, request_key) values (p_client_id, p_provider, p_request_key) on conflict do nothing;
  if found then
    return 'go';
  end if;
  select r.status into v_status from private.provider_requests r
  where r.client_id = p_client_id and r.provider = p_provider and r.request_key = p_request_key for update;
  if v_status = 'failed' then
    update private.provider_requests r set status = 'sending', updated_at = now()
    where r.client_id = p_client_id and r.provider = p_provider and r.request_key = p_request_key;
    return 'go';
  end if;
  return case v_status when 'done' then 'done' else 'unknown' end;
end;
$$;
revoke execute on function public.provider_request_begin(bigint, text, text) from public, anon, authenticated;
grant execute on function public.provider_request_begin(bigint, text, text) to service_role;

-- After it: done, failed (the provider refused it: nothing happened, so it may be sent again) or unknown. Only a request being sent moves.
create function public.provider_request_finish(p_client_id bigint, p_provider text, p_request_key text, p_status text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_client_id is null or not private.provider_args_ok(p_provider, p_request_key) or p_status is null or p_status not in ('done', 'failed', 'unknown') then
    raise exception 'not a provider request' using errcode = '22023';
  end if;
  update private.provider_requests r set status = p_status, updated_at = now()
  where r.client_id = p_client_id and r.provider = p_provider and r.request_key = p_request_key and r.status = 'sending';
  return found;
end;
$$;
revoke execute on function public.provider_request_finish(bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.provider_request_finish(bigint, text, text, text) to service_role;
