-- Task R5d-1 (D19; spec R5d "Paid bookings"; EN230): paid bookings and deposits.
--  1. services gain deposit_cents: a service's deposit rule is none, a fixed amount (deposit_cents) or a percent of its price
--     (deposit_percent_bp, R5a-1's column; 10000 is the full price). What a booking pays now is private.booking_deposit_cents, held under
--     the client's state cap (payment_settings.deposit_state; the same caps and sources as src/lib/payments/deposit-caps.ts: California the
--     lesser of $1,000 or 10%, Maryland and Pennsylvania one third; no state: California's, the strictest). A deposit rule is set only while
--     the client's chosen provider is Stripe or Authorize.net and connected (BK028: Settings says why), and only with a price (BK029).
--  2. public.booking_payments: one row per paid booking (members read it, the Calendar shows it; definers and the service role write it):
--     the price, the deposit and the balance as they were when it was booked, and its state: pending (Pending payment), paid, expired (the
--     hold ran out unpaid), void (cancelled before it was paid), refund_due, refunded. A no-show keeps the deposit (it stays paid).
--  3. The booking page (booking_page_view, booking_page_book, re-created from their newest bodies): the amount due now and the balance,
--     and a booking of a service with a deposit is held as Pending payment for 30 minutes [A]: its time is reserved, nothing fires and
--     nobody is told until it is paid (the Confirm new bookers hold, engine_appointment_events, and appointment_alerts, re-created). The
--     payment confirms it, so Confirm new bookers asks nothing of a paid booking.
--  4. The pay link, once per booking (booking_pay_keep; the provider's idempotency key is the booking's): a payment-link invoice marked a
--     deposit. Paid (private.payment_effects, re-created: private.booking_deposit_paid): confirmed, so appointment.booked fires once and the
--     normal confirmation, Meet link and staff alert follow. A webhook delivered twice records once (payment_record) and confirms once.
--  5. Released (booking_holds_release, the engine's tick): an unpaid hold past its time is cancelled ("Payment not received"), its link is
--     void here and turned off at Stripe by the tick (link_off once Stripe confirms). A late payment re-books it when its time is still ahead
--     and free and the booker has not booked this calendar again since, else it is refunded; a payment on a booking cancelled before it was
--     paid is always refunded. Refunds are one row per payment (private.booking_refunds, its own key per payment: no path refunds twice; a
--     due refund outlives its booking), made through the provider by the tick (booking_refunds_claim / booking_refund_done), the booker told.
--     A second payment on one link is refunded the same way and the team told (EN505 (5)). Never charged twice, never a payment lost.
--  6. The cancel rule [A] (EN505 (1), fix round 2 RI2): every cancel of a paid booking refunds the deposit (the team's, the booker's own
--     link, the business's Google Calendar); only a no-show keeps it. The page says so before the booker pays.
--  7. The balance (D19 Better): when a paid booking is marked completed, its balance (the price less the deposit actually kept) is invoiced
--     once, as a draft the engine sends through the invoices path (private.invoice_send_queue), while its calendar's balance_invoice switch
--     is on (EN505 (4), on by default); invoice_send_done (re-created) names it as an invoice.
--  8. Book from the record: booking_deposit_ask makes a team booking Pending payment with no hold (it is never released by itself; its
--     events go on as usual), so its pay link can be sent; a released or voided one is asked afresh (a new link round).
-- Error codes: BK028 no provider takes deposits, BK029 a deposit needs a price, BK030 this booking's service takes no deposit, BK031 the
-- client's state is not known yet (its cap decides the deposit, EN505 (2)).

-- ---------------------------------------------------------------- 1. services and the deposit math

alter table public.services
  add column deposit_cents bigint check (deposit_cents between 1 and 100000000000),
  add constraint services_deposit_one_rule check (deposit_cents is null or deposit_percent_bp is null),
  add constraint services_deposit_within_price check (deposit_cents is null or coalesce(price_cents > 0 and deposit_cents <= price_cents, false));
comment on column public.services.deposit_cents is 'R5d-1: a fixed deposit taken at booking (or deposit_percent_bp of the price; never both).';

-- What a booking pays now, in cents: the fixed amount (at most the price) or the percent of the price, held under the state's cap; 0 with no
-- price or no rule. Under a cap the cents are rounded down (never past the cap by a fraction); with none, a percent is rounded half up. The
-- caps and their sources are src/lib/payments/deposit-caps.ts's (an integration test holds the two equal).
create function private.booking_deposit_cents(p_price bigint, p_fixed bigint, p_bp int, p_state text) returns bigint
language sql immutable set search_path = ''
as $$
  select case
    when coalesce(p_price, 0) <= 0 or (p_fixed is null and p_bp is null) then 0::bigint
    when p_fixed is not null then least(p_fixed, p_price, coalesce(p_price * cap.bp / 10000, p_price), coalesce(cap.max_cents, p_price))
    when cap.bp is null then (p_price * p_bp + 5000) / 10000
    else least(p_price * least(p_bp, cap.bp) / 10000, coalesce(cap.max_cents, p_price))
  end
  from (select (select v.bp from (values ('CA', 1000), ('MD', 3333), ('PA', 3333)) v (st, bp) where v.st = coalesce(p_state, 'CA')) as bp,
               case when coalesce(p_state, 'CA') = 'CA' then 100000::bigint end as max_cents) cap;
$$;
revoke execute on function private.booking_deposit_cents(bigint, bigint, int, text) from public, anon, authenticated, service_role;

-- The client's provider that takes a booking's deposit now: its chosen one, Stripe or Authorize.net, connected; none for a status-only
-- (funding, credit repair) client.
create function private.booking_pay_provider(p_client_id bigint) returns text
language sql stable security definer set search_path = ''
as $$
  select s.default_provider from public.payment_settings s join public.clients c on c.id = s.client_id
  where s.client_id = p_client_id and s.default_provider in ('stripe', 'authorize_net') and coalesce(c.pack_key, '') not in ('funding', 'credit-repair')
    and exists (select 1 from public.connections k where k.client_id = s.client_id and k.provider = s.default_provider and k.status = 'connected');
$$;
revoke execute on function private.booking_pay_provider(bigint) from public, anon, authenticated, service_role;

-- What a booking of the client's service pays now (0: nothing).
create function private.booking_deposit_of(p_client_id bigint, p_service_id bigint) returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce((select private.booking_deposit_cents(s.price_cents, s.deposit_cents, s.deposit_percent_bp,
                                                        (select p.deposit_state from public.payment_settings p where p.client_id = s.client_id))
                   from public.services s where s.client_id = p_client_id and s.id = p_service_id), 0);
$$;
revoke execute on function private.booking_deposit_of(bigint, bigint) from public, anon, authenticated, service_role;

-- Members: whether the client takes deposits now (Settings, Services and the Book dialog say why not). Another client's reads false.
create function public.booking_pay_ready(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.has_client_access(p_client_id) and private.booking_pay_provider(p_client_id) is not null;
$$;
revoke execute on function public.booking_pay_ready(bigint) from public, anon, authenticated, service_role;
grant execute on function public.booking_pay_ready(bigint) to authenticated;

-- Re-created from its newest body (20261022200537_calendars.sql): the same, plus deposit_cents; a new or changed deposit rule needs a price
-- (BK029), a provider that takes it (BK028) and the client's state (BK031). A service keeps the rule it has while its provider is away (a
-- reorder or a rename).
create or replace function public.service_save(p_client_id bigint, p_id bigint, p_service jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  r public.services;
  v_old public.services;
  v_id bigint;
begin
  perform private.require_client_admin(p_client_id);
  if jsonb_typeof(p_service) is distinct from 'object' then
    raise exception 'a service is an object' using errcode = '22023';
  end if;
  r := jsonb_populate_record(null::public.services, p_service);
  if r.deposit_cents is not null or r.deposit_percent_bp is not null then
    if coalesce(r.price_cents, 0) <= 0 then
      raise exception 'a deposit needs a price' using errcode = 'BK029';
    end if;
    select * into v_old from public.services s where s.client_id = p_client_id and s.id = p_id;
    if (v_old.deposit_cents, v_old.deposit_percent_bp) is distinct from (r.deposit_cents, r.deposit_percent_bp) then
      if private.booking_pay_provider(p_client_id) is null then
        raise exception 'no provider takes deposits' using errcode = 'BK028';
      end if;
      -- EN505 (2): the cap follows the client's state, so a new or changed rule waits until Settings knows it
      if not exists (select 1 from public.payment_settings x where x.client_id = p_client_id and x.deposit_state is not null) then
        raise exception 'choose the business''s state first' using errcode = 'BK031';
      end if;
    end if;
  end if;
  if p_id is null then
    insert into public.services (client_id, name, description, duration_min, price_cents, deposit_percent_bp, deposit_cents, active, sort)
    values (p_client_id, r.name, r.description, r.duration_min, r.price_cents, r.deposit_percent_bp, r.deposit_cents, coalesce(r.active, true), coalesce(r.sort, 0))
    returning id into v_id;
  else
    update public.services s
    set name = r.name, description = r.description, duration_min = r.duration_min, price_cents = r.price_cents,
        deposit_percent_bp = r.deposit_percent_bp, deposit_cents = r.deposit_cents, active = coalesce(r.active, true), sort = coalesce(r.sort, 0)
    where s.client_id = p_client_id and s.id = p_id
    returning s.id into v_id;
    if v_id is null then
      raise exception 'service not found' using errcode = 'BK010';
    end if;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.service_save(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.service_save(bigint, bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- 2. booking_payments

create table public.booking_payments (
  appointment_id bigint primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  price_cents bigint not null check (price_cents between 1 and 100000000000),
  deposit_cents bigint not null check (deposit_cents between 1 and 100000000000),
  balance_cents bigint generated always as (price_cents - deposit_cents) stored,
  state text not null default 'pending' check (state in ('pending', 'paid', 'expired', 'void', 'refund_due', 'refunded')),
  held boolean not null default false, -- nothing fires and nobody is told until it is paid (the booking page's)
  hold_until timestamptz, -- released after this while unpaid (the booking page's; null: never by itself)
  invoice_id bigint, -- its pay link
  link_off boolean not null default false, -- released or cancelled unpaid: its link is off at its provider (Stripe confirmed it)
  link_tries int not null default 0, -- the tick's tries at turning it off (5 [A], then the late rule covers it)
  balance_invoice_id bigint,
  balance_invoiced_at timestamptz, -- the balance went out (once, even when its invoice is removed later)
  refund_reason text check (refund_reason in ('late', 'cancelled')),
  refund_code text check (char_length(refund_code) between 1 and 64), -- a refund of it stopped: the team refunds it themselves
  paid_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (deposit_cents <= price_cents),
  unique (client_id, appointment_id),
  foreign key (client_id, appointment_id) references public.appointments (client_id, id) on delete cascade,
  foreign key (client_id, invoice_id) references public.invoices (client_id, id) on delete set null (invoice_id),
  foreign key (client_id, balance_invoice_id) references public.invoices (client_id, id) on delete set null (balance_invoice_id)
);
comment on table public.booking_payments is 'R5d-1: a paid booking''s deposit and balance (members read; definers and the service role write).';
create unique index booking_payments_invoice_idx on public.booking_payments (client_id, invoice_id) where invoice_id is not null;
create index booking_payments_balance_idx on public.booking_payments (client_id, balance_invoice_id) where balance_invoice_id is not null;
create index booking_payments_hold_idx on public.booking_payments (hold_until) where state = 'pending' and held;
create index booking_payments_link_off_idx on public.booking_payments (updated_at) where state in ('expired', 'void') and invoice_id is not null and not link_off;
create trigger set_updated_at before update on public.booking_payments for each row execute function private.set_updated_at();
alter table public.booking_payments enable row level security;
revoke all on public.booking_payments from anon, authenticated, service_role;
grant select on public.booking_payments to authenticated;
grant select, insert, update, delete on public.booking_payments to service_role;
create policy booking_payments_select on public.booking_payments for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- The refunds a booking's deposit link owes, one row per payment (its own idempotency key at the provider: no path refunds a payment twice).
-- No foreign key to the booking: a refund that is due outlives it (its contact deleted meanwhile, M2). The service role's functions only.
create table private.booking_refunds (
  payment_id bigint primary key references public.payments (id) on delete cascade,
  client_id bigint not null references public.clients (id) on delete cascade,
  appointment_id bigint not null,
  reason text not null check (reason in ('late', 'cancelled', 'extra')), -- extra: a second payment on a link whose booking keeps the first
  tries int not null default 0,
  lease_until timestamptz,
  code text check (char_length(code) between 1 and 64), -- stopped: the team refunds it themselves
  done_at timestamptz,
  created_at timestamptz not null default now()
);
comment on table private.booking_refunds is 'R5d-1: a refund a booking deposit link owes, per payment (the engine tick makes it through the provider).';
create index booking_refunds_due_idx on private.booking_refunds (created_at) where done_at is null and code is null;
create index booking_refunds_appointment_idx on private.booking_refunds (client_id, appointment_id);
revoke all on private.booking_refunds from public, anon, authenticated, service_role;

-- The booking whose deposit a pay link takes, kept on the invoice itself (no foreign key: a payment on the link still finds it, and is
-- refunded, after the booking moved to a new link or is gone).
alter table public.invoices add column booking_appointment_id bigint;
comment on column public.invoices.booking_appointment_id is 'R5d-1: the booking whose deposit this pay link takes (kept after the booking is gone).';
create index invoices_booking_appointment_idx on public.invoices (client_id, booking_appointment_id) where booking_appointment_id is not null;

-- EN505 (4): a calendar sends a paid booking's balance as an invoice once the visit is marked completed, unless the team turns it off.
alter table public.calendars add column balance_invoice boolean not null default true;
comment on column public.calendars.balance_invoice is 'R5d-1: send the balance of a paid booking as an invoice once the visit is marked completed.';
-- fix round 2 (Rm4): a money setting, so its changes are audited: the trigger as 20261025213333_round_robin_groups.sql left it, plus it
drop trigger audit_settings on public.calendars;
create trigger audit_settings after insert or delete or update of name, slug, type, owner_user_id, description, service_id, duration_min,
  slot_interval_min, buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind, location_text, color,
  search_listed, confirm_new_bookers, started_leads, questions, allow_cancel, allow_reschedule, change_hours, change_message, rr_mode, group_id,
  balance_invoice
  on public.calendars for each row execute function private.audit_settings();

-- A refund for each counted payment on a booking's deposit link (p_payment_id: that one only), each once.
create function private.booking_refund_queue(p_client_id bigint, p_appointment_id bigint, p_invoice_id bigint, p_payment_id bigint, p_reason text)
returns void
language sql security definer set search_path = ''
as $$
  insert into private.booking_refunds (payment_id, client_id, appointment_id, reason)
  select x.id, p_client_id, p_appointment_id, p_reason from public.payments x
  where x.client_id = p_client_id and x.invoice_id = p_invoice_id and x.status in ('succeeded', 'partially_refunded')
    and (p_payment_id is null or x.id = p_payment_id)
  on conflict (payment_id) do nothing;
$$;
revoke execute on function private.booking_refund_queue(bigint, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;

-- The client's owners and admins told once (p_key), with a link to the booking's contact (or the invoices when the booking is gone).
create function private.booking_tell_team(p_client_id bigint, p_appointment_id bigint, p_key text, p_text text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_contact bigint := (select a.contact_id from public.appointments a where a.client_id = p_client_id and a.id = p_appointment_id);
  v_user uuid;
begin
  for v_user in select u from public.engine_owners_and_admins(p_client_id) u loop
    perform public.notification_add(p_client_id, v_user, p_text,
                                     case when v_contact is null then format('/clients/%s/invoices', p_client_id)
                                          else format('/clients/%s/contacts/%s', p_client_id, v_contact) end,
                                     p_key || ':' || v_user);
  end loop;
end;
$$;
revoke execute on function private.booking_tell_team(bigint, bigint, text, text) from public, anon, authenticated, service_role;

-- A booking whose deposit goes back reads refunded once no refund of it is left to make (every one that is not an extra's done: a payment
-- refunded already by hand leaves none to queue, Rm2), and its deposit link reads void, never open again (M9).
create function private.booking_refund_settled(p_client_id bigint, p_appointment_id bigint) returns void
language sql security definer set search_path = ''
as $$
  with settled as (
    update public.booking_payments x set state = 'refunded', refunded_at = now()
    where x.client_id = p_client_id and x.appointment_id = p_appointment_id and x.state = 'refund_due'
      and not exists (select 1 from private.booking_refunds y where y.client_id = p_client_id and y.appointment_id = p_appointment_id
                        and y.reason <> 'extra' and y.done_at is null)
    returning x.invoice_id
  )
  update public.invoices i set status = 'void' from settled where i.client_id = p_client_id and i.id = settled.invoice_id and i.status <> 'void';
$$;
revoke execute on function private.booking_refund_settled(bigint, bigint) from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261025213333_round_robin_groups.sql): the same, plus balance_invoice (EN505 (4), on by default).
create or replace function public.calendar_save(p_client_id bigint, p_id bigint, p_calendar jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  r public.calendars;
  v_old public.calendars;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  if jsonb_typeof(p_calendar) is distinct from 'object' then
    raise exception 'a calendar is an object' using errcode = '22023';
  end if;
  r := jsonb_populate_record(null::public.calendars, p_calendar);
  if p_id is not null then
    select * into v_old from public.calendars k where k.client_id = p_client_id and k.id = p_id for update;
    if not found then
      raise exception 'calendar not found' using errcode = 'BK002';
    end if;
    perform private.calendar_may_edit(p_client_id, case when v_old.type = 'personal' then v_old.owner_user_id end);
  end if;
  perform private.calendar_may_edit(p_client_id, case when r.type = 'personal' then r.owner_user_id end);
  if r.type = 'personal' and r.owner_user_id is null then
    raise exception 'a personal calendar has its person' using errcode = 'BK007';
  end if;
  if r.service_id is not null and not exists (select 1 from public.services s where s.client_id = p_client_id and s.id = r.service_id) then
    raise exception 'service not found' using errcode = 'BK008';
  end if;
  -- fix round 1 (m9): a personal calendar whose person left the client stays off (C193); another person can be given it (owner_guard)
  if p_id is not null and r.type = 'personal' and coalesce(r.active, true) and r.owner_user_id is not distinct from v_old.owner_user_id
     and p_client_id not in (select private.client_ids_of(r.owner_user_id)) then
    raise exception 'its person no longer works on this client' using errcode = 'BK027';
  end if;
  if exists (select 1 from unnest(coalesce(r.questions, '{}')) q (key)
             where not exists (select 1 from public.field_definitions f where f.client_id = p_client_id and f.object = 'contact' and f.key = q.key)) then
    raise exception 'a question is one of the client''s contact fields' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.calendars (client_id, name, slug, type, owner_user_id, description, service_id, duration_min, slot_interval_min,
                                  buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, daily_cap, location_kind,
                                  location_text, active, color, search_listed, confirm_new_bookers, started_leads, questions,
                                  allow_cancel, allow_reschedule, change_hours, change_message, rr_mode, balance_invoice)
    values (p_client_id, r.name, r.slug, r.type, r.owner_user_id, r.description, r.service_id, coalesce(r.duration_min, 30),
            coalesce(r.slot_interval_min, 30), coalesce(r.buffer_before_min, 0), coalesce(r.buffer_after_min, 0),
            coalesce(r.min_notice_min, 120), coalesce(r.max_days_ahead, 60), r.daily_cap, coalesce(r.location_kind, 'in_person'),
            r.location_text, coalesce(r.active, true), coalesce(r.color, 'blue'), coalesce(r.search_listed, false),
            coalesce(r.confirm_new_bookers, false), coalesce(r.started_leads, true), coalesce(r.questions, '{}'),
            coalesce(r.allow_cancel, true), coalesce(r.allow_reschedule, true), coalesce(r.change_hours, 24), r.change_message,
            coalesce(r.rr_mode, 'availability'), coalesce(r.balance_invoice, true))
    returning id into v_id;
  else
    update public.calendars k
    set name = r.name, slug = r.slug, type = r.type, owner_user_id = r.owner_user_id, description = r.description,
        service_id = r.service_id, duration_min = coalesce(r.duration_min, 30), slot_interval_min = coalesce(r.slot_interval_min, 30),
        buffer_before_min = coalesce(r.buffer_before_min, 0), buffer_after_min = coalesce(r.buffer_after_min, 0),
        min_notice_min = coalesce(r.min_notice_min, 120), max_days_ahead = coalesce(r.max_days_ahead, 60), daily_cap = r.daily_cap,
        location_kind = coalesce(r.location_kind, 'in_person'), location_text = r.location_text, active = coalesce(r.active, true),
        color = coalesce(r.color, 'blue'), search_listed = coalesce(r.search_listed, false),
        confirm_new_bookers = coalesce(r.confirm_new_bookers, false), started_leads = coalesce(r.started_leads, true),
        questions = coalesce(r.questions, '{}'), allow_cancel = coalesce(r.allow_cancel, true),
        allow_reschedule = coalesce(r.allow_reschedule, true), change_hours = coalesce(r.change_hours, 24), change_message = r.change_message,
        rr_mode = coalesce(r.rr_mode, 'availability'), balance_invoice = coalesce(r.balance_invoice, true)
    where k.id = p_id
    returning k.id into v_id;
    -- a personal calendar's one member is its person
    if r.type = 'personal' then
      delete from public.calendar_members m where m.calendar_id = p_id and m.user_id is distinct from r.owner_user_id;
    end if;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.calendar_save(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.calendar_save(bigint, bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- 3. the page and the hold

-- As in 20261025001057_booking_after.sql, plus what the page says before booking: deposit_cents (due now; null when nothing is), the
-- balance after the visit, and pay_ready (false: the page takes no booking of it, BK028).
create or replace function public.booking_page_view(p_client text, p_calendar text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'calendar_id', k.id, 'client_id', c.id, 'business', c.name, 'timezone', c.timezone, 'status_only', private.status_only_sms(c.id),
    'logo_url', (select p.logo_url from public.payment_settings p where p.client_id = c.id and p.logo_url ~ '^https://\S+$'),
    'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'name', k.name, 'description', coalesce(k.description, s.description), 'duration_min', coalesce(s.duration_min, k.duration_min),
    'price_cents', s.price_cents, 'location_kind', k.location_kind, 'location_text', k.location_text, 'max_days_ahead', k.max_days_ahead,
    'search_listed', k.search_listed, 'started_leads', k.started_leads, 'confirm_new_bookers', k.confirm_new_bookers,
    'allow_cancel', k.allow_cancel, 'allow_reschedule', k.allow_reschedule, 'change_hours', k.change_hours,
    'deposit_cents', nullif(d.cents, 0), 'balance_cents', case when d.cents > 0 then s.price_cents - d.cents end,
    'pay_ready', d.cents > 0 and private.booking_pay_provider(c.id) is not null,
    'questions', coalesce((select jsonb_agg(jsonb_build_object('key', f.key, 'label', f.label, 'type', f.type, 'options', f.options)
                                            order by array_position(k.questions, f.key))
                           from public.field_definitions f where f.client_id = c.id and f.object = 'contact' and f.key = any (k.questions)), '[]'))
  from public.clients c
  join public.calendars k on k.client_id = c.id and k.slug = p_calendar
  left join public.services s on s.client_id = c.id and s.id = k.service_id
  cross join lateral (select private.booking_deposit_of(c.id, k.service_id) as cents) d
  where c.booking_slug = p_client and private.booking_page_open(k);
$$;
revoke execute on function public.booking_page_view(text, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_view(text, text) to service_role;

-- As in 20261025213333_round_robin_groups.sql, except (R5d-1): the calendar's service with a deposit is booked as Pending payment: refused
-- while no provider takes it (BK028); booked under the hold (trifecta.booking_hold: no appointment.booked; trifecta.booking_pay: nobody is
-- told), with no Confirm new bookers link (the payment confirms it); its booking_payments row is held for 30 minutes [A]; the answer adds
-- `pay` (the deposit, the balance, until when it is held).
create or replace function public.booking_page_book(p_calendar bigint, p_starts_at timestamptz, p_booker jsonb, p_timezone text, p_evidence jsonb,
                                         p_confirm_hash bytea, p_once_hash bytea default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calendars;
  v_name text;
  v_phone text;
  v_email text;
  v_address text;
  v_notes text;
  v_first text;
  v_reminders boolean;
  v_offers boolean;
  v_contact bigint;
  v_id bigint;
  v_evidence jsonb;
  v_confirm text;
  v_bulk text;
  v_hold boolean;
  v_once private.booking_once;
  v_new boolean;
  v_deposit bigint;
  v_price bigint;
  v_until timestamptz;
begin
  select * into c from public.calendars k where k.id = p_calendar;
  if not private.booking_page_open(c) then
    raise exception 'calendar not found' using errcode = 'BK002';
  end if;
  if jsonb_typeof(p_booker) is distinct from 'object' or jsonb_typeof(coalesce(p_evidence, '{}')) <> 'object' then
    raise exception 'the booker is an object' using errcode = '22023';
  end if;
  v_name := nullif(regexp_replace(btrim(p_booker ->> 'name'), '\s+', ' ', 'g'), '');
  v_phone := nullif(btrim(p_booker ->> 'phone'), '');
  v_email := nullif(btrim(p_booker ->> 'email'), '');
  v_address := nullif(regexp_replace(btrim(p_booker ->> 'address'), '\s+', ' ', 'g'), '');
  v_notes := nullif(btrim(p_booker ->> 'notes'), '');
  v_reminders := coalesce((p_booker -> 'reminders') = 'true'::jsonb, false);
  v_offers := coalesce((p_booker -> 'offers') = 'true'::jsonb, false);
  -- the page asks for all three (the approved mockup)
  if v_name is null or char_length(v_name) > 200 or v_phone is null or v_phone !~ '^\+[1-9][0-9]{1,14}$'
     or v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or (c.location_kind = 'customer_address' and (v_address is null or char_length(v_address) > 300))
     or char_length(v_notes) > 2000 then
    raise exception 'a name, a phone, an email and the address' using errcode = 'BK005';
  end if;
  -- fix round 1 (I1): a card or SSN shape in any typed field is refused for every booker, before any matching (the same answer whoever
  -- the booker is), and never reaches a contact's name or a timeline line
  if exists (select 1 from unnest(array[v_name, v_email, v_address, v_notes]) t (x) where x is not null and private.mask_sensitive(x) <> x) then
    raise exception 'Sensitive number: store it in the vault' using errcode = 'CR020';
  end if;
  if (v_reminders and coalesce(p_booker ->> 'reminders_sha256', '') !~ '^[0-9a-f]{64}$')
     or (v_offers and coalesce(p_booker ->> 'offers_sha256', '') !~ '^[0-9a-f]{64}$')
     or (p_confirm_hash is not null and octet_length(p_confirm_hash) <> 32)
     or (p_once_hash is not null and octet_length(p_once_hash) <> 32) then
    raise exception 'consent wording and the token' using errcode = '22023';
  end if;
  -- Task R5b-3: a one-time link of this calendar, unused and in date, locked until the booking is made (a second booking on it waits, then
  -- finds it spent)
  if p_once_hash is not null then
    select * into v_once from private.booking_once o where o.token_hash = p_once_hash and o.calendar_id = c.id for update;
    if not found or v_once.used_at is not null or v_once.expires_at <= now() then
      raise exception 'the one-time link has expired' using errcode = 'BK025';
    end if;
  end if;
  if private.booking_page_full(c) then
    raise exception 'the page takes no more bookings today' using errcode = 'BK024';
  end if;
  -- R5d-1: the calendar's service with a deposit is paid for online, or not booked here
  v_deposit := private.booking_deposit_of(c.client_id, c.service_id);
  if v_deposit > 0 and private.booking_pay_provider(c.client_id) is null then
    raise exception 'online payment is off' using errcode = 'BK028';
  end if;

  -- a contact a partial lead made minutes ago (still marked) gets what it lacked, and its contact.created now (it waited for this)
  select k.id into v_contact from public.contacts k
  where k.client_id = c.client_id and (k.phone = v_phone or k.email_key = lower(v_email))
  order by k.id limit 1;
  -- fix round 1 (m6): appointment_book makes the contact; fix round 2 (n1): a contact the page's own lead capture made (still marked) is
  -- the booking's too, and takes the zone as it takes the name and email it lacked
  v_new := v_contact is null or private.booking_lead_made(c.client_id, v_contact);
  -- Confirm new bookers: a booker with no other appointment and no message (the contact appointment_book will match, the same rule, or
  -- none) gets a link, and the appointment's events wait for it (Task R5b-3). R5d-1: never for a paid booking (its payment confirms it).
  v_hold := v_deposit = 0 and c.confirm_new_bookers and p_confirm_hash is not null
            and (v_contact is null
                 or (not exists (select 1 from public.appointments a where a.client_id = c.client_id and a.contact_id = v_contact)
                     and not exists (select 1 from public.messages m where m.client_id = c.client_id and m.contact_id = v_contact)));
  if v_contact is not null and private.booking_lead_made(c.client_id, v_contact) then
    v_first := split_part(v_name, ' ', 1);
    update public.contacts k
    set first_name = coalesce(k.first_name, v_first), last_name = coalesce(k.last_name, nullif(btrim(substr(v_name, char_length(v_first) + 1)), '')),
        phone = coalesce(k.phone, v_phone), email = coalesce(k.email, v_email), tags = array_remove(k.tags, 'Started a booking')
    where k.id = v_contact;
    perform private.engine_emit(c.client_id, 'contact.created', 'contact', v_contact, v_contact, '{"match": {}}');
  end if;

  -- the slot again, under the person's lock, and the match by phone or email (never changing the contact): appointment_book
  if v_hold or v_deposit > 0 then
    perform set_config('trifecta.booking_hold', 'on', true);
  end if;
  if v_deposit > 0 then
    perform set_config('trifecta.booking_pay', 'on', true);
  end if;
  v_id := public.appointment_book(c.id, p_starts_at, null, jsonb_build_object('name', v_name, 'phone', v_phone, 'email', v_email), null, null,
                                  'booking_page', v_notes, null, p_timezone);
  perform set_config('trifecta.booking_hold', '', true);
  perform set_config('trifecta.booking_pay', '', true);
  select a.contact_id into v_contact from public.appointments a where a.id = v_id;
  -- fix round 1 (m6): a contact this booking (or its lead) made takes the booker's zone, so the send gate's quiet hours are theirs; a contact it matched
  -- keeps its own (EN368: never overwritten), and a zone the contacts check refuses (an offset such as '+05') is left out
  if v_new and p_timezone in (select z.name from pg_catalog.pg_timezone_names z where z.name <> 'Factory') then
    update public.contacts k set timezone = p_timezone where k.id = v_contact and k.timezone is null;
  end if;
  if c.location_kind = 'customer_address' then
    update public.appointments a set location_text = v_address where a.id = v_id;
  end if;
  if p_once_hash is not null then
    update private.booking_once o set used_at = now(), appointment_id = v_id where o.token_hash = p_once_hash;
  end if;
  -- R5d-1: Pending payment, held for 30 minutes [A] (or until it starts, when that is sooner)
  if v_deposit > 0 then
    select s.price_cents into v_price from public.services s where s.client_id = c.client_id and s.id = c.service_id;
    v_until := least(now() + interval '30 minutes', p_starts_at); -- fix round 1 (M11): never past the visit's start
    insert into public.booking_payments (appointment_id, client_id, price_cents, deposit_cents, state, held, hold_until)
    values (v_id, c.client_id, v_price, v_deposit, 'pending', true, v_until);
  end if;

  -- the partial lead is done (fix round 1, m7: every lead of this calendar the booker matches by phone or email, not only the contact
  -- booked): its tasks close, and a contact a lead made loses the mark (contact.created comes only for the contact booked, above). Fix
  -- round 2 (RI1): silent (engine.bulk, which engine_emit honours), so no tag_removed or task.completed starts a workflow for a person who
  -- only typed a phone or an email
  v_bulk := current_setting('engine.bulk', true);
  perform set_config('engine.bulk', 'on', true);
  update public.contacts k set tags = array_remove(k.tags, 'Started a booking')
  where k.client_id = c.client_id and k.id <> v_contact and (k.phone = v_phone or k.email_key = lower(v_email))
    and private.booking_lead_made(c.client_id, k.id);
  update public.tasks t set done_at = now()
  from private.booking_leads l join public.contacts k on k.id = l.contact_id
  where l.calendar_id = c.id and (l.contact_id = v_contact or k.phone = v_phone or k.email_key = lower(v_email))
    and t.id = l.task_id and t.done_at is null;
  delete from private.booking_leads l using public.contacts k
  where k.id = l.contact_id and l.calendar_id = c.id and (l.contact_id = v_contact or k.phone = v_phone or k.email_key = lower(v_email));
  perform set_config('engine.bulk', coalesce(v_bulk, ''), true);

  -- each ticked box is a new consent row with its evidence (always new, whoever the booker matched)
  v_evidence := jsonb_build_object('appointment_id', v_id, 'calendar_id', c.id, 'ip', coalesce(left(nullif(btrim(p_evidence ->> 'ip'), ''), 100), 'unknown'),
                                   'user_agent', left(coalesce(p_evidence ->> 'user_agent', ''), 500), 'at', now());
  -- fix round 1 (m4): a box on an opt-out stays revoked; the row keeps what was asked. Fix round 2 (n1): each purpose is judged by its own
  -- newest row, so a marketing-only revoke never turns appointment texts off (a STOP and the unsubscribe link revoke what they cover)
  insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
  select c.client_id, v_contact, b.ch, b.purpose, case when o.status = 'revoked' then 'revoked' else 'granted' end, 'booking_page',
         (v_evidence || jsonb_build_object('wording_sha256', b.sha)
                     || case when o.status = 'revoked' then '{"asked": "granted", "kept": "an earlier opt-out stands"}'::jsonb else '{}'::jsonb end)::text
  from (select 'sms' as ch, 'transactional' as purpose, p_booker ->> 'reminders_sha256' as sha, 1 as n where v_reminders
        union all
        -- funding and credit repair clients (status-only texts): offers never by text
        select x.ch, 'marketing', p_booker ->> 'offers_sha256', 2
        from unnest(case when private.status_only_sms(c.client_id) then array['email'] else array['sms', 'email'] end) x (ch) where v_offers) b
  left join lateral (select y.status from public.consents y where y.client_id = c.client_id and y.contact_id = v_contact and y.channel = b.ch
                       and y.purpose = b.purpose
                     order by y.captured_at desc, y.id desc limit 1) o on true
  order by b.n, b.ch desc;

  -- Confirm new bookers: the link (by text only with the reminders box ticked); held: the appointment's events wait for it
  if v_hold then
    insert into private.booking_confirms (appointment_id, client_id, token_hash, expires_at, held)
    values (v_id, c.client_id, p_confirm_hash, least(p_starts_at, now() + interval '14 days'), true);
    v_confirm := case when v_reminders then 'sms' else 'email' end;
  end if;
  return jsonb_build_object('appointment_id', v_id, 'contact_id', v_contact, 'confirm', v_confirm,
                            'with', (select private.first_name_of(a.assigned_user_id) from public.appointments a where a.id = v_id),
                            'pay', case when v_deposit > 0 then jsonb_build_object('deposit_cents', v_deposit, 'balance_cents', v_price - v_deposit,
                                                                                   'hold_until', v_until) end);
end;
$$;
revoke execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea) from public, anon, authenticated, service_role;
grant execute on function public.booking_page_book(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea) to service_role;

-- As in 20261025001057_booking_after.sql, except (R5d-1) that a booking held for its payment (booking_payments.held) waits as a Confirm new
-- bookers one does: no appointment.* event while held; confirmed (its payment, or the team), it emits appointment.booked once, then
-- appointment.confirmed, and the hold is over; cancelled while held (released, or before its payment), the hold is over too (I2).
create or replace function private.engine_appointment_events() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_words text;
  v_held boolean;
  v_released boolean := false;
begin
  if tg_op = 'INSERT' then
    if new.status in ('booked', 'confirmed') and coalesce(current_setting('trifecta.booking_hold', true), '') <> 'on' then
      perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {}}');
    end if;
    return null;
  end if;
  if new.starts_at is distinct from old.starts_at then
    update private.booking_confirms b set expires_at = least(new.starts_at, b.created_at + interval '14 days')
    where b.appointment_id = new.id and b.used_at is null;
  end if;
  v_held := exists (select 1 from private.booking_confirms b where b.appointment_id = new.id and b.held)
            or exists (select 1 from public.booking_payments b where b.appointment_id = new.id and b.held);
  if v_held and new.status = 'confirmed' and old.status <> 'confirmed' then
    update private.booking_confirms b set held = false where b.appointment_id = new.id;
    update public.booking_payments b set held = false where b.appointment_id = new.id and b.held;
    perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {}}');
    v_held := false;
    v_released := true;
  end if;
  if new.starts_at is distinct from old.starts_at and not v_held then
    perform private.engine_emit(new.client_id, 'appointment.changed', 'appointment', new.id, new.contact_id, '{"match": {}}');
  end if;
  if old.status = 'cancelled' and new.status in ('booked', 'confirmed') then
    -- fix round 2 (m4): marked again, so lead scoring (private.apply_scoring) does not count the booking twice; a trigger with no params
    -- still matches it. Fix round 1 (m1): none while it waits, nor when it was just released (its appointment.booked went above)
    if not v_held and not v_released then
      perform private.engine_emit(new.client_id, 'appointment.booked', 'appointment', new.id, new.contact_id, '{"match": {"again": true}}');
    end if;
    insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
    values (new.client_id, new.contact_id, new.opportunity_id, 'system',
            jsonb_build_object('text', format('Appointment "%s" booked again%s', new.title, case when new.status = 'confirmed' then ' and confirmed' end)),
            (select auth.uid()));
  end if;
  if new.status is distinct from old.status and new.status <> 'booked' then
    if not v_held then -- fix round 1 (m1)
      perform private.engine_emit(new.client_id, 'appointment.' || new.status, 'appointment', new.id, new.contact_id,
                                  case when new.status = 'cancelled'
                                       then jsonb_build_object('match', jsonb_build_object('late', new.starts_at > now() and new.starts_at <= now() + interval '48 hours'))
                                       else '{"match": {}}'::jsonb end);
    end if;
    v_words := case new.status when 'no_show' then 'no-show' else new.status end;
    if not (old.status = 'cancelled' and new.status = 'confirmed') then -- that change's one line is "booked again and confirmed" (m4)
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (new.client_id, new.contact_id, new.opportunity_id, 'system',
              jsonb_build_object('text', format('Appointment "%s" marked %s', new.title, v_words)), (select auth.uid()));
    end if;
  end if;
  -- R5d-1 fix round 1 (I2): a hold that ended unpaid (released, or cancelled before its payment) holds nothing back any more, so the team
  -- booking it again is heard (appointment.booked and its alerts); its release itself fired nothing (above, and appointment_alerts first)
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.booking_payments b set held = false where b.appointment_id = new.id and b.held and b.state <> 'pending';
  end if;
  return null;
end;
$$;
revoke execute on function private.engine_appointment_events() from public, anon, authenticated, service_role;

-- As in 20261029220001_staff_alerts.sql, except (R5d-1): a booking held for its payment tells nobody when it is made (trifecta.booking_pay),
-- moved or released; its payment tells its people of it as a new booking.
create or replace function private.appointment_alerts() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_kind text;
  v_pref text;
  v_tz text;
  v_who text;
  v_when text;
  v_actor uuid := (select auth.uid());
  v_others boolean := true; -- the calendar's other people who opted in hear of it (never of a reassignment)
  r record;
begin
  if tg_op = 'INSERT' then
    if coalesce(current_setting('trifecta.booking_pay', true), '') = 'on' then
      return null;
    end if;
    v_kind := 'booked';
  elsif exists (select 1 from public.booking_payments b where b.appointment_id = new.id and b.held) then
    if not (new.status = 'confirmed' and old.status <> 'confirmed') then
      return null;
    end if;
    v_kind := 'booked';
  elsif new.assigned_user_id is distinct from old.assigned_user_id then
    v_kind := 'booked';
    v_others := false;
  elsif old.status = 'cancelled' and new.status in ('booked', 'confirmed') then
    v_kind := 'again';
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    v_kind := 'cancelled';
  elsif new.starts_at is distinct from old.starts_at then
    v_kind := 'moved';
  elsif new.status = 'confirmed' and old.status = 'booked' and v_actor is null then
    v_kind := 'confirmed'; -- the customer's own: their link or a reply (nobody signed in); the team's "confirmed" tells nobody, as before
  elsif new.status = 'no_show' and old.status <> 'no_show' then
    v_kind := 'no_show';
  else
    return null;
  end if;
  v_pref := case v_kind when 'again' then 'booked' else v_kind end;
  select coalesce(nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), ''), k.phone, k.email, 'a contact') into v_who
  from public.contacts k where k.client_id = new.client_id and k.id = new.contact_id;
  for r in
    select u.user_id, bool_or(u.assignee) as assignee
    from (select new.assigned_user_id as user_id, true as assignee where new.assigned_user_id is not null
          union all
          select m.user_id, false from public.calendar_members m
          join public.user_alert_settings s on s.user_id = m.user_id and s.others
          where v_others and m.client_id = new.client_id and m.calendar_id = new.calendar_id) u
    where u.user_id is distinct from v_actor and new.client_id in (select private.client_ids_of(u.user_id))
    group by u.user_id
  loop
    select coalesce((select s.timezone from public.calendar_members cm
                     join public.availability_schedules s on s.client_id = cm.client_id and s.id = cm.schedule_id
                     where cm.client_id = new.client_id and cm.calendar_id = new.calendar_id and cm.user_id = r.user_id),
                    k.timezone)
    into v_tz from public.clients k where k.id = new.client_id;
    v_when := to_char(new.starts_at at time zone v_tz, 'Dy Mon FMDD, FMHH12:MI AM');
    perform public.notification_add(new.client_id, r.user_id,
      case v_kind when 'booked' then format('New booking: %s, %s, %s', new.title, v_who, v_when)
                  when 'again' then format('Appointment booked again: %s, %s, %s', new.title, v_who, v_when)
                  when 'moved' then format('Appointment moved: %s, %s, now %s', new.title, v_who, v_when)
                  when 'confirmed' then format('Confirmed by the customer: %s, %s, %s', new.title, v_who, v_when)
                  when 'no_show' then format('Marked no-show: %s, %s, %s', new.title, v_who, v_when)
                  else format('Appointment cancelled: %s, %s, %s', new.title, v_who, v_when) end,
      '/clients/' || new.client_id || '/contacts/' || new.contact_id,
      'appointment:' || new.id || ':' || v_kind || ':' || r.user_id || ':' || (extract(epoch from clock_timestamp()) * 1000000)::bigint);
    if tg_op = 'UPDATE' or new.status in ('booked', 'confirmed') then
      insert into private.staff_alert_jobs (client_id, appointment_id, user_id, channel, kind, assignee, starts_at, zone)
      select new.client_id, new.id, r.user_id, ch.channel, v_kind, r.assignee, new.starts_at, v_tz
      from (values ('email'), ('sms')) ch (channel)
      where v_pref = any (private.alert_kinds(r.user_id, ch.channel))
        and (ch.channel = 'email' or private.staff_cell(r.user_id) is not null);
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function private.appointment_alerts() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 4. the pay link and the payment

-- The booking's pay link, kept once (service role, the pay page): a payment-link invoice for the deposit, marked a deposit and naming its
-- booking (booking_appointment_id), on the booking's contact and deal. Its url; the link kept first when there is one; null when the booking
-- takes no payment now (paid, released, cancelled).
create function public.booking_pay_keep(p_client_id bigint, p_appointment_id bigint, p_provider text, p_provider_invoice_id text, p_url text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  b public.booking_payments;
  a public.appointments;
  v_id bigint;
begin
  if p_provider is null or p_provider not in ('stripe', 'authorize_net') or coalesce(char_length(p_provider_invoice_id), 0) not between 1 and 255
     or coalesce(p_url, '') !~ '^https://' or char_length(p_url) > 2048 then
    raise exception 'a pay link' using errcode = '22023';
  end if;
  select * into b from public.booking_payments x where x.client_id = p_client_id and x.appointment_id = p_appointment_id for update;
  if not found or b.state <> 'pending' then
    return null;
  end if;
  if b.invoice_id is not null then
    return (select i.hosted_url from public.invoices i where i.id = b.invoice_id);
  end if;
  select * into a from public.appointments x where x.id = p_appointment_id;
  insert into public.invoices (client_id, contact_id, opportunity_id, provider, provider_invoice_id, kind, status, total_cents, description, hosted_url,
                               deposit, booking_appointment_id)
  values (p_client_id, a.contact_id, a.opportunity_id, p_provider, p_provider_invoice_id, 'payment_link', 'open', b.deposit_cents,
          left('Deposit for ' || a.title, 200), p_url, true, p_appointment_id)
  on conflict (client_id, provider, provider_invoice_id) do nothing
  returning id into v_id;
  if v_id is null then
    select i.id into v_id from public.invoices i
    where i.client_id = p_client_id and i.provider = p_provider and i.provider_invoice_id = p_provider_invoice_id and i.booking_appointment_id = p_appointment_id;
    if v_id is null then
      raise exception 'a pay link' using errcode = '22023'; -- another invoice's link: never this booking's
    end if;
  end if;
  update public.booking_payments x set invoice_id = v_id where x.appointment_id = p_appointment_id;
  return p_url;
end;
$$;
revoke execute on function public.booking_pay_keep(bigint, bigint, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_pay_keep(bigint, bigint, text, text, text) to service_role;

-- A counted payment on a booking's pay link (payment_effects, inside the payment's own transaction; the appointment locked first, then the
-- invoice, as a cancel locks them): once the deposit is in, Pending payment is confirmed; a payment after the hold ran out re-books it while
-- its time is ahead and free (the person's lock, as appointment_status_set does), else it is to be refunded; on a booking cancelled before
-- it was paid, always refunded. Every refund is per payment (private.booking_refunds): a second payment on a paid booking's link, a payment
-- on a link the booking no longer has, or on a booking that is gone, each goes back too, and the team is told.
create function private.booking_deposit_paid(p_client_id bigint, p_invoice_id bigint, p_payment_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_appt bigint;
  b public.booking_payments;
  a public.appointments;
  c public.calendars;
  v_paid bigint;
  v_inv public.invoices;
  v_reason text;
begin
  select i.booking_appointment_id into v_appt from public.invoices i where i.client_id = p_client_id and i.id = p_invoice_id;
  if v_appt is null then
    return;
  end if;
  select * into a from public.appointments x where x.client_id = p_client_id and x.id = v_appt for update; -- the appointment first (M1)
  select * into b from public.booking_payments x where x.client_id = p_client_id and x.appointment_id = v_appt for update;
  -- a payment on a link its booking no longer has (asked again after it was released) or whose booking is gone (its contact deleted):
  -- refunded, and the team told
  if not found or b.invoice_id is distinct from p_invoice_id then
    perform private.booking_refund_queue(p_client_id, v_appt, p_invoice_id, p_payment_id, case when b.appointment_id is null then 'cancelled' else 'late' end);
    perform private.booking_tell_team(p_client_id, v_appt, 'booking-old-link:' || coalesce(p_payment_id, 0),
                                      'A payment came in on an old deposit link. It is being refunded in full');
    return;
  end if;
  -- EN505 (5): a second payment on the link of a booking that keeps the first: refunded by itself (its own key), and the team told
  -- (RC1: told only when a refund was queued: a payment refunded already when it reaches us, by hand before our webhook, owes none)
  if b.state = 'paid' then
    if p_payment_id is not null then
      perform private.booking_refund_queue(p_client_id, v_appt, p_invoice_id, p_payment_id, 'extra');
      if exists (select 1 from private.booking_refunds r where r.payment_id = p_payment_id) then
        perform private.booking_tell_team(p_client_id, v_appt, 'booking-extra:' || p_payment_id,
                                          format('A second deposit payment for "%s" came in. It is being refunded in full', a.title));
      end if;
    end if;
    return;
  end if;
  -- a second payment on a booking whose deposit goes back: refunded too, and the team told; one with nothing to refund leaves it settled
  if b.state in ('refund_due', 'refunded') then
    perform private.booking_refund_queue(p_client_id, v_appt, p_invoice_id, p_payment_id, coalesce(b.refund_reason, 'cancelled'));
    update public.booking_payments x set state = 'refund_due' where x.appointment_id = v_appt and x.state = 'refunded';
    perform private.booking_refund_settled(p_client_id, v_appt);
    if p_payment_id is not null and exists (select 1 from private.booking_refunds r where r.payment_id = p_payment_id) then
      perform private.booking_tell_team(p_client_id, v_appt, 'booking-extra:' || p_payment_id,
                                        format('A second deposit payment for "%s" came in. It is being refunded in full', a.title));
    end if;
    return;
  end if;
  select coalesce(sum(x.amount_cents - x.refunded_cents), 0) into v_paid from public.payments x
  where x.client_id = p_client_id and x.invoice_id = p_invoice_id and x.status in ('succeeded', 'partially_refunded');
  if v_paid < b.deposit_cents then
    return;
  end if;
  if b.state = 'pending' then
    update public.booking_payments x set state = 'paid', paid_at = now(), hold_until = null where x.appointment_id = v_appt;
    if a.status = 'booked' then
      update public.appointments x set status = 'confirmed' where x.id = a.id;
    elsif a.status = 'completed' then
      perform private.booking_balance(v_appt); -- M8: paid after the visit was marked done
    end if;
    return;
  end if;
  -- late (released): booked again while its time is ahead and free, unless the booker has booked this calendar again since (I3: that
  -- booking stands, and this payment goes back)
  if b.state = 'expired' and a.starts_at > now() and a.assigned_user_id is not null and a.calendar_id is not null
     and not exists (select 1 from public.appointments x join public.booking_payments y on y.appointment_id = x.id
                     where x.client_id = a.client_id and x.calendar_id = a.calendar_id and x.contact_id = a.contact_id and x.id <> a.id
                       and x.id > a.id and x.status in ('booked', 'confirmed') and y.state in ('pending', 'paid')) then
    select * into c from public.calendars k where k.client_id = a.client_id and k.id = a.calendar_id;
    perform private.booking_locks(c, array[a.assigned_user_id], a.starts_at);
    if not private.appointment_taken(a.client_id, a.assigned_user_id, a.starts_at, a.ends_at - a.starts_at,
                                     make_interval(mins => coalesce(c.buffer_before_min, 0)), make_interval(mins => coalesce(c.buffer_after_min, 0)), a.id) then
      -- held again while the payment itself revives it, so its confirmation fires appointment.booked once, as a new booking (I2); not when
      -- the team booked it again meanwhile (that fired it already, Rm1)
      update public.booking_payments x set state = 'paid', paid_at = now(), held = (a.status = 'cancelled') where x.appointment_id = v_appt;
      update public.invoices i set status = 'paid', amount_paid_cents = v_paid, paid_at = now() where i.id = p_invoice_id and i.status = 'void'
      returning * into v_inv;
      if v_inv.id is not null then
        perform private.engine_emit(p_client_id, 'invoice.paid', 'invoice', v_inv.id, v_inv.contact_id,
                                    jsonb_build_object('match', jsonb_build_object('provider', v_inv.provider, 'kind', v_inv.kind)));
      end if;
      update public.appointments x set status = 'confirmed', cancel_reason = null where x.id = a.id;
      return;
    end if;
  end if;
  v_reason := case when b.state = 'expired' then 'late' else 'cancelled' end;
  update public.booking_payments x set state = 'refund_due', refund_reason = v_reason where x.appointment_id = v_appt;
  perform private.booking_refund_queue(p_client_id, v_appt, p_invoice_id, null, v_reason);
end;
$$;
revoke execute on function private.booking_deposit_paid(bigint, bigint, bigint) from public, anon, authenticated, service_role;

-- Re-created from its newest body (20261018184725_invoice_deposit.sql): the same, plus (R5d-1) a counted payment newly recorded on a
-- booking's pay link goes to private.booking_deposit_paid, inside the payment's transaction (a failure there is raised: the provider tries
-- the webhook again, so the payment is never recorded without its booking); its appointment is locked first (M1).
create or replace function private.payment_effects(p_payment_id bigint, p_old_status text, p_old_refunded bigint, p_actor uuid) returns void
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
  v_status_only boolean;
begin
  select * into p from public.payments x where x.id = p_payment_id;
  v_newly := p.status = any (v_counted) and (p_old_status is null or not p_old_status = any (v_counted));
  v_status_only := exists (select 1 from public.clients c where c.id = p.client_id and c.pack_key in ('funding', 'credit-repair'));
  -- R5d-1 fix round 1 (M1): a booking's deposit locks its appointment before its invoice, the order a cancel takes them in
  perform 1 from public.appointments a join public.invoices i on i.client_id = a.client_id and i.booking_appointment_id = a.id
  where i.client_id = p.client_id and i.id = p.invoice_id for update of a;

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

  -- R5d-1: a booking's deposit (confirmed, re-booked, or to be refunded)
  if v_newly and v_inv.booking_appointment_id is not null then
    perform private.booking_deposit_paid(p.client_id, p.invoice_id, p.id);
  end if;

  -- the funding fee line this invoice bills (Task 34a, #2): paid with the invoice
  if v_became_paid and p.status = any (v_counted) then
    begin
      update public.deal_fees f
      set status = 'paid', paid_cents = v_paid,
          paid_on = (now() at time zone (select c.timezone from public.clients c where c.id = p.client_id))::date
      where f.client_id = p.client_id and f.invoice_id = v_inv.id and f.status = 'invoiced';
    exception when others then
      raise warning 'payment_effects: the fee line of invoice % was not marked paid (%)', v_inv.id, sqlstate;
    end;
  end if;

  -- Task 101: a deposit paid is no job done: its deal stays where it is
  if v_became_paid and p.status = any (v_counted) and v_inv.opportunity_id is not null and not v_inv.deposit then
    select * into v_deal from public.opportunities o where o.client_id = p.client_id and o.id = v_inv.opportunity_id for update;
    if v_deal.status = 'open'
       and not exists (select 1 from public.pipelines pl where pl.id = v_deal.pipeline_id and pl.key in ('business_funding', 'personal_funding')) then
      select s.id into v_won from public.pipeline_stages s where s.pipeline_id = v_deal.pipeline_id and s.kind = 'won' order by s.position, s.id limit 1;
      if v_won is not null then
        begin
          update public.opportunities o
          set stage_id = v_won, status = 'won', closed_at = now(),
              value_cents = case when v_status_only then o.value_cents
                                 else (select coalesce(sum(i.amount_paid_cents), 0) from public.invoices i
                                       where i.client_id = p.client_id and i.opportunity_id = v_deal.id and i.status = 'paid') end
          where o.id = v_deal.id;
          insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
          values (p.client_id, v_deal.contact_id, v_deal.id, 'stage_change',
                  jsonb_build_object('from_stage_id', v_deal.stage_id, 'to_stage_id', v_won), p_actor);
        exception when others then
          -- the payment stands and the deal stays where it was; the funding guard's refusal is expected, anything else is said
          if sqlstate <> 'CR024' then
            raise warning 'payment_effects: the deal % was not moved (%)', v_deal.id, sqlstate;
          end if;
        end;
      end if;
    end if;
  end if;

  if v_newly then
    if p.contact_id is not null or p.opportunity_id is not null then
      insert into public.activities (client_id, contact_id, opportunity_id, type, body, actor_user_id)
      values (p.client_id, p.contact_id, p.opportunity_id, 'system',
              jsonb_build_object('text', case when v_status_only then format('Payment received (%s)', private.provider_words(p.provider))
                                              else format('Payment received: %s (%s)', private.money_words(p.amount_cents), private.provider_words(p.provider)) end,
                                 'payment_id', p.id),
              p_actor);
    end if;
    if p.invoice_id is not null then
      update public.payments x
      -- EN227 + EN228 (Task 91): recovered only when that run sent a reminder about the invoice before the payment came in: a message of
      -- the run (out, sent, delivered or a demo client's recorded send) made more than 1 hour [A] after the invoice was sent (or made, when
      -- it was never sent: a payment link) and before the payment. The first "here is your invoice" text, sent at once, is not a reminder; a
      -- payment made on time, before any reminder, is not recovered.
      set recovered_by_enrollment_id = (select max(e.id) from public.enrollments e
                                        where e.client_id = p.client_id and e.subject_type = 'invoice' and e.subject_id = p.invoice_id and not e.test
                                          and exists (select 1 from public.messages m
                                                      where m.client_id = p.client_id and m.enrollment_id = e.id and m.direction = 'out'
                                                        and m.status in ('sent', 'delivered', 'demo')
                                                        and m.created_at > coalesce(v_inv.sent_at, v_inv.created_at) + interval '1 hour'
                                                        and m.created_at < coalesce(p.paid_at, p.created_at)))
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

-- ---------------------------------------------------------------- 5. what a booking's status does to its payment

-- After a paid booking's status changes: cancelled while Pending payment, its link is void (expired when the hold ran out, booking_holds_release;
-- void otherwise; a payment that came in meanwhile is refunded); cancelled once paid, refunded, whoever cancels (only a no-show keeps the
-- deposit) [A]; completed once paid, its balance invoiced once (booking_balance).
--
-- The balance of a paid booking whose visit is marked completed, once (balance_invoiced_at): the price less the deposit actually kept (its
-- payments now, paid less refunded, leaving out any being refunded; I4), as a draft the engine sends through the invoices path, while its
-- calendar's balance_invoice switch is on; nothing when nothing is left, never for a status-only client.
create function private.booking_balance(p_appointment_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  b public.booking_payments;
  a public.appointments;
  v_kept bigint;
  v_due bigint;
  v_inv bigint;
begin
  select * into b from public.booking_payments x where x.appointment_id = p_appointment_id for update;
  if not found or b.state <> 'paid' or b.balance_invoiced_at is not null then
    return;
  end if;
  select * into a from public.appointments x where x.id = p_appointment_id;
  if a.status <> 'completed'
     or not coalesce((select k.balance_invoice from public.calendars k where k.client_id = a.client_id and k.id = a.calendar_id), true)
     or exists (select 1 from public.clients k where k.id = a.client_id and k.pack_key in ('funding', 'credit-repair')) then
    return;
  end if;
  select coalesce(sum(x.amount_cents - x.refunded_cents), 0) into v_kept from public.payments x
  where x.client_id = b.client_id and x.invoice_id = b.invoice_id and x.status in ('succeeded', 'partially_refunded', 'refunded')
    and not exists (select 1 from private.booking_refunds r where r.payment_id = x.id);
  v_due := greatest(b.price_cents - v_kept, 0);
  update public.booking_payments x set balance_invoiced_at = now() where x.appointment_id = p_appointment_id;
  if v_due = 0 then
    return;
  end if;
  insert into public.invoices (client_id, contact_id, opportunity_id, provider, status, kind, lines, subtotal_cents, total_cents, description, due_on)
  select a.client_id, a.contact_id, a.opportunity_id, coalesce(s.default_provider, 'manual'), 'draft', 'invoice',
         jsonb_build_array(jsonb_build_object('description', left(a.title || ', the balance after the deposit', 200), 'quantity', 1,
                                              'unit_cents', v_due, 'taxable', false)),
         v_due, v_due, left('Balance for ' || a.title, 200), (now() at time zone k.timezone)::date + coalesce(s.invoice_due_days, 30)
  from public.clients k left join public.payment_settings s on s.client_id = k.id
  where k.id = a.client_id
  returning id into v_inv;
  update public.booking_payments x set balance_invoice_id = v_inv where x.appointment_id = p_appointment_id;
  insert into private.invoice_send_queue (invoice_id, client_id) values (v_inv, a.client_id);
  perform private.engine_emit(a.client_id, 'invoice.created', 'invoice', v_inv, a.contact_id, '{"match": {"kind": "invoice"}}'::jsonb);
end;
$$;
revoke execute on function private.booking_balance(bigint) from public, anon, authenticated, service_role;

create function private.booking_payment_status() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  b public.booking_payments;
begin
  select * into b from public.booking_payments x where x.appointment_id = new.id for update;
  if not found then
    return null;
  end if;
  if new.status = 'cancelled' and b.state = 'pending' then
    update public.booking_payments x
    set state = case when coalesce(current_setting('trifecta.booking_expire', true), '') = 'on' then 'expired' else 'void' end, hold_until = null
    where x.appointment_id = new.id;
    if b.invoice_id is not null and not public.invoice_void(new.client_id, b.invoice_id, null)
       and exists (select 1 from public.invoices i where i.id = b.invoice_id and i.status in ('paid', 'partially_paid')) then
      update public.booking_payments x set state = 'refund_due', refund_reason = 'cancelled' where x.appointment_id = new.id;
      perform private.booking_refund_queue(new.client_id, new.id, b.invoice_id, null, 'cancelled');
      perform private.booking_refund_settled(new.client_id, new.id);
    end if;
  elsif new.status = 'cancelled' and b.state = 'paid' then
    -- EN505 (1), fix round 2 (RI2): every cancel of a paid booking refunds (the team's, the booker's own link, the business's Google
    -- Calendar); only a missed visit keeps the deposit (No-show). A payment refunded by hand already leaves nothing to queue: settled now (Rm2)
    update public.booking_payments x set state = 'refund_due', refund_reason = 'cancelled' where x.appointment_id = new.id;
    perform private.booking_refund_queue(new.client_id, new.id, b.invoice_id, null, 'cancelled');
    perform private.booking_refund_settled(new.client_id, new.id);
  elsif new.status = 'completed' and b.state = 'paid' then
    perform private.booking_balance(new.id);
  end if;
  return null;
end;
$$;
revoke execute on function private.booking_payment_status() from public, anon, authenticated, service_role;
create trigger booking_payment_status after update of status on public.appointments
  for each row when (old.status is distinct from new.status and new.status in ('cancelled', 'completed'))
  execute function private.booking_payment_status();

-- ---------------------------------------------------------------- 6. the engine's tick: holds that ran out, refunds

-- Holds past their time (service role, the tick), at most p_limit: each booking still Pending payment is cancelled ("Payment not received";
-- nothing fires, nobody is told) and its link voided here; a hold whose payment is in already (a payment that did not confirm it) is
-- confirmed instead; one the team confirmed meanwhile keeps its booking. Each hold is its own sub-transaction (M7). Then it answers the
-- Stripe links of bookings released or cancelled unpaid, at most p_limit, to turn off there, until Stripe confirms (booking_link_off; M3).
-- A link left on is only a payment the late rule handles.
create function public.booking_holds_release(p_limit int) returns table (client_id bigint, appointment_id bigint, provider_invoice_id text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  r record;
  b public.booking_payments;
  v_status text;
  v_inv public.invoices;
begin
  for r in
    select x.appointment_id, x.invoice_id from public.booking_payments x
    where x.state = 'pending' and x.held and x.hold_until < now()
    order by x.hold_until limit greatest(coalesce(p_limit, 0), 0)
  loop
    -- M7: each hold on its own: one that fails waits for the next tick, and never stops the others
    begin
      -- M1: the appointment first, then the invoice, then the booking (the order a cancel and a payment take them in)
      select a.status into v_status from public.appointments a where a.id = r.appointment_id for update;
      v_inv := null;
      if r.invoice_id is not null then
        select * into v_inv from public.invoices i where i.id = r.invoice_id for no key update;
      end if;
      select * into b from public.booking_payments x where x.appointment_id = r.appointment_id for update;
      continue when b.state <> 'pending' or not b.held or b.hold_until >= now() or b.invoice_id is distinct from r.invoice_id;
      if v_inv.status = 'paid' then
        perform private.booking_deposit_paid(b.client_id, b.invoice_id, null);
        continue;
      end if;
      if v_status <> 'booked' then
        update public.booking_payments x set hold_until = null where x.appointment_id = b.appointment_id;
        continue;
      end if;
      perform set_config('trifecta.booking_expire', 'on', true);
      update public.appointments a set status = 'cancelled', cancel_reason = 'Payment not received' where a.id = b.appointment_id;
      perform set_config('trifecta.booking_expire', '', true);
    exception when others then
      raise warning 'booking_holds_release: the hold of appointment % waits for the next tick (%)', r.appointment_id, sqlstate;
    end;
  end loop;
  -- an Authorize.net link is the app's own page, closed at once by its void invoice: nothing to turn off there
  update public.booking_payments x set link_off = true
  from public.invoices i
  where i.id = x.invoice_id and i.provider <> 'stripe' and x.state in ('expired', 'void') and not x.link_off;
  -- M3: a Stripe link is named until Stripe confirms it is off (booking_link_off), up to 5 tries [A]
  return query
  with due as materialized (
    select x.appointment_id from public.booking_payments x
    where x.state in ('expired', 'void') and x.invoice_id is not null and not x.link_off and x.link_tries < 5
    order by x.updated_at, x.appointment_id
    limit greatest(coalesce(p_limit, 0), 0)
    for update skip locked
  ), tried as (
    update public.booking_payments x set link_tries = x.link_tries + 1 from due where x.appointment_id = due.appointment_id
    returning x.client_id as cid, x.appointment_id as aid, x.invoice_id as iid
  )
  select t.cid, t.aid, i.provider_invoice_id from tried t join public.invoices i on i.id = t.iid
  where i.provider = 'stripe' and i.provider_invoice_id is not null;
end;
$$;
revoke execute on function public.booking_holds_release(int) from public, anon, authenticated, service_role;
grant execute on function public.booking_holds_release(int) to service_role;

-- Stripe confirmed the link is off (service role, the tick): the booking's link_off, for that link only.
create function public.booking_link_off(p_client_id bigint, p_appointment_id bigint, p_provider_invoice_id text) returns void
language sql security definer set search_path = ''
as $$
  update public.booking_payments x set link_off = true
  from public.invoices i
  where x.client_id = p_client_id and x.appointment_id = p_appointment_id and i.id = x.invoice_id and i.provider_invoice_id = p_provider_invoice_id;
$$;
revoke execute on function public.booking_link_off(bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_link_off(bigint, bigint, text) to service_role;

-- Refunds due (service role, the tick), at most p_limit, one per payment, each leased for 2 minutes and counted as a try: the payment to
-- refund (its provider, its id, what is left of it: 0 when it was refunded already). A refund stopped for good (code) is the team's.
create function public.booking_refunds_claim(p_limit int)
returns table (client_id bigint, appointment_id bigint, payment_id bigint, provider text, provider_payment_id text, cents bigint, reason text, tries int)
language sql security definer set search_path = ''
as $$
  with due as materialized (
    select r.payment_id from private.booking_refunds r
    where r.done_at is null and r.code is null and (r.lease_until is null or r.lease_until < now())
    order by r.created_at, r.payment_id
    limit greatest(coalesce(p_limit, 0), 0)
    for update skip locked
  ), leased as (
    update private.booking_refunds r set lease_until = now() + interval '2 minutes', tries = r.tries + 1
    from due where r.payment_id = due.payment_id
    returning r.client_id, r.appointment_id, r.payment_id, r.reason, r.tries
  )
  select l.client_id, l.appointment_id, l.payment_id, y.provider, y.provider_payment_id, greatest(y.amount_cents - y.refunded_cents, 0), l.reason, l.tries
  from leased l join public.payments y on y.id = l.payment_id;
$$;
revoke execute on function public.booking_refunds_claim(int) from public, anon, authenticated, service_role;
grant execute on function public.booking_refunds_claim(int) to service_role;

-- A claimed refund of one payment done (p_code null: the provider took it, or nothing was left; true the first time, so the booker is told
-- once; the booking says refunded once each of its refunds is done, M9: its link void), or stopped (p_code: the team is told to refund it
-- themselves, once).
create function public.booking_refund_done(p_client_id bigint, p_payment_id bigint, p_code text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r private.booking_refunds;
begin
  if p_code is null then
    update private.booking_refunds x set done_at = now(), lease_until = null
    where x.client_id = p_client_id and x.payment_id = p_payment_id and x.done_at is null and x.code is null
    returning * into r;
    if not found then
      return false;
    end if;
    -- the booking's deposit is back once each refund of it is done (an extra payment's refund leaves a paid booking as it is), its link
    -- void (M9)
    perform private.booking_refund_settled(p_client_id, r.appointment_id);
    return true;
  end if;
  update private.booking_refunds x set code = left(p_code, 64), lease_until = null
  where x.client_id = p_client_id and x.payment_id = p_payment_id and x.done_at is null and x.code is null
  returning * into r;
  if not found then
    return false;
  end if;
  update public.booking_payments x set refund_code = left(p_code, 64)
  where x.client_id = p_client_id and x.appointment_id = r.appointment_id and x.refund_code is null;
  perform private.booking_tell_team(p_client_id, r.appointment_id, 'booking-refund:' || p_payment_id,
                                    format('A deposit payment for "%s" was not refunded. Refund it in your payment provider',
                                           coalesce((select a.title from public.appointments a where a.client_id = p_client_id and a.id = r.appointment_id), 'a booking')));
  return false;
end;
$$;
revoke execute on function public.booking_refund_done(bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.booking_refund_done(bigint, bigint, text) to service_role;

-- ---------------------------------------------------------------- 7. the pay page and the team's ask

-- What the pay page shows (service role; the page's signed link names the client and the booking): the state (pending past its hold reads
-- expired), the amounts, the time, the business, the kept link, the link's round (its idempotency key's part: a deposit asked afresh makes a
-- new link), and the calendar's link to book again. Another client's booking: null.
create function public.booking_pay_view(p_client_id bigint, p_appointment_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'state', case when b.state = 'pending' and b.hold_until < now() then 'expired' else b.state end,
    'price_cents', b.price_cents, 'deposit_cents', b.deposit_cents, 'balance_cents', b.balance_cents, 'hold_until', b.hold_until,
    'refund_reason', b.refund_reason, 'title', a.title, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'status', a.status,
    'timezone', coalesce(a.timezone, c.timezone), 'business', c.name,
    'phone', (select l.phone from public.locations l where l.client_id = c.id order by l.id limit 1),
    'logo_url', (select p.logo_url from public.payment_settings p where p.client_id = c.id and p.logo_url ~ '^https://\S+$'),
    'change_hours', coalesce(k.change_hours, 24), 'contact_id', a.contact_id, 'round', (extract(epoch from b.created_at) * 1000)::bigint,
    'url', (select i.hosted_url from public.invoices i where i.id = b.invoice_id and i.status = 'open'),
    'book_again', case when private.booking_page_open(k) then '/b/' || c.booking_slug || '/' || k.slug end)
  from public.booking_payments b
  join public.appointments a on a.id = b.appointment_id
  join public.clients c on c.id = b.client_id
  left join public.calendars k on k.client_id = a.client_id and k.id = a.calendar_id
  where b.client_id = p_client_id and b.appointment_id = p_appointment_id and c.deleted_at is null;
$$;
revoke execute on function public.booking_pay_view(bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.booking_pay_view(bigint, bigint) to service_role;

-- Book from the record (members who may change the booking): its deposit, Pending payment with no hold (never released by itself, its
-- events as usual), so its pay link can be sent. Once: asked again, nothing changes, unless its last hold ended unpaid (released or voided):
-- then it is asked afresh (I2). BK030: its service takes no deposit; BK028: no provider.
create function public.booking_deposit_ask(p_appointment_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.appointments := private.appointment_for_change(p_appointment_id);
  b public.booking_payments;
  v_deposit bigint;
  v_price bigint;
begin
  select * into b from public.booking_payments x where x.appointment_id = v.id for update;
  if found and b.state not in ('expired', 'void') then
    return;
  end if;
  if v.starts_at <= now() then
    raise exception 'appointment not found' using errcode = 'BK006';
  end if;
  v_deposit := private.booking_deposit_of(v.client_id, v.service_id);
  if v_deposit <= 0 then
    raise exception 'this service takes no deposit' using errcode = 'BK030';
  end if;
  if private.booking_pay_provider(v.client_id) is null then
    raise exception 'no provider takes deposits' using errcode = 'BK028';
  end if;
  select s.price_cents into v_price from public.services s where s.client_id = v.client_id and s.id = v.service_id;
  if b.appointment_id is not null then
    -- I2: a hold that ended unpaid is asked afresh: a new round (a new link; a payment on the old one is refunded)
    update public.booking_payments x
    set price_cents = v_price, deposit_cents = v_deposit, state = 'pending', held = false, hold_until = null, invoice_id = null, link_off = false,
        link_tries = 0, refund_reason = null, refund_code = null, paid_at = null, created_at = now()
    where x.appointment_id = v.id;
  else
    insert into public.booking_payments (appointment_id, client_id, price_cents, deposit_cents, state) values (v.id, v.client_id, v_price, v_deposit, 'pending');
  end if;
end;
$$;
revoke execute on function public.booking_deposit_ask(bigint) from public, anon, authenticated, service_role;
grant execute on function public.booking_deposit_ask(bigint) to authenticated;

-- ---------------------------------------------------------------- 8. an invoice the engine could not send

-- Re-created from its newest body (20261015112612_payment_schedules.sql): the same, except the owners' words name a repeating invoice as one
-- and any other (R5d-1: a booking's balance) as an invoice.
create or replace function public.invoice_send_done(p_client_id bigint, p_invoice_id bigint, p_failed boolean, p_retry_at timestamptz default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  i public.invoices;
  v_user uuid;
begin
  if p_retry_at is not null then
    update private.invoice_send_queue q set lease_until = p_retry_at, tries = 0 where q.client_id = p_client_id and q.invoice_id = p_invoice_id;
    return;
  end if;
  delete from private.invoice_send_queue q where q.client_id = p_client_id and q.invoice_id = p_invoice_id;
  if p_failed then
    select * into i from public.invoices x where x.client_id = p_client_id and x.id = p_invoice_id;
    for v_user in select u from public.engine_owners_and_admins(p_client_id) u loop
      perform public.notification_add(p_client_id, v_user,
                                       format('%s %s was not sent. Open it to send it yourself', case when i.recurring_invoice_id is not null then 'Repeating invoice' else 'Invoice' end, i.number),
                                       case when i.contact_id is null then format('/clients/%s/invoices', p_client_id) else format('/clients/%s/contacts/%s', p_client_id, i.contact_id) end,
                                       'invoice-not-sent:' || p_invoice_id || ':' || v_user);
    end loop;
  end if;
end;
$$;
revoke execute on function public.invoice_send_done(bigint, bigint, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.invoice_send_done(bigint, bigint, boolean, timestamptz) to service_role;

-- ---------------------------------------------------------------- 9. the pay page's link part

-- /b/pay/<token> is the pay page, so "pay" joins the kept link parts (a client already named so moves to "pay-<id>").
update public.clients set booking_slug = 'pay-' || id where booking_slug = 'pay';
alter table public.clients drop constraint clients_booking_slug_check;
alter table public.clients
  add constraint clients_booking_slug_check check (booking_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(booking_slug) <= 60
                                                   and booking_slug not in ('t', 'confirm', 'cancel', 'reschedule', 'pay'));

-- As in 20261025001057_booking_after.sql, with "pay" kept too.
create or replace function private.client_booking_slug() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v text;
  v_base text;
  v_n int := 0;
  v_member boolean := coalesce(current_setting('role', true), '') in ('authenticated', 'anon');
begin
  if tg_op = 'UPDATE' then
    if v_member then
      new.booking_slug := old.booking_slug;
    end if;
    return new;
  end if;
  if v_member or coalesce(new.booking_slug, '') = '' then
    v_base := private.booking_slug_of(new.name);
    perform pg_advisory_xact_lock(hashtextextended('client_booking_slug', 0));
    v := v_base;
    while v in ('t', 'confirm', 'cancel', 'reschedule', 'pay') or exists (select 1 from public.clients c where c.booking_slug = v) loop
      v_n := v_n + 1;
      v := left(v_base, 30) || '-' || new.id || case when v_n > 1 then '-' || v_n else '' end;
    end loop;
    new.booking_slug := v;
  end if;
  return new;
end;
$$;
revoke execute on function private.client_booking_slug() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 10. a booking's own emails are system emails (EN503 step, EN505 (6))

-- Re-created from its newest body (20261030180200_health_privacy.sql, R6f-3): the same, plus the booking source. A booking's own lifecycle
-- email (the refund email, every reason; the deposit link from Book from the record, a member's Ask included) is a system email, which the
-- send gate lets reach a prospect (C249), for the contact's own appointment that holds a deposit only (22023 otherwise); server code
-- writes it, never a workflow step (engine_begin) or Auto-pilot.
create or replace function public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_assist text := p_send ->> 'ai_assist';
  v_request uuid;
  v_user uuid;
  v_phone text;
  v_email text;
  v_gate jsonb;
  v_found public.messages;
  v_message bigint;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_parts text[];
  v_booking text;
  v_system boolean;
  v_lifecycle boolean;
begin
  if p_send is null or jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
     or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'outreach') or p_send ->> 'body' is null
     or p_send ->> 'request_id' is null then
    raise exception 'p_send is not a customer message with a request id' using errcode = '22023';
  end if;
  -- Task R6c-1: outreach is email only
  if v_purpose = 'outreach' and v_channel <> 'email' then
    raise exception 'Outreach is sent by email only.' using errcode = '22023';
  end if;
  -- fix round 1 (EN454 M5): an outreach email never goes as send anyway
  if v_purpose = 'outreach' and coalesce((p_send ->> 'send_anyway')::boolean, false) then
    raise exception 'Outreach never goes as send anyway.' using errcode = '22023';
  end if;
  -- Task R4c-2: only Auto-pilot's own send (no member) is marked here, with what it used
  if v_assist is not null and (v_assist <> 'auto' or p_send ->> 'user_id' is not null or coalesce(jsonb_typeof(p_send -> 'ai_sources'), '') <> 'object'
                               or coalesce(p_send ->> 'reply_to', '') !~ '^[0-9]{1,18}$') then
    raise exception 'only Auto-pilot''s own send is marked as it begins, with what it used and the text it answers' using errcode = '22023';
  end if;
  v_request := (p_send ->> 'request_id')::uuid;
  v_user := (p_send ->> 'user_id')::uuid;
  -- R6f-3 fix round (EN503): the engine's own invoice send (src/lib/payments/send.ts, server code) is a system email, which the send gate
  -- lets reach a prospect (C249); never Auto-pilot's (a person's own email to a prospect is refused below, before the gate)
  -- R5d-1 (EN505 (6)): so is a booking's own lifecycle email (its refund; its deposit link, a member's Ask included), from server code
  -- only (booking/pay.ts, actions/calendars.ts), and only for the contact's own appointment that holds a deposit; never Auto-pilot's
  v_lifecycle := coalesce(p_send ->> 'system' = 'booking', false) and v_assist is null;
  if v_lifecycle and not (coalesce(p_send ->> 'appointment_id', '') ~ '^[1-9][0-9]{0,17}$'
                          and exists (select 1 from public.appointments a join public.booking_payments b on b.appointment_id = a.id
                                      where a.client_id = p_client_id and a.id = (p_send ->> 'appointment_id')::bigint and a.contact_id = p_contact_id)) then
    raise exception 'a booking email names the contact''s own booking that holds a deposit' using errcode = '22023';
  end if;
  v_system := (coalesce(p_send ->> 'system' = 'invoice', false) and v_assist is null) or v_lifecycle;
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'The client was not found' using errcode = '23503';
  end if;
  if v_user is not null and p_client_id not in (select private.client_ids_of(v_user)) then
    raise exception 'That person does not work on this client.' using errcode = 'EN001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('send:' || p_contact_id, 0));
  select * into v_found from public.messages m where m.client_id = p_client_id and m.request_id = v_request;
  if found then
    return jsonb_build_object('existing', v_found.status, 'message_id', v_found.id);
  end if;
  -- locked for share to the end of this call: the address the gate checks is the one returned
  select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id for share;
  if not found then
    raise exception 'The contact was not found' using errcode = '23503';
  end if;
  -- Task R6d-2 (R6d-1 concern 5): a person's own email to a prospect of Trifecta's own account who has booked no call goes only as the
  -- answer on Replies, from the outreach mailbox and through its gate
  -- R5d-1 (EN505 (6)): a booking's own deposit link a member asks for is its lifecycle, not a person's own email: it goes through the gate
  if v_user is not null and v_channel = 'email' and v_purpose <> 'outreach' and not v_lifecycle and private.outreach_answered_only(p_client_id, p_contact_id) then
    raise exception 'This prospect is answered from Prospecting, Replies.' using errcode = 'OB053';
  end if;
  -- Task R6c-1 (EN428 C4): an outreach email is the text of a passed check of this contact's lead, from a mailbox, with the footer
  if v_purpose = 'outreach' then
    if coalesce(p_send ->> 'check_id', '') ~ '^[1-9][0-9]{0,17}$' then
      select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_send ->> 'check_id')::bigint for share;
      select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    end if;
    -- fix round 1 (EN453, EN454 I1): approved by a person (approved_at; approved_by is set null when a login is removed)
    if v_check.id is null or not v_check.passed or v_check.approved_at is null or v_lead.contact_id is distinct from p_contact_id then
      raise exception 'Outreach needs a passed and approved check of this contact''s lead.' using errcode = 'OB010';
    end if;
    -- the footer is the body's last paragraph; the hash is of the subject, a blank line and the body above it. Task R6d-2: an answer may
    -- carry its one-time booking link as a paragraph of its own just above the footer (made when it is sent, so never checked or stored
    -- in the clear); the gate checks the link
    if v_check.kind = 'answer' then
      v_parts := regexp_match(p_send ->> 'body', '^(.*)\n\n(If it helps to talk it through, pick a time that suits you: (https?://[^[:space:]]+)\. The link works for one booking within 7 days\.)\n\n([^\n]*)$');
      if v_parts is not null then
        v_booking := v_parts[3];
        v_parts := array[v_parts[1], v_parts[4]];
      end if;
    end if;
    v_parts := coalesce(v_parts, regexp_match(p_send ->> 'body', '^(.*)\n\n([^\n]*)$'));
    if v_parts is null or v_check.content_sha256 is distinct from
         encode(sha256(convert_to((p_send ->> 'subject') || E'\n\n' || v_parts[1], 'UTF8')), 'hex') then
      raise exception 'Outreach is sent exactly as checked.' using errcode = 'OB010';
    end if;
    if coalesce(p_send ->> 'mailbox_id', '') !~ '^[1-9][0-9]{0,17}$' then
      raise exception 'Outreach is sent from a mailbox.' using errcode = 'OB010';
    end if;
    -- spec "Footer": "{Person}, {company_name}, {postal address}. This is a sales email from {company_name}. Why you got it: we looked at
    -- {site} on {date}. Not interested? Reply "stop" or use this link and we will not email you again: {link}." (R6c-3 checks its token)
    if v_parts[2] ~ '[[:cntrl:]]' or strpos(v_parts[2], ', ' || v_check.company_name || ', ') < 2
       or strpos(v_parts[2], '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ') = 0
       or v_parts[2] !~ '\. Not interested\? Reply "stop" or use this link and we will not email you again: https?://[^[:space:]]+\.$'
       -- fix round 1 (EN454 M1): the postal address, between the sender line and the sales sentence, is not blank (carry C217: R6c-3
       -- compares the whole footer, the postal address and the site and day included, and checks its words)
       or btrim(split_part(substr(v_parts[2], strpos(v_parts[2], ', ' || v_check.company_name || ', ') + char_length(v_check.company_name) + 4),
                           '. This is a sales email from ', 1)) = '' then
      raise exception 'Outreach ends with the footer.' using errcode = 'OB010';
    end if;
  end if;
  if v_assist = 'auto' and exists (select 1 from public.messages m
                                   where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out'
                                     and m.sent_by is not null and m.id > (p_send ->> 'reply_to')::bigint) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'STAFF_REPLIED');
  end if;
  -- Task R6c-3: the gate's outreach branch reads the outreach email (its check, mailbox, subject, footer and token, who pressed Send); Task
  -- R6d-2: an answer's Gmail thread and booking link
  v_gate := private.send_gate(p_client_id, p_contact_id, v_channel, v_purpose, null, p_send ->> 'kind', p_send ->> 'content_class',
                              coalesce((p_send ->> 'send_anyway')::boolean, false), now(),
                              case when v_purpose = 'outreach' then
                                jsonb_build_object('check_id', v_check.id, 'mailbox_id', (p_send ->> 'mailbox_id')::bigint, 'subject', p_send ->> 'subject',
                                                   'footer', v_parts[2], 'token', p_send ->> 'unsubscribe_token', 'user_id', v_user,
                                                   'extra', p_send ?| array['to', 'cc', 'bcc'], 'thread_id', p_send ->> 'thread_id', 'booking_link', v_booking)
                              when v_system then '{"system": true}'::jsonb
                              end);
  -- the gate checks a text's number (NO_PHONE); an email needs an address too
  if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
    v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    return jsonb_build_object('go', false) || v_gate;
  end if;
  -- Ruling EN363: Auto-pilot never takes the contact's last text of the day (send_gate's CAP_SMS count over 24 hours), so the person it hands
  -- over to can always reply ({go: false, reason: LAST_TEXT})
  if v_assist = 'auto' and v_channel = 'sms'
     and (select count(*) from public.messages m
          where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.channel = 'sms'
            and m.status = any (array['sending', 'sent', 'delivered', 'unknown', 'demo']) and m.created_at > now() - interval '24 hours') + 1
         >= (select s.sms_per_day from public.messaging_settings s where s.client_id = p_client_id) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'LAST_TEXT');
  end if;

  -- the redact_message trigger stores the masked copy (Task 5)
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body, request_id, sent_by,
                               ai_assist, ai_sources, check_id, content_sha256, mailbox_id, address_source)
  values (p_client_id, p_contact_id, v_channel, 'out', v_purpose, p_send ->> 'kind', 'sending', p_send ->> 'provider', p_send ->> 'subject',
          p_send ->> 'body', v_request, v_user, v_assist, case when v_assist is not null then p_send -> 'ai_sources' end,
          v_check.id, v_check.content_sha256, case when v_purpose = 'outreach' then (p_send ->> 'mailbox_id')::bigint end, v_lead.address_source)
  returning id into v_message;
  -- Task R6c-3: the message's unsubscribe link (its token's hash and the block hash of the address it goes to; never expires). The lead is
  -- contacted once the email went (fix round 1, EN457 M10: private.outreach_lead_contacted)
  if v_purpose = 'outreach' and coalesce(p_send ->> 'unsubscribe_token', '') ~ '^[A-Za-z0-9_-]{43}$' then
    insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
    values (sha256(convert_to(p_send ->> 'unsubscribe_token', 'UTF8')), p_client_id, v_message, private.email_hash(private.email_canonical(v_email)));
  end if;
  -- carry C216: a demo agency's outreach is recorded as a demo send, as every demo send is (message_finish's demo path: status demo, sent_at,
  -- the timeline line), and is never handed to a sender: no go and no address
  if v_purpose = 'outreach' and exists (select 1 from public.clients c join public.agencies g on g.id = c.agency_id where c.id = p_client_id and g.is_demo) then
    perform public.message_finish(p_client_id, v_message, 'sent', 'demo', null);
    return jsonb_build_object('go', false, 'decision', 'demo', 'message_id', v_message);
  end if;
  return jsonb_build_object('go', true, 'message_id', v_message, 'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false),
                            'to', to_jsonb(case when v_channel = 'sms' then v_phone else v_email end));
end;
$$;
revoke execute on function public.message_begin(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.message_begin(bigint, bigint, jsonb) to service_role;
