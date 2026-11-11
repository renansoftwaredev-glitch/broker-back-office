begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(186);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R5d-1 (D19): paid bookings and deposits. A service's deposit (none, a fixed amount, or a percent of its price) under the state's
-- cap; a paid booking held as Pending payment; paid: confirmed with the normal events; unpaid: released; never charged twice; a late
-- payment re-booked or refunded; the cancel rule; the balance invoice once after the visit; who reads and runs what.
-- Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1, S = staff of agency 1 on client A (on no calendar), O = owner of agency 2.
-- Client A (agency 1, Chicago) with a location, Stripe connected and its default, its deposits' state Texas (no cap); client C (agency 2).
-- Service rep on A: "Repair", $100.00, a 25% deposit. Calendar paid (personal, M, rep, 60 min every 60, notice 0, 365 days, change window
-- 24 hours); calendar free (the same, no service). mon is the Monday 7 to 13 days ahead.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'm@a.test', '{"full_name": "Maria Diaz"}'),
  ('22222222-2222-2222-2222-222222222222', 's@a.test', '{}'),
  ('33333333-3333-3333-3333-333333333333', 'o@c.test', '{}');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '22222222-2222-2222-2222-222222222222', 'staff'),
               ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/Chicago', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '22222222-2222-2222-2222-222222222222' from clients where name = 'A';
insert into locations (client_id, name, phone) select id, 'Main', '+13125550100' from clients where name = 'A';
insert into payment_settings (client_id, default_provider, deposit_state) select id, 'stripe', 'TX' from clients where name = 'A';
insert into connections (client_id, provider, status, account_ref) select id, 'stripe', 'connected', 'acct_paidbooking1' from clients where name = 'A';
insert into services (client_id, name, duration_min, price_cents, deposit_percent_bp) select id, 'Repair', 60, 10000, 2500 from clients where name = 'A';
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select id, '11111111-1111-1111-1111-111111111111', 'sm', 'America/Chicago' from clients where name = 'A';
insert into availability_rules (client_id, schedule_id, weekday, opens, closes)
  select s.client_id, s.id, d, '00:00', '24:00' from availability_schedules s, generate_series(0, 6) d;
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, service_id, confirm_new_bookers)
  select c.id, v.n, v.n, 'personal', '11111111-1111-1111-1111-111111111111', 60, 60, 0, 365, case when v.n = 'paid' then s.id end, v.n = 'paid'
  from clients c join services s on s.client_id = c.id cross join (values (1, 'paid'), (2, 'free')) v (o, n)
  where c.name = 'A' order by v.o;
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, s.owner_user_id, s.id from calendars k join availability_schedules s on s.client_id = k.client_id;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from calendars where slug = 'paid') as paid, (select id from calendars where slug = 'free') as free,
       (select id from services where name = 'Repair') as rep,
       current_date + 7 + (8 - extract(dow from current_date + 7)::int) % 7 as mon;
grant select on fx to authenticated, service_role;
create function pg_temp.at(p_hour int, p_days int default 0) returns timestamptz language sql as $$
  select ((select mon from fx) + p_days + make_time(p_hour, 0, 0)) at time zone 'America/Chicago' $$;
create function pg_temp.book(p_calendar bigint, p_at timestamptz, p_name text, p_phone text, p_email text) returns jsonb language sql as $$
  select public.booking_page_book(p_calendar, p_at, jsonb_build_object('name', p_name, 'phone', p_phone, 'email', p_email, 'reminders', false, 'offers', false),
                                  'America/New_York', '{}', decode(repeat('ab', 32), 'hex')) $$;
