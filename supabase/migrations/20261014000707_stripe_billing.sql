-- Stripe agency billing (engine Task 25; rulings EN161–EN164, task-25-verify.md). Trifecta's own Stripe account bills its clients flat
-- prices (FR66, PR6: nothing metered). Its platform webhook re-fetches each subscription and writes the client's billing status and AI
-- add-on here; a failed renewal starts the agency's dunning in its alert client. Nothing from client_billing reaches client members, run
-- vars or history (carry 7): the dunning run gets the Stripe invoice id only, and its step checks the invoice is this contact's to pay.
--  * client_billing.stripe_customer_id (owners and admins link the Stripe customer), stripe_subscription_id and ai_addon (Stripe's, through
--    billing_from_stripe only: a member's write of either is refused, 42501), billing_contact_id (the person at the client who pays, a
--    contact of the agency's alert client; index, EF28).
--  * private.stripe_events: the platform webhook's event ids, kept 30 days [A] (Stripe retries for up to 3 days, verify row 3), so a
--    delivered event is applied once (stripe_event_seen / stripe_event_done, service role).
--  * public.billing_from_stripe: the four words (mapped by stripeStatusWord; null = no change, EN163), the AI add-on (none once canceled),
--    and on past_due from a failed invoice, agency.payment_failed in the alert client for the billing contact, once per invoice attempt
--    (engine_event_add's (client, source, external id) key; verify row 7, EN163).
--  * public.billing_contact_pays: whether a Stripe customer is one this contact pays for, in this alert client (the dunning step's check).

-- ---------------------------------------------------------------- columns

alter table public.client_billing
  add column stripe_customer_id text unique check (stripe_customer_id ~ '^cus_[A-Za-z0-9]{1,250}$'),
  add column stripe_subscription_id text unique check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]{1,250}$'),
  add column billing_contact_id bigint references public.contacts (id) on delete set null,
  add column ai_addon text check (ai_addon in ('growth', 'unlimited'));
create index client_billing_billing_contact_id_idx on public.client_billing (billing_contact_id);
comment on column public.client_billing.stripe_customer_id is 'The client''s customer in Trifecta''s Stripe account (Task 25): its subscription events set the billing status and the AI add-on.';
comment on column public.client_billing.stripe_subscription_id is 'The subscription Stripe last reported for the customer (billing_from_stripe only).';
comment on column public.client_billing.billing_contact_id is 'The person at the client who pays: a contact of the agency''s alert client, who gets the failed-payment email (Task 25).';
comment on column public.client_billing.ai_addon is 'The AI add-on on the client''s Stripe subscription (null: none). Read from Stripe, never edited here (Task 25; Task 33 reads it).';

-- A member never writes what Stripe reports. Invoker (EF15 pattern of tasks_engine_key_guard): current_user is the member's role; the
-- definer billing_from_stripe runs as its owner and passes.
create function private.client_billing_stripe_guard() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user = 'authenticated'
     and ((tg_op = 'INSERT' and (new.stripe_subscription_id is not null or new.ai_addon is not null))
          or (tg_op = 'UPDATE' and (new.stripe_subscription_id is distinct from old.stripe_subscription_id or new.ai_addon is distinct from old.ai_addon))) then
    raise exception 'The subscription and the AI add-on come from Stripe.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.client_billing_stripe_guard() from public, anon, authenticated;

create trigger stripe_guard before insert or update on public.client_billing
  for each row execute function private.client_billing_stripe_guard();

-- ---------------------------------------------------------------- the platform webhook's event ids

create table private.stripe_events (
  event_id text primary key,
  received_at timestamptz not null default now()
);
create index stripe_events_received_at_idx on private.stripe_events (received_at);
revoke all on private.stripe_events from public, anon, authenticated, service_role;

create function public.stripe_event_seen(p_event_id text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.stripe_events e where e.event_id = p_event_id);
$$;
revoke execute on function public.stripe_event_seen(text) from public, anon, authenticated;
grant execute on function public.stripe_event_seen(text) to service_role;

-- Marked once the event is applied (an event that failed half way is applied again on Stripe's retry; every write it makes is idempotent).
-- Ids older than 30 days go [A]: Stripe stops retrying after 3 days.
create function public.stripe_event_done(p_event_id text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_event_id is null or p_event_id !~ '^evt_[A-Za-z0-9]{1,250}$' then
    raise exception 'not a Stripe event id' using errcode = '22023';
  end if;
  insert into private.stripe_events (event_id) values (p_event_id) on conflict do nothing;
  delete from private.stripe_events e where e.received_at < now() - interval '30 days';
end;
$$;
revoke execute on function public.stripe_event_done(text) from public, anon, authenticated;
grant execute on function public.stripe_event_done(text) to service_role;

-- ---------------------------------------------------------------- billing from Stripe (service role)

-- p_status: a billing word from stripeStatusWord, or null for a status that changes nothing (incomplete, EN163). p_failed_invoice_id and
-- p_attempt: the invoice whose payment failed and its attempt count, when the event was a failed payment. A customer no client links,
-- or a client in Deleted (EN100), changes nothing. Another subscription of the same customer: a live one takes over, an old one ending
-- changes nothing.
create function public.billing_from_stripe(p_customer_id text, p_subscription_id text, p_status text, p_ai_addon text,
  p_failed_invoice_id text, p_attempt int) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  b public.client_billing;
  v_deleted boolean;
  v_alert bigint;
  v_addon text := case when p_status = 'canceled' then null else p_ai_addon end;
  v_contact bigint;
begin
  if p_customer_id is null or p_customer_id !~ '^cus_[A-Za-z0-9]{1,250}$'
     or p_subscription_id is null or p_subscription_id !~ '^sub_[A-Za-z0-9]{1,250}$'
     or (p_status is not null and p_status not in ('active', 'past_due', 'paused', 'canceled'))
     or (p_ai_addon is not null and p_ai_addon not in ('growth', 'unlimited'))
     or (p_failed_invoice_id is not null and (p_failed_invoice_id !~ '^in_[A-Za-z0-9]{1,250}$' or p_attempt is null or p_attempt not between 1 and 1000)) then
    raise exception 'not a Stripe subscription' using errcode = '22023';
  end if;
  if p_status is null then
    return;
  end if;
  select * into b from public.client_billing x where x.stripe_customer_id = p_customer_id for update;
  if b.client_id is null then
    return;
  end if;
  select c.deleted_at is not null, a.alert_client_id into v_deleted, v_alert
  from public.clients c join public.agencies a on a.id = c.agency_id
  where c.id = b.client_id;
  if v_deleted then
    return;
  end if;
  if b.stripe_subscription_id is distinct from p_subscription_id and b.stripe_subscription_id is not null and p_status = 'canceled' then
    return;
  end if;
  update public.client_billing x
  set stripe_subscription_id = p_subscription_id, billing_status = p_status, ai_addon = v_addon
  where x.client_id = b.client_id
    and (x.stripe_subscription_id, x.billing_status, x.ai_addon) is distinct from (p_subscription_id, p_status, v_addon);

  -- agency dunning: once per failed invoice attempt, for the billing contact of the agency's alert client (not in Deleted)
  if p_failed_invoice_id is not null and p_status = 'past_due' then
    select k.id into v_contact
    from public.contacts k join public.clients ac on ac.id = k.client_id and ac.deleted_at is null
    where k.id = b.billing_contact_id and k.client_id = v_alert;
    if v_contact is not null then
      perform public.engine_event_add(v_alert, 'agency.payment_failed', 'stripe', p_failed_invoice_id || ':' || p_attempt, 'contact', v_contact,
                                      v_contact, jsonb_build_object('match', '{}'::jsonb, 'vars', jsonb_build_object('stripe_invoice_id', p_failed_invoice_id)));
    end if;
  end if;
end;
$$;
revoke execute on function public.billing_from_stripe(text, text, text, text, text, int) from public, anon, authenticated;
grant execute on function public.billing_from_stripe(text, text, text, text, text, int) to service_role;

-- The dunning step's check (stripe.invoice_pay_link): the Stripe customer is a client's whose billing contact is this contact of this
-- alert client. Anything else (another client's workflow, another contact) gets no pay link.
create function public.billing_contact_pays(p_client_id bigint, p_contact_id bigint, p_customer_id text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.client_billing b
    join public.clients c on c.id = b.client_id
    join public.agencies a on a.id = c.agency_id
    where a.alert_client_id = p_client_id and b.billing_contact_id = p_contact_id and b.stripe_customer_id = p_customer_id);
$$;
revoke execute on function public.billing_contact_pays(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.billing_contact_pays(bigint, bigint, text) to service_role;