create function pg_temp.events(p_kind text, p_subject bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = p_kind and e.subject_type = 'appointment' and e.subject_id = p_subject $$;
-- a Stripe payment of the booking's invoice (as the webhook records it)
create function pg_temp.pay(p_appointment bigint, p_ref text, p_cents bigint default null) returns bigint language sql as $$
  select public.payment_record((select a from fx), jsonb_build_object('type', 'succeeded', 'provider', 'stripe', 'providerPaymentId', p_ref,
           'providerInvoiceId', (select i.provider_invoice_id from booking_payments b join invoices i on i.id = b.invoice_id where b.appointment_id = p_appointment),
           'amountCents', coalesce(p_cents, (select b.deposit_cents from booking_payments b where b.appointment_id = p_appointment)), 'method', 'card')) $$;
create function pg_temp.keep(p_appointment bigint, p_link text) returns text language sql as $$
  select public.booking_pay_keep((select a from fx), p_appointment, 'stripe', p_link, 'https://buy.stripe.com/test_' || p_link) $$;
create function pg_temp.state(p_appointment bigint) returns text language sql as $$
  select state from booking_payments where appointment_id = p_appointment $$;
grant execute on function pg_temp.at(int, int), pg_temp.book(bigint, timestamptz, text, text, text), pg_temp.events(text, bigint),
                          pg_temp.pay(bigint, text, bigint), pg_temp.keep(bigint, text), pg_temp.state(bigint) to service_role, authenticated;
grant usage on schema private to service_role; -- rolled back: the checks below read the engine's queue and the holds
grant select on private.automation_events, private.booking_confirms, private.invoice_send_queue, private.booking_refunds to service_role;
-- a Stripe payment of a named link (an old one too)
create function pg_temp.pay_link(p_link text, p_ref text) returns bigint language sql as $$
  select public.payment_record((select a from fx), jsonb_build_object('type', 'succeeded', 'provider', 'stripe', 'providerPaymentId', p_ref,
           'providerInvoiceId', p_link, 'amountCents', 2500, 'method', 'card')) $$;
grant execute on function pg_temp.pay_link(text, text) to service_role;
create function pg_temp.pid(p_ref text) returns bigint language sql as $$ select id from payments where provider_payment_id = p_ref $$;
grant execute on function pg_temp.pid(text) to service_role;

-- ---------------------------------------------------------------- 1. the deposit: a fixed amount or a percent, under the state's cap

select is(private.booking_deposit_cents(10000, null, 2500, 'TX'), 2500::bigint, 'a percent of the price, in a state with no cap');
select is(private.booking_deposit_cents(1, null, 5000, 'TX'), 1::bigint, 'with no cap the percent is rounded half up (half a cent is a cent)');
select is(private.booking_deposit_cents(10000, null, 5000, 'MD'), 3333::bigint, 'Maryland: at most one third, rounded down');
select is(private.booking_deposit_cents(10000, null, 5000, 'PA'), 3333::bigint, 'Pennsylvania: at most one third');
select is(private.booking_deposit_cents(10000, null, 5000, 'CA'), 1000::bigint, 'California: at most 10%');
select is(private.booking_deposit_cents(2000000, null, 5000, 'CA'), 100000::bigint, 'California: and never more than $1,000');
select is(private.booking_deposit_cents(10000, null, 5000, null), 1000::bigint, 'no state: the strictest cap (California''s)');
select is(private.booking_deposit_cents(10000, null, 500, 'CA'), 500::bigint, 'a percent under the cap is the percent');
select is(private.booking_deposit_cents(10000, 4000, null, 'TX'), 4000::bigint, 'a fixed deposit, in a state with no cap');
select is(private.booking_deposit_cents(10000, 4000, null, 'CA'), 1000::bigint, 'a fixed deposit is held under the cap too');
select is(private.booking_deposit_cents(10000, 4000, null, 'MD'), 3333::bigint, 'a fixed deposit under one third');
select is(private.booking_deposit_cents(10000, null, 10000, 'TX'), 10000::bigint, 'the full price (100%) where no cap applies');
select is(private.booking_deposit_cents(10000, null, null, 'TX'), 0::bigint, 'no deposit rule: nothing due now');
select is(private.booking_deposit_cents(null, 4000, null, 'TX'), 0::bigint, 'no price: nothing due now');
select is(private.booking_deposit_cents(999, null, 2500, 'TX'), 250::bigint, '25% of $9.99 is $2.50 (half up)');
select is(private.booking_deposit_cents(999, null, 2500, 'CA'), 99::bigint, 'under a cap the cents are rounded down: 10% of $9.99 is $0.99');
select is(private.booking_deposit_cents(5000, 2500, null, 'FL'), 2500::bigint, 'Florida sets no cap: the deposit as set');

select throws_ok($$insert into services (client_id, name, duration_min, price_cents, deposit_cents, deposit_percent_bp)
                   select a, 'Both', 30, 10000, 1000, 1000 from fx$$, '23514', null, 'one deposit rule: a fixed amount or a percent, never both');
select throws_ok($$insert into services (client_id, name, duration_min, price_cents, deposit_cents) select a, 'Over', 30, 10000, 10001 from fx$$,
                 '23514', null, 'a fixed deposit is never more than the price');
select throws_ok($$insert into services (client_id, name, duration_min, deposit_cents) select a, 'No price', 30, 1000 from fx$$,
                 '23514', null, 'a fixed deposit needs a price');

-- ---------------------------------------------------------------- 2. Settings: a deposit only with a provider that takes it

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is(public.booking_pay_ready((select a from fx)), true, 'Stripe connected and chosen: the client can take deposits');
select lives_ok($$select public.service_save((select a from fx), null, '{"name": "Tune-up", "duration_min": 30, "price_cents": 8000, "deposit_cents": 2000}')$$,
                'an owner saves a service with a fixed deposit');
select is((select deposit_cents from services where name = 'Tune-up'), 2000::bigint, 'the fixed deposit is kept');
reset role;
update payment_settings set deposit_state = null where client_id = (select a from fx);
set local role authenticated;
select throws_ok($$select public.service_save((select a from fx), null, '{"name": "Install", "duration_min": 30, "price_cents": 8000, "deposit_cents": 2000}')$$,
                 'BK031', null, 'a new deposit rule waits for the business''s state: its cap decides the deposit (EN505 (2))');
select lives_ok($$select public.service_save((select a from fx), (select id from services where name = 'Tune-up'),
                  '{"name": "Tune-up", "duration_min": 30, "price_cents": 8000, "deposit_cents": 2000}')$$,
                'a service keeps the rule it has while the state is unknown (a rename or a reorder never fails)');
reset role;
update payment_settings set deposit_state = 'TX' where client_id = (select a from fx);
set local role authenticated;
reset role;
update connections set status = 'invalid' where client_id = (select a from fx) and provider = 'stripe';
set local role authenticated;
select is(public.booking_pay_ready((select a from fx)), false, 'Stripe stopped: no deposits');
select throws_ok($$select public.service_save((select a from fx), null, '{"name": "Install", "duration_min": 30, "price_cents": 8000, "deposit_percent_bp": 1000}')$$,
                 'BK028', null, 'a new deposit rule needs a connected provider (Settings says why)');
select lives_ok($$select public.service_save((select a from fx), (select id from services where name = 'Tune-up'),
                  '{"name": "Tune-up", "duration_min": 45, "price_cents": 8000, "deposit_cents": 2000}')$$,
                'a service keeps the rule it has while the provider is away (a reorder or a rename never fails)');
select throws_ok($$select public.service_save((select a from fx), null, '{"name": "Free deposit", "duration_min": 30, "deposit_cents": 100}')$$,
                 'BK029', null, 'a deposit needs a price');
reset role;
set local role service_role;
select throws_ok($$select pg_temp.book((select paid from fx), pg_temp.at(8), 'Zed Off', '+13125550199', 'zed@example.test')$$, 'BK028', null,
                 'the page takes no booking of it while no provider takes the deposit');
reset role;
update connections set status = 'connected' where client_id = (select a from fx) and provider = 'stripe';
update payment_settings set default_provider = 'manual' where client_id = (select a from fx);
select is(private.booking_pay_provider((select a from fx)), null, 'Manual takes no deposit online');
insert into connections (client_id, provider, status) select a, 'square', 'connected' from fx;
update payment_settings set default_provider = 'square' where client_id = (select a from fx);
select is(private.booking_pay_provider((select a from fx)), null, 'nor a provider that is not built, even connected (Square)');
delete from connections where client_id = (select a from fx) and provider = 'square';
update payment_settings set default_provider = 'stripe' where client_id = (select a from fx);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies where name = 'agency-1';
insert into payment_settings (client_id, default_provider) select id, 'authorize_net' from clients where name = 'F';
insert into connections (client_id, provider, status) select id, 'authorize_net', 'connected' from clients where name = 'F';
select is(private.booking_pay_provider((select id from clients where name = 'F')), null, 'a status-only (funding) client takes no paid bookings');
select is(private.booking_pay_provider((select a from fx)), 'stripe', 'otherwise the client''s chosen, connected provider');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select is(public.booking_pay_ready((select a from fx)), false, 'another agency''s owner reads false (no oracle)');
reset role;

-- ---------------------------------------------------------------- 3. the page: amounts before paying; the hold

set local role service_role;
select is((select (v ->> 'deposit_cents')::bigint from booking_page_view((select booking_slug from clients where name = 'A'), 'paid') v), 2500::bigint,
          'the page shows the deposit due now');
select is((select (v ->> 'balance_cents')::bigint from booking_page_view((select booking_slug from clients where name = 'A'), 'paid') v), 7500::bigint,
          'and the balance after the visit');
select is((select (v ->> 'pay_ready')::boolean from booking_page_view((select booking_slug from clients where name = 'A'), 'paid') v), true, 'and that it can take it');
select is((select v ->> 'deposit_cents' from booking_page_view((select booking_slug from clients where name = 'A'), 'free') v), null, 'a calendar with no price asks for nothing');

create temp table r1 as select pg_temp.book((select paid from fx), pg_temp.at(9), 'Ana Ruiz', '+13125550101', 'ana@example.test') as j;
select is((select (j -> 'pay' ->> 'deposit_cents')::bigint from r1), 2500::bigint, 'a paid booking answers what is due now');
create temp table h as select (j ->> 'appointment_id')::bigint as id from r1;
grant select on h, r1 to service_role;
select is((select status from appointments where id = (select id from h)), 'booked', 'held as booked (its time is reserved)');
select is(pg_temp.state((select id from h)), 'pending', 'Pending payment');
select ok((select held and hold_until between now() + interval '29 minutes' and now() + interval '31 minutes' from booking_payments where appointment_id = (select id from h)),
          'held for 30 minutes');
select is((select (price_cents, deposit_cents, balance_cents)::text from booking_payments where appointment_id = (select id from h)), '(10000,2500,7500)',
          'the price, the deposit and the balance as they were when it was booked');
select is(pg_temp.events('appointment.booked', (select id from h)), 0::bigint, 'nothing fires while it waits for the payment (no confirmation, no reminders)');
select is((select count(*) from notifications where text like 'New booking%'), 0::bigint, 'and the team is not told yet');
select is((select count(*) from private.booking_confirms where appointment_id = (select id from h)), 0::bigint,
          'Confirm new bookers asks nothing of a paid booking: the payment confirms it');
select is((select count(*) from calendar_slots_service((select paid from fx), pg_temp.at(9), pg_temp.at(10), 'America/Chicago') s where s.starts_at = pg_temp.at(9)),
          0::bigint, 'the held time is not offered to anyone else');
select throws_ok($$select pg_temp.book((select paid from fx), pg_temp.at(9), 'Ben Ito', '+13125550102', 'ben@example.test')$$, 'BK001', null,
                 'a second booker of the held time is told it is taken');

-- ---------------------------------------------------------------- 4. one pay link per booking (EN230)

select is(pg_temp.keep((select id from h), 'plink_one'), 'https://buy.stripe.com/test_plink_one', 'the link is kept as the booking''s deposit');
select is((select (kind, status, total_cents, deposit, provider)::text from invoices i join booking_payments b on b.invoice_id = i.id where b.appointment_id = (select id from h)),
          '(payment_link,open,2500,t,stripe)', 'a payment link for the deposit, marked a deposit');
select is(pg_temp.keep((select id from h), 'plink_one'), 'https://buy.stripe.com/test_plink_one', 'the same link again: the same answer');
select is(pg_temp.keep((select id from h), 'plink_two'), 'https://buy.stripe.com/test_plink_one', 'another link: the kept one wins');
select is((select count(*) from invoices where client_id = (select a from fx) and kind = 'payment_link'), 1::bigint, 'one invoice for the booking');
select throws_ok($$select booking_pay_keep((select a from fx), (select id from h), 'stripe', 'plink_http', 'http://pay.example.test/x')$$, '22023', null,
                 'a pay link is https only');
select throws_ok($$select booking_pay_keep((select a from fx), (select id from h), 'square', 'sq_1', 'https://pay.example.test/x')$$, '22023', null,
                 'and only through a provider that is built (Stripe, Authorize.net)');

-- ---------------------------------------------------------------- 5. paid: confirmed, the normal flow; a webhook paid twice records once

create temp table p1 as select pg_temp.pay((select id from h), 'pi_paid_once') as id;
select is(pg_temp.state((select id from h)), 'paid', 'paid');
select is((select status from appointments where id = (select id from h)), 'confirmed', 'the booking is confirmed');
select is(pg_temp.events('appointment.booked', (select id from h)), 1::bigint, 'appointment.booked fires once (confirmations and reminders start)');
select is(pg_temp.events('appointment.confirmed', (select id from h)), 1::bigint, 'and appointment.confirmed');
select is((select count(*) from notifications where text like 'New booking: Repair%'), 1::bigint, 'the person is told of the new booking now');
select is((select status from invoices i join booking_payments b on b.invoice_id = i.id where b.appointment_id = (select id from h)), 'paid', 'the deposit is paid');
select is(pg_temp.pay((select id from h), 'pi_paid_once'), (select id from p1), 'the same payment again (a webhook delivered twice): the same row');
select is((select count(*) from payments where provider_payment_id = 'pi_paid_once'), 1::bigint, 'recorded once');
select is(pg_temp.events('appointment.booked', (select id from h)), 1::bigint, 'and nothing fires twice');
select is((select held from booking_payments where appointment_id = (select id from h)), false, 'the hold is over');
select is(pg_temp.keep((select id from h), 'plink_three'), null, 'a paid booking takes no new link');
select pg_temp.pay((select id from h), 'pi_paid_twice');
select is(pg_temp.state((select id from h)), 'paid', 'a second payment on a paid booking leaves it paid');
select is((select reason from private.booking_refunds where payment_id = pg_temp.pid('pi_paid_twice')), 'extra',
          'and that payment is refunded by itself, under its own key (EN505 (5))');
select is((select count(*) from private.booking_refunds where payment_id = pg_temp.pid('pi_paid_once')), 0::bigint, 'never the first');
-- RC1: a second payment whose first event is its own refund (the owner refunded it by hand before our webhook): nothing to refund, nobody told
reset role;
insert into payments (client_id, invoice_id, contact_id, provider, provider_payment_id, amount_cents, refunded_cents, status)
  select b.client_id, b.invoice_id, a.contact_id, 'stripe', 'pi_paid_hand', 2500, 2500, 'refunded'
  from booking_payments b join appointments a on a.id = b.appointment_id where b.appointment_id = (select id from h);
select private.payment_effects(pg_temp.pid('pi_paid_hand'), null, 0, null);
select is((select count(*) from private.notification_keys where engine_key like 'booking-extra:' || pg_temp.pid('pi_paid_hand') || ':%'), 0::bigint,
          'a second payment refunded already when it reaches us: nobody is told one is being refunded (RC1)');
set local role service_role;
select is((select count(*) from notifications where text like 'A second deposit payment for "Repair" came in. It is being refunded in full'), 1::bigint,
          'and the team is told');

-- ---------------------------------------------------------------- 6. unpaid: released after the hold

create temp table r2 as select (pg_temp.book((select paid from fx), pg_temp.at(11), 'Cy Moe', '+13125550103', 'cy@example.test') ->> 'appointment_id')::bigint as id;
create temp table r3 as select (pg_temp.book((select paid from fx), pg_temp.at(13), 'Di Lu', '+13125550104', 'di@example.test') ->> 'appointment_id')::bigint as id;
grant select on r2, r3 to service_role;
select pg_temp.keep((select id from r2), 'plink_cy');
reset role;
update booking_payments set hold_until = now() - interval '1 minute' where appointment_id = (select id from r2);
set local role service_role;
select is((select v ->> 'state' from booking_pay_view((select a from fx), (select id from r2)) v), 'expired',
          'past its hold, the page reads it as released before the tick does (no new link)');
select is((select array_agg(provider_invoice_id) from booking_holds_release(10)), array['plink_cy'], 'the hold that ran out is released, and its link named for turning off');
select is((select (status, cancel_reason)::text from appointments where id = (select id from r2)), '(cancelled,"Payment not received")', 'its booking is cancelled, in words');
select is(pg_temp.state((select id from r2)), 'expired', 'unpaid: expired');
select is((select status from invoices where provider_invoice_id = 'plink_cy'), 'void', 'its link is void');
select is((select v ->> 'url' from booking_pay_view((select a from fx), (select id from r2)) v), null, 'the page offers no link once it is released');
select is(pg_temp.events('appointment.cancelled', (select id from r2)), 0::bigint, 'nothing fires for a booking nobody was told of');
select is((select count(*) from notifications where text like 'Appointment cancelled%'), 0::bigint, 'nor is the team told');
select is(pg_temp.state((select id from r3)), 'pending', 'a hold still in time stays');
select is((select array_agg(provider_invoice_id) from booking_holds_release(10)), array['plink_cy'], 'its link is named again until Stripe confirms it is off (M3)');
select booking_link_off((select a from fx), (select id from r2), 'plink_cy');
select is((select count(*) from booking_holds_release(10)), 0::bigint, 'then a run releases and names nothing');
select is((select count(*) from calendar_slots_service((select paid from fx), pg_temp.at(11), pg_temp.at(12), 'America/Chicago') s where s.starts_at = pg_temp.at(11)),
          1::bigint, 'the released time is free again');

-- ---------------------------------------------------------------- 7. a late payment: re-booked while the time is free, else refunded

select pg_temp.pay((select id from r2), 'pi_late_free');
select is((select status from appointments where id = (select id from r2)), 'confirmed', 'paid late with the time still free: booked again and confirmed');
select is(pg_temp.state((select id from r2)), 'paid', 'and paid');
select is((select status from invoices where provider_invoice_id = 'plink_cy'), 'paid', 'its deposit is paid');
select is(pg_temp.events('appointment.booked', (select id from r2)), 1::bigint, 'the normal flow starts once');
select is((select count(*) from private.automation_events e where e.kind = 'appointment.booked' and e.subject_id = (select id from r2) and e.payload -> 'match' ? 'again'),
          0::bigint, 'as a new booking (it was never told of): its confirmation, not a "booked again"');

create temp table r4 as select (pg_temp.book((select paid from fx), pg_temp.at(15), 'Ed Po', '+13125550105', 'ed@example.test') ->> 'appointment_id')::bigint as id;
grant select on r4 to service_role;
select pg_temp.keep((select id from r4), 'plink_ed');
reset role;
update booking_payments set hold_until = now() - interval '1 minute' where appointment_id = (select id from r4);
set local role service_role;
select count(*) from booking_holds_release(10);
select booking_link_off((select a from fx), (select id from r4), 'plink_ed');
select pg_temp.book((select paid from fx), pg_temp.at(15), 'Fay Ng', '+13125550106', 'fay@example.test');
select pg_temp.pay((select id from r4), 'pi_late_taken');
select is((select status from appointments where id = (select id from r4)), 'cancelled', 'paid late after someone else took the time: it stays released');
select is((select (state, refund_reason)::text from booking_payments where appointment_id = (select id from r4)), '(refund_due,late)', 'the payment is to be refunded');
create temp table q as select * from booking_refunds_claim(10);
grant select on q to service_role;
select is((select (appointment_id, provider, provider_payment_id, cents)::text from q where appointment_id = (select id from r4)), format('(%s,stripe,pi_late_taken,2500)', (select id from r4)),
          'the refund names its payment and the whole amount');
select is((select count(*) from booking_refunds_claim(10)), 0::bigint, 'one claim at a time (a lease)');
select is(booking_refund_done((select a from fx), pg_temp.pid('pi_late_taken'), null), true, 'refunded');
select is(pg_temp.state((select id from r4)), 'refunded', 'the booking says so');
select is(booking_refund_done((select a from fx), pg_temp.pid('pi_late_taken'), null), false, 'refunded once (the booker is told once)');
select pg_temp.pay_link('plink_ed', 'pi_ed_again');
select is(pg_temp.state((select id from r4)), 'refund_due', 'a second payment on its link: due again, until that refund is done too');
select is(booking_refund_done((select a from fx), pg_temp.pid('pi_ed_again'), null), true, 'that refund done');
select is(pg_temp.state((select id from r4)), 'refunded', 'refunded again');
create temp table r9 as select (pg_temp.book((select paid from fx), pg_temp.at(20), 'Lia Ox', '+13125550112', 'lia@example.test') ->> 'appointment_id')::bigint as id;
grant select on r9 to service_role;
select pg_temp.keep((select id from r9), 'plink_lia');
reset role;
update booking_payments set hold_until = now() - interval '1 minute' where appointment_id = (select id from r9);
set local role service_role;
select count(*) from booking_holds_release(10);
select booking_link_off((select a from fx), (select id from r9), 'plink_lia');
reset role;
update appointments set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = (select id from r9);
set local role service_role;
select pg_temp.pay((select id from r9), 'pi_lia_late');
select is((select (state, refund_reason)::text from booking_payments where appointment_id = (select id from r9)), '(refund_due,late)',
          'paid late after its time had passed: refunded, never booked into the past');

-- ---------------------------------------------------------------- 8. a paid booking cancelled: always refunded (only a no-show keeps it)

select pg_temp.keep((select id from r3), 'plink_di');
select pg_temp.pay((select id from r3), 'pi_di_part', 1000);
select is(pg_temp.state((select id from r3)), 'pending', 'a payment short of the deposit confirms nothing');
select pg_temp.pay((select id from r3), 'pi_di');
select appointment_cancel((select id from r3), 'Cancelled by the customer');
select is((select (state, refund_reason)::text from booking_payments where appointment_id = (select id from r3)), '(refund_due,cancelled)',
          'cancelled more than 24 hours ahead: the deposit is refunded');
create temp table r5 as select (pg_temp.book((select paid from fx), now() + interval '20 hours' - (extract(minute from now()) * interval '1 minute')
                                            - (extract(second from now()) * interval '1 second') + interval '1 hour',
                                             'Gus Ho', '+13125550107', 'gus@example.test') ->> 'appointment_id')::bigint as id;
grant select on r5 to service_role;
select pg_temp.keep((select id from r5), 'plink_gus');
select pg_temp.pay((select id from r5), 'pi_gus');
select appointment_cancel((select id from r5), null);
select is((select (state, refund_reason)::text from booking_payments where appointment_id = (select id from r5)), '(refund_due,cancelled)',
          'cancelled inside 24 hours, not by the team: refunded too; only a no-show keeps the deposit (EN505 (1), RI2)');
create temp table r20 as select (pg_temp.book((select paid from fx), now() + interval '7 hours' - (extract(minute from now()) * interval '1 minute')
                                             - (extract(second from now()) * interval '1 second'),
                                             'Vic Sync', '+13125550122', 'vic@example.test') ->> 'appointment_id')::bigint as id;
grant select on r20 to service_role;
select pg_temp.keep((select id from r20), 'plink_vic');
select pg_temp.pay((select id from r20), 'pi_vic');
select engine_appointments_sync((select a from fx), jsonb_build_array(jsonb_build_object('appointment_id', (select id from r20), 'cancelled', true)), false);
select is((select (a.status, b.state, b.refund_reason)::text from appointments a join booking_payments b on b.appointment_id = a.id where a.id = (select id from r20)),
          '(cancelled,refund_due,cancelled)', 'cancelled from the business''s Google Calendar 5 to 7 hours ahead: refunded (RI2)');
select is((select reason from private.booking_refunds where payment_id = pg_temp.pid('pi_vic')), 'cancelled', 'its refund is queued');
create temp table r21 as select (pg_temp.book((select paid from fx), pg_temp.at(14, 3), 'Wes Hand', '+13125550123', 'wes@example.test') ->> 'appointment_id')::bigint as id;
grant select on r21 to service_role;
select pg_temp.keep((select id from r21), 'plink_wes');
select pg_temp.pay((select id from r21), 'pi_wes');
reset role;
update payments set refunded_cents = amount_cents, status = 'refunded' where provider_payment_id = 'pi_wes';
set local role service_role;
select appointment_cancel((select id from r21), null);
select is((select (b.state, i.status)::text from booking_payments b join invoices i on i.id = b.invoice_id where b.appointment_id = (select id from r21)), '(refunded,void)',
          'refunded by hand before it was cancelled: refunded at once, never "on its way" for good (Rm2)');
create temp table r6 as select (pg_temp.book((select paid from fx), pg_temp.at(17), 'Hal Ra', '+13125550108', 'hal@example.test') ->> 'appointment_id')::bigint as id;
grant select on r6 to service_role;
select pg_temp.keep((select id from r6), 'plink_hal');
select appointment_cancel((select id from r6), null);
select is(pg_temp.state((select id from r6)), 'void', 'a pending booking cancelled before it is paid: void');
select is((select status from invoices where provider_invoice_id = 'plink_hal'), 'void', 'and its link');
select is((select array_agg(provider_invoice_id) from booking_holds_release(10)), array['plink_hal'],
          'the Stripe link of a booking cancelled before it was paid is named for turning off too');
select is((select sum(x.n)::int from generate_series(1, 6) g cross join lateral (select count(*) as n from booking_holds_release(10 + g * 0)) x), 4,
          'named again on each tick until Stripe confirms, at most 5 tries [A] (M3)');
select pg_temp.pay((select id from r6), 'pi_hal_late');
select is(pg_temp.state((select id from r6)), 'refund_due', 'paid after it was cancelled: refunded, never booked again');
select is((select status from appointments where id = (select id from r6)), 'cancelled', 'it stays cancelled');
create temp table r8 as select (pg_temp.book((select paid from fx), pg_temp.at(18), 'Kai Wu', '+13125550111', 'kai@example.test') ->> 'appointment_id')::bigint as id;
grant select on r8 to service_role;
select booking_pay_keep((select a from fx), (select id from r8), 'authorize_net', 'TANETREF0001', 'https://app.example.test/pay/anet');
select appointment_cancel((select id from r8), null);
select is((select count(*) from booking_holds_release(10)), 0::bigint, 'an Authorize.net link is our own page, void at once: nothing to turn off there');
select is((select link_off from booking_payments where appointment_id = (select id from r8)), true, 'so it counts as off at once');
reset role;
update payments set refunded_cents = 1000, status = 'partially_refunded' where provider_payment_id = 'pi_lia_late';
update payments set refunded_cents = amount_cents, status = 'refunded' where provider_payment_id = 'pi_di';
set local role service_role;
create temp table q2 as select * from booking_refunds_claim(10);
grant select on q2 to service_role;
select ok(pg_temp.pid('pi_late_taken') not in (select payment_id from q2), 'a refund done is never claimed again');
select is((select cents from q2 where appointment_id = (select id from r9)), 1500::bigint, 'a refund takes what is left of the payment (the team refunded part of it already)');
select is((select cents from q2 where payment_id = pg_temp.pid('pi_di')), 0::bigint, 'a payment refunded already has nothing left: the tick records it done (M5)');
select is((select count(*) from q2 where appointment_id = (select id from r3)), 2::bigint, 'a booking with two payments on its link owes two refunds, each its own');
select is(booking_refund_done((select a from fx), pg_temp.pid('pi_di'), null), true, 'one of its two refunds done');
select is(pg_temp.state((select id from r3)), 'refund_due', 'it says refunded only once each refund of it is done');
select is(booking_refund_done((select a from fx), pg_temp.pid('pi_di_part'), null), true, 'the other done');
select is(pg_temp.state((select id from r3)), 'refunded', 'now refunded');
select ok((select id from r6) in (select appointment_id from q2), 'a refund due is claimed');
select is(booking_refund_done((select a from fx), pg_temp.pid('pi_hal_late'), 'STRIPE_REFUSED'), false, 'a refund the provider refused stops');
reset role;
update private.booking_refunds set lease_until = null where appointment_id = (select id from r6);
select is((select count(*) from notifications where text like 'A deposit payment for "Repair" was not refunded. Refund it in your payment provider'), 1::bigint,
          'the team is told to refund it themselves');
set local role service_role;
select ok((select id from r6) not in (select appointment_id from booking_refunds_claim(10)), 'and it is never claimed again');
create temp table r12 as select (pg_temp.book((select paid from fx), now() + interval '5 hours' - (extract(minute from now()) * interval '1 minute')
                                             - (extract(second from now()) * interval '1 second'),
                                             'Pia Ro', '+13125550116', 'pia@example.test') ->> 'appointment_id')::bigint as id;
grant select on r12 to service_role, authenticated;
select pg_temp.keep((select id from r12), 'plink_pia');
select pg_temp.pay((select id from r12), 'pi_pia');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select appointment_cancel((select id from r12), 'We are closed today');
set local role service_role;
select is((select (state, refund_reason)::text from booking_payments where appointment_id = (select id from r12)), '(refund_due,cancelled)',
          'the team''s cancel always refunds the deposit, inside the window too (EN505 (1))');
select is(booking_refund_done((select a from fx), pg_temp.pid('pi_pia'), null), true, 'its refund done');
select is((select (b.state, i.status)::text from booking_payments b join invoices i on i.id = b.invoice_id where b.appointment_id = (select id from r12)),
          '(refunded,void)', 'refunded, and its link reads void, never open again (M9)');
reset role;
update payments set refunded_cents = amount_cents, status = 'refunded' where provider_payment_id = 'pi_pia';
select private.payment_effects(pg_temp.pid('pi_pia'), 'succeeded', 0, null);
select is(pg_temp.state((select id from r12)), 'refunded',
          'its refund recorded by the provider''s webhook (a status change, not a new payment): it stays refunded (RI1)');
select is((select count(*) from private.notification_keys where engine_key like 'booking-extra:' || pg_temp.pid('pi_pia') || ':%'), 0::bigint, 'and nobody is told of a second payment');
insert into payments (client_id, invoice_id, contact_id, provider, provider_payment_id, amount_cents, refunded_cents, status)
  select b.client_id, b.invoice_id, a.contact_id, 'stripe', 'pi_pia_hand', 2500, 2500, 'refunded'
  from booking_payments b join appointments a on a.id = b.appointment_id where b.appointment_id = (select id from r12);
select private.payment_effects(pg_temp.pid('pi_pia_hand'), null, 0, null);
select is(pg_temp.state((select id from r12)), 'refunded', 'a second payment refunded already when it reaches us: the booking stays refunded (RC1)');
select is((select count(*) from private.notification_keys where engine_key like 'booking-extra:' || pg_temp.pid('pi_pia_hand') || ':%'), 0::bigint, 'and nobody is told one is being refunded');
set local role service_role;
create temp table r10 as select (pg_temp.book((select paid from fx), pg_temp.at(21), 'Mo Pak', '+13125550113', 'mo@example.test') ->> 'appointment_id')::bigint as id;
grant select on r10 to service_role;
reset role;
update appointments set status = 'confirmed' where id = (select id from r10);
update booking_payments set hold_until = now() - interval '1 minute' where appointment_id = (select id from r10);
set local role service_role;
select count(*) from booking_holds_release(10);
select is((select (a.status, b.state)::text from appointments a join booking_payments b on b.appointment_id = a.id where a.id = (select id from r10)),
          '(confirmed,pending)', 'a held booking the team confirmed meanwhile keeps its time (its deposit can still be paid)');
create temp table r11 as select (pg_temp.book((select paid from fx), pg_temp.at(22), 'Ola Fe', '+13125550115', 'ola@example.test') ->> 'appointment_id')::bigint as id;
grant select on r11 to service_role;
reset role;
update appointments set status = 'completed' where id = (select id from r11);
update booking_payments set hold_until = now() - interval '1 minute' where appointment_id = (select id from r11);
set local role service_role;
select count(*) from booking_holds_release(10);
select is((select (a.status, b.state, b.hold_until is null)::text from appointments a join booking_payments b on b.appointment_id = a.id where a.id = (select id from r11)),
          '(completed,pending,t)', 'one the team marked done meanwhile is never cancelled by the tick (its hold just ends)');

-- ---------------------------------------------------------------- 8b. a released hold booked again (I2), the booker who booked again (I3)

create temp table r13 as select (pg_temp.book((select paid from fx), pg_temp.at(10), 'Quin Le', '+13125550117', 'quin@example.test') ->> 'appointment_id')::bigint as id;
grant select on r13 to service_role, authenticated;
select pg_temp.keep((select id from r13), 'plink_quin');
reset role;
update booking_payments set hold_until = now() - interval '1 minute' where appointment_id = (select id from r13);
set local role service_role;
select count(*) from booking_holds_release(10);
select booking_link_off((select a from fx), (select id from r13), 'plink_quin');
select is((select (state, held)::text from booking_payments where appointment_id = (select id from r13)), '(expired,f)', 'a released hold holds nothing back any more (I2)');
reset role;
set local request.jwt.claims = '{}'; -- a change nobody signed in made (a sync), so its person is told
select appointment_status_set((select id from r13), 'booked');
select is(pg_temp.events('appointment.booked', (select id from r13)), 1::bigint, 'booked again by the team: appointment.booked fires (its confirmation and reminders)');
select is((select count(*) from notifications where text like 'Appointment booked again: Repair%'), 1::bigint, 'and its person is told');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select lives_ok($$select booking_deposit_ask((select id from r13))$$, 'the team asks for its deposit afresh');
reset role;
select is((select (state, invoice_id is null, link_off, held)::text from booking_payments where appointment_id = (select id from r13)), '(pending,t,f,f)',
          'Pending payment again, with a new link round');
set local role service_role;
select is(pg_temp.keep((select id from r13), 'plink_quin2'), 'https://buy.stripe.com/test_plink_quin2', 'its new link is kept, not the old one');
select pg_temp.pay_link('plink_quin', 'pi_quin_old');
select is((select reason from private.booking_refunds where payment_id = pg_temp.pid('pi_quin_old')), 'late', 'a payment on the old link is refunded');
select is(pg_temp.state((select id from r13)), 'pending', 'and the booking still waits for its new one');
select is((select count(*) from notifications where text = 'A payment came in on an old deposit link. It is being refunded in full'), 1::bigint, 'the team is told');

create temp table r14 as select (pg_temp.book((select paid from fx), pg_temp.at(12), 'Rae Two', '+13125550118', 'rae@example.test') ->> 'appointment_id')::bigint as id;
grant select on r14 to service_role;
select pg_temp.keep((select id from r14), 'plink_rae1');
reset role;
update booking_payments set hold_until = now() - interval '1 minute' where appointment_id = (select id from r14);
set local role service_role;
select count(*) from booking_holds_release(10);
select booking_link_off((select a from fx), (select id from r14), 'plink_rae1');
create temp table r15 as select (pg_temp.book((select paid from fx), pg_temp.at(14), 'Rae Two', '+13125550118', 'rae@example.test') ->> 'appointment_id')::bigint as id;
grant select on r15 to service_role;
select pg_temp.keep((select id from r15), 'plink_rae2');
select pg_temp.pay((select id from r15), 'pi_rae2');
select pg_temp.pay_link('plink_rae1', 'pi_rae1_late');
select is((select (a.status, b.state, b.refund_reason)::text from appointments a join booking_payments b on b.appointment_id = a.id where a.id = (select id from r14)),
          '(cancelled,refund_due,late)', 'the booker booked this calendar again meanwhile: the late payment is refunded, never a second booking (I3)');
select is((select (a.status, b.state)::text from appointments a join booking_payments b on b.appointment_id = a.id where a.id = (select id from r15)),
          '(confirmed,paid)', 'and the booking they made since stands, paid once');
reset role;
delete from contacts where id = (select contact_id from appointments where id = (select id from r14));
select is((select count(*) from booking_payments where appointment_id = (select id from r14)), 0::bigint, 'its contact deleted: the booking goes');
select is((select count(*) from private.booking_refunds where appointment_id = (select id from r14) and done_at is null), 1::bigint,
          'and the refund it owes stays due (M2)');
set local role service_role;
select ok((select id from r14) in (select appointment_id from booking_refunds_claim(10)), 'and is still made');

create temp table r16 as select (pg_temp.book((select paid from fx), pg_temp.at(16), 'Sam One', '+13125550119', 'sam@example.test') ->> 'appointment_id')::bigint as id;
create temp table r18 as select (pg_temp.book((select paid from fx), pg_temp.at(23), 'Tao Two', '+13125550120', 'tao@example.test') ->> 'appointment_id')::bigint as id;
grant select on r16, r18 to service_role;
reset role;
update booking_payments set hold_until = now() - interval '1 minute' where appointment_id in ((select id from r16), (select id from r18));
create function public.r5d1_boom() returns trigger language plpgsql as $f$
begin
  if new.id = (select id from r16) then
    raise exception 'boom';
  end if;
  return new;
end $f$;
create trigger r5d1_boom before update of status on appointments for each row execute function public.r5d1_boom();
set local role service_role;
select count(*) from booking_holds_release(10);
reset role;
drop trigger r5d1_boom on appointments;
drop function public.r5d1_boom();
select is((select array_agg(a.status order by a.id) from appointments a where a.id in ((select id from r16), (select id from r18))), array['booked', 'cancelled'],
          'a hold that fails waits for the next tick and never stops the others (M7)');
set local role service_role;

create temp table r19 as select (pg_temp.book((select paid from fx), pg_temp.at(10, 3), 'Xia Late', '+13125550124', 'xia@example.test') ->> 'appointment_id')::bigint as id;
grant select on r19 to service_role;
select pg_temp.keep((select id from r19), 'plink_xia');
reset role;
update booking_payments set hold_until = now() - interval '1 minute' where appointment_id = (select id from r19);
set local role service_role;
select count(*) from booking_holds_release(10);
select booking_link_off((select a from fx), (select id from r19), 'plink_xia');
reset role;
set local request.jwt.claims = '{}';
select appointment_status_set((select id from r19), 'booked');
set local role service_role;
select pg_temp.pay((select id from r19), 'pi_xia_late');
select is((select (a.status, b.state)::text from appointments a join booking_payments b on b.appointment_id = a.id where a.id = (select id from r19)),
          '(confirmed,paid)', 'booked again by the team, then its late payment came: paid and confirmed');
select is(pg_temp.events('appointment.booked', (select id from r19)), 1::bigint, 'appointment.booked once, never twice (Rm1)');
reset role;

-- ---------------------------------------------------------------- 9. the balance invoice, once, after the visit

reset role;
update appointments set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = (select id from h);
select appointment_status_set((select id from h), 'completed');
select is((select count(*) from invoices i join booking_payments b on b.balance_invoice_id = i.id where b.appointment_id = (select id from h)), 1::bigint,
          'completed: the balance is invoiced');
select is((select (i.kind, i.status, i.total_cents, i.deposit, i.lines -> 0 ->> 'unit_cents')::text from invoices i join booking_payments b on b.balance_invoice_id = i.id
           where b.appointment_id = (select id from h)), '(invoice,draft,7500,f,7500)', 'an invoice of the balance (price minus deposit)');
select is((select count(*) from private.invoice_send_queue q join booking_payments b on b.balance_invoice_id = q.invoice_id where b.appointment_id = (select id from h)),
          1::bigint, 'queued to go out through the invoices path');
select appointment_status_set((select id from h), 'booked');
select appointment_status_set((select id from h), 'completed');
select is((select count(*) from invoices where client_id = (select a from fx) and kind = 'invoice'), 1::bigint, 'marked completed again: still one balance invoice');
delete from private.invoice_send_queue q using booking_payments b where b.appointment_id = (select id from h) and q.invoice_id = b.balance_invoice_id;
delete from invoices i using booking_payments b where b.appointment_id = (select id from h) and i.id = b.balance_invoice_id;
select appointment_status_set((select id from h), 'booked');
select appointment_status_set((select id from h), 'completed');
select is((select count(*) from invoices where client_id = (select a from fx) and kind = 'invoice'), 0::bigint,
          'a balance invoice the team removed is not made again: the balance goes out once');
insert into services (client_id, name, duration_min, price_cents, deposit_percent_bp) select a, 'Full', 60, 5000, 10000 from fx;
update calendars set service_id = (select id from services where name = 'Full') where id = (select free from fx);
set local role service_role;
create temp table r7 as select (pg_temp.book((select free from fx), pg_temp.at(19), 'Ivy Ko', '+13125550109', 'ivy@example.test') ->> 'appointment_id')::bigint as id;
grant select on r7 to service_role;
select pg_temp.keep((select id from r7), 'plink_ivy');
select pg_temp.pay((select id from r7), 'pi_ivy');
reset role;
update appointments set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = (select id from r7);
select appointment_status_set((select id from r7), 'completed');
select is((select balance_invoice_id from booking_payments where appointment_id = (select id from r7)), null, 'paid in full at booking: no balance to invoice');
update payments set refunded_cents = 2500, status = 'refunded' where provider_payment_id = 'pi_late_free';
update appointments set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = (select id from r2);
select appointment_status_set((select id from r2), 'completed');
select is((select i.total_cents from invoices i join booking_payments b on b.balance_invoice_id = i.id where b.appointment_id = (select id from r2)), 10000::bigint,
          'a deposit the team refunded by hand: the balance is the whole price, the price less what was kept (I4)');
set local role service_role;
create temp table r17 as select (pg_temp.book((select paid from fx), pg_temp.at(9, 2), 'Uma Off', '+13125550121', 'uma@example.test') ->> 'appointment_id')::bigint as id;
grant select on r17 to service_role;
select pg_temp.keep((select id from r17), 'plink_uma');
select pg_temp.pay((select id from r17), 'pi_uma');
reset role;
update payments set refunded_cents = 1000, status = 'partially_refunded' where provider_payment_id = 'pi_uma';
select private.payment_effects(pg_temp.pid('pi_uma'), 'succeeded', 0, null);
select is((select count(*) from private.booking_refunds where payment_id = pg_temp.pid('pi_uma')), 0::bigint,
          'part of the first payment refunded by hand (a status change, not a new payment): no refund of the rest (RI1, v_newly)');
select is((select count(*) from private.notification_keys where engine_key like 'booking-extra:' || pg_temp.pid('pi_uma') || ':%'), 0::bigint, 'nobody told of a second payment');
select is(pg_temp.state((select id from r17)), 'paid', 'and it stays paid');
update calendars set balance_invoice = false where id = (select paid from fx);
update appointments set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = (select id from r17);
select appointment_status_set((select id from r17), 'completed');
select is((select balance_invoice_id is null and balance_invoiced_at is null from booking_payments where appointment_id = (select id from r17)), true,
          'a calendar whose balance invoice is turned off sends none (EN505 (4))');
update calendars set balance_invoice = true where id = (select paid from fx);

-- ---------------------------------------------------------------- 10. the team's deposit link (Book from the record)

update calendars set service_id = (select rep from fx) where id = (select free from fx);
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2","role":"authenticated"}';
set local role authenticated;
create temp table st as select appointment_book((select free from fx), pg_temp.at(10, 1), null,
                                                '{"name": "Jo Le", "phone": "+13125550110", "email": "jo@example.test"}', null, null, 'staff') as id;
select lives_ok($$select booking_deposit_ask((select id from st))$$, 'the team asks for the deposit of a booking it made');
reset role;
select is((select (state, held, hold_until)::text from booking_payments where appointment_id = (select id from st)), '(pending,f,)',
          'Pending payment, but never released by itself and never held back (the team made it)');
select is(pg_temp.events('appointment.booked', (select id from st)), 1::bigint, 'a booking the team made goes on as usual');
grant select on st to service_role;
set local role service_role;
select pg_temp.keep((select id from st), 'plink_st0');
set local role authenticated;
select lives_ok($$select booking_deposit_ask((select id from st))$$, 'asked again: the same deposit');
reset role;
select is((select invoice_id is not null from booking_payments where appointment_id = (select id from st)), true, 'asked again while it waits: its link is kept (the same round)');
set local role authenticated;
select throws_ok($$select booking_deposit_ask(-1)$$, 'BK006', null, 'an appointment that is not there reads as not found');
reset role;
update appointments set status = 'completed' where id = (select id from st);
select is((select balance_invoice_id from booking_payments where appointment_id = (select id from st)), null,
          'a visit marked completed with its deposit unpaid sends no balance yet');
grant select on st to service_role;
set local role service_role;
select pg_temp.keep((select id from st), 'plink_st');
select pg_temp.pay((select id from st), 'pi_st');
reset role;
select is((select i.total_cents from invoices i join booking_payments b on b.balance_invoice_id = i.id where b.appointment_id = (select id from st)), 7500::bigint,
          'its deposit paid after the visit was marked done: the balance goes out then (M8)');
insert into services (client_id, name, duration_min, price_cents) select a, 'Plain', 60, 5000 from fx;
update calendars set service_id = (select id from services where name = 'Plain') where id = (select free from fx);
set local role authenticated;
create temp table st2 as select appointment_book((select free from fx), pg_temp.at(12, 1), null,
                                                 '{"name": "Nia Bo", "phone": "+13125550114", "email": "nia@example.test"}', null, null, 'staff') as id;
select throws_ok($$select booking_deposit_ask((select id from st2))$$, 'BK030', null, 'a booking whose service takes no deposit asks for none');
reset role;
update calendars set service_id = (select rep from fx) where id = (select free from fx);
update appointments set service_id = (select rep from fx) where id = (select id from st2);
update connections set status = 'invalid' where client_id = (select a from fx) and provider = 'stripe';
set local role authenticated;
select throws_ok($$select booking_deposit_ask((select id from st2))$$, 'BK028', null, 'nor while no provider takes it');
reset role;
update connections set status = 'connected' where client_id = (select a from fx) and provider = 'stripe';
update appointments set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = (select id from st2);
set local role authenticated;
select throws_ok($$select booking_deposit_ask((select id from st2))$$, 'BK006', null, 'nor for a visit already past');
reset role;

-- ---------------------------------------------------------------- 11. who reads and runs what

set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2","role":"authenticated"}';
set local role authenticated;
select ok((select count(*) from booking_payments) > 0, 'staff on the client read its bookings'' payments (the Calendar shows them)');
select throws_ok($$update booking_payments set state = 'paid'$$, '42501', null, 'no member writes them');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2","role":"authenticated"}';
select is((select count(*) from booking_payments), 0::bigint, 'another agency reads none');
select throws_ok($$select booking_deposit_ask((select id from st))$$, 'BK006', null, 'nor asks for one');
reset role;
select ok(not has_function_privilege('authenticated', 'public.booking_pay_keep(bigint, bigint, text, text, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_pay_view(bigint, bigint)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_holds_release(integer)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_refunds_claim(integer)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_refund_done(bigint, bigint, text)', 'execute')
          and not has_function_privilege('anon', 'public.booking_pay_ready(bigint)', 'execute')
          and not has_function_privilege('anon', 'public.booking_deposit_ask(bigint)', 'execute')
          and not has_function_privilege('service_role', 'public.booking_deposit_ask(bigint)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_link_off(bigint, bigint, text)', 'execute')
          and has_function_privilege('service_role', 'public.booking_link_off(bigint, bigint, text)', 'execute')
          and has_function_privilege('service_role', 'public.booking_pay_keep(bigint, bigint, text, text, text)', 'execute')
          and has_function_privilege('authenticated', 'public.booking_pay_ready(bigint)', 'execute'),
          'the page''s and the engine''s functions are the service role''s; members ask for a deposit and read whether one can be taken');
select ok(not has_function_privilege('service_role', 'private.booking_deposit_paid(bigint, bigint, bigint)', 'execute')
          and not has_function_privilege('service_role', 'private.booking_balance(bigint)', 'execute')
          and not has_function_privilege('service_role', 'private.booking_refund_queue(bigint, bigint, bigint, bigint, text)', 'execute')
          and not has_function_privilege('authenticated', 'private.booking_deposit_cents(bigint, bigint, integer, text)', 'execute')
          and not has_table_privilege('authenticated', 'private.booking_refunds', 'select'),
          'the private helpers are no one''s');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('booking_pay_ready', 'booking_pay_keep', 'booking_pay_view', 'booking_holds_release', 'booking_refunds_claim',
                                                        'booking_refund_done', 'booking_deposit_ask', 'booking_page_book', 'booking_page_view', 'service_save',
                                                        'booking_link_off', 'calendar_save')
             and p.prosecdef and p.proconfig = array['search_path=""']), 12::bigint, 'each one signature, a definer with an empty search_path');
set local role service_role;
select is((select v ->> 'state' from booking_pay_view((select a from fx), (select id from r4)) v), 'refunded', 'the pay page reads the booking''s state');
select is((select booking_pay_view((select c from fx), (select id from r4))), null, 'another client''s booking reads as nothing (no oracle)');
reset role;

select ok((select pg_get_triggerdef(t.oid) ~ 'balance_invoice' from pg_trigger t where t.tgrelid = 'public.calendars'::regclass and t.tgname = 'audit_settings'),
          'turning the balance invoice on or off is audited (Rm4)');

-- ---------------------------------------------------------------- 12. the pay page's link part is kept

insert into clients (agency_id, name) select id, 'Pay' from agencies where name = 'agency-1';
select ok((select booking_slug ~ '^pay-[0-9]+$' from clients where name = 'Pay'), 'pay is kept for the pay page: a client of that name takes its id');
select throws_ok($$update clients set booking_slug = 'pay' where name = 'Pay'$$, '23514', null, 'and no client holds it');

select * from finish();
rollback;
