begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(37);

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

-- Task 37. Fixtures (superuser; rolled back at the end): M = owner of agency 1 (clients A, no pack; FD, funding; both Chicago); S = staff
-- of agency 1 assigned to A and FD (no money grant); M2 = owner of agency 2 (client C). Each client has Ana (ana@example.test).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at, timezone)
  select a.id, v.c, v.p, now() - interval '1 day', 'America/Chicago' from agencies a
  join (values ('agency-1', 'A', null), ('agency-1', 'FD', 'funding'), ('agency-2', 'C', null)) v (n, c, p) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name in ('A', 'FD');
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select id, 'Ana', 'ana@example.test' from clients;
set local engine.bulk = off;

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from clients where name = 'FD') as fd,
       (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ana,
       (now() at time zone 'America/Chicago')::date as today;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- the mirror from the provider

-- incomplete first (its first payment not made yet): mirrored, nothing emitted
select is(public.subscription_from_provider((select a from fx), 'stripe', 'sub_one', 'cus_one', 'ANA@example.test', 'incomplete', 'Gold plan', 4900,
                                            'month', 1, now() + interval '30 days', null, false, null, now(), now(), false) > 0, true, 'an incomplete subscription is mirrored');
create temp table one as select id from subscriptions where provider_subscription_id = 'sub_one';
grant select on one to authenticated, service_role;
select is((select contact_id from subscriptions where id = (select id from one)), (select ana from fx), 'the contact is found by the customer''s email, any case');
select is((select count(*) from private.automation_events where kind = 'subscription.created'), 0::bigint, 'an incomplete one emits nothing');
-- then active: subscription.created once, with the subscription in the run's vars
select lives_ok($$select public.subscription_from_provider((select a from fx), 'stripe', 'sub_one', 'cus_one', null, 'active', 'Gold plan', 4900,
                                            'month', 1, now() + interval '30 days', null, false, null, now(), now(), false)$$, 'the same subscription, now active');
select lives_ok($$select public.subscription_from_provider((select a from fx), 'stripe', 'sub_one', 'cus_one', null, 'active', 'Gold plan', 4900,
                                            'month', 1, now() + interval '30 days', null, false, null, now(), now(), false)$$, 'the same event again');
select is((select array_agg(format('%s %s %s', subject_type, subject_id = (select ana from fx), payload -> 'vars' ->> 'subscription_id' = (select id from one)::text))
           from private.automation_events where kind = 'subscription.created'), array['contact t t'], 'subscription.created is emitted once, for the contact');
select is((select count(*) from subscriptions), 1::bigint, 'one row per provider subscription');
select is((select contact_id from subscriptions where id = (select id from one)), (select ana from fx), 'the contact found is kept when an event has no email');
select throws_ok($$select public.subscription_from_provider((select a from fx), 'stripe', 'sub_x', null, null, 'gone', null, 100, 'month', 1, null, null, false, null, now(), now(), false)$$,
  '23514', null, 'a status outside the provider''s words is refused');
select throws_ok($$select public.subscription_from_provider((select a from fx), 'manual', 'sub_x', null, null, 'active', null, 100, 'month', 1, null, null, false, null, now(), now(), false)$$,
  '22023', 'not a provider subscription', 'Manual has no subscriptions');
select throws_ok($$select public.subscription_from_provider((select a from fx), 'stripe', 'sub_x', null, null, 'active', null, -1, 'month', 1, null, null, false, null, now(), now(), false)$$,
  '23514', null, 'amounts are whole cents from 0');

-- ---------------------------------------------------------------- renewal reminders

update subscriptions set next_charge_on = (select today + 3 from fx) where id = (select id from one);
select is(private.subscription_sweep(), 1, 'the sweep emits for a charge 3 days ahead on the client''s date');
select is(private.subscription_sweep(), 0, 'once per subscription per renewal');
select is((select count(*) from private.automation_events where kind = 'subscription.charge_upcoming'), 1::bigint, 'one reminder event');
select is((select payload -> 'vars' ->> 'renews_on' from private.automation_events where kind = 'subscription.charge_upcoming'),
          to_char((select today + 3 from fx), 'FMDay, FMMonth FMDD'), 'the event names the day in words');
-- the next renewal is reminded again
update subscriptions set next_charge_on = (select today + 2 from fx) where id = (select id from one);
select is(private.subscription_sweep(), 1, 'the next renewal gets its own reminder');
update subscriptions set next_charge_on = (select today + 4 from fx), reminded_for = null where id = (select id from one);
select is(private.subscription_sweep(), 0, 'nothing more than 3 days ahead');
update subscriptions set next_charge_on = (select today + 1 from fx), cancel_at_period_end = true where id = (select id from one);
select is(private.subscription_sweep(), 0, 'nothing for a plan that ends at its period''s end');
update subscriptions set cancel_at_period_end = false where id = (select id from one);
-- a batch at a time (EN190): three due, a cap of 2 takes two
insert into subscriptions (client_id, contact_id, provider, provider_subscription_id, status, amount_cents, interval, next_charge_on)
  select a, ana, 'stripe', 'sub_b' || n, 'active', 100, 'month', today + 1 from fx, generate_series(1, 2) n;
select is(private.subscription_sweep(2), 2, 'the sweep stops at its cap');
select is(private.subscription_sweep(2), 1, 'the next run takes the rest');

-- ---------------------------------------------------------------- a failed renewal's invoice

select is(public.subscription_invoice_keep((select a from fx), 'stripe', 'sub_nobody', 'in_1', 'A-1', 4900, 'https://invoice.stripe.com/i/x'), null,
  'an invoice of a subscription not mirrored here is not kept');
create temp table kept as select public.subscription_invoice_keep((select a from fx), 'stripe', 'sub_one', 'in_2', 'A-2', 4900, 'https://invoice.stripe.com/i/y') as id;
grant select on kept to authenticated, service_role;
select is((select format('%s %s %s %s %s %s', kind, status, left(number, 4), total_cents, contact_id = (select ana from fx), subscription_id = (select id from one))
           from invoices where id = (select id from kept)), 'invoice open INV- 4900 t t', 'a failed renewal''s invoice is kept, open, for its contact');
select is(public.subscription_invoice_keep((select a from fx), 'stripe', 'sub_one', 'in_2', 'A-2', 4900, 'https://invoice.stripe.com/i/y'), (select id from kept),
  'kept once');

-- ---------------------------------------------------------------- cancelling

insert into subscriptions (client_id, contact_id, provider, provider_subscription_id, status, amount_cents, interval)
  select fd, null, 'stripe', 'sub_fd', 'active', 100, 'month' from fx;

set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select * from public.subscription_cancel_begin((select id from one), true)$$, '42501', 'client not found', 'another agency''s owner: not found');
select is((select count(*) from subscriptions), 0::bigint, 'and reads none of it');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select is((select array_agg(distinct client_id) from subscriptions), array[(select a from fx)], 'staff without the money grant read none of a funding client''s (EN10)');
select throws_ok($$select * from public.subscription_cancel_begin((select id from one), true)$$, 'CR007', null, 'staff cannot cancel');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select throws_ok($$select * from public.subscription_cancel_begin((select id from one), true)$$, '42501', 'client not found', 'aal2 is required');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select is((select format('%s %s', provider, provider_subscription_id) from public.subscription_cancel_begin((select id from one), true)), 'stripe sub_one',
  'the owner''s cancel answers the provider''s ids');
reset role;
select is((select count(*) from audit_log where action = 'subscription.cancel_requested' and actor_user_id = '11111111-1111-1111-1111-111111111111'), 1::bigint,
  'and is audited with the owner');
select is(public.subscription_cancelled_here((select a from fx), (select id from one), true, null), true, 'the provider''s answer is written');
select is(public.subscription_cancelled_here((select a from fx), (select id from one), true, null), false, 'a second time changes nothing');
select is((select format('%s %s', status, cancel_at_period_end) from subscriptions where id = (select id from one)), 'active t', 'it ends at its period''s end');
select is(public.subscription_cancelled_here((select a from fx), (select id from one), false, null), true, 'cancelled now');
select is((select count(*) from private.automation_events where kind = 'subscription.cancelled'), 1::bigint, 'subscription.cancelled is emitted once');
-- the provider's later event says the same: no second event, and a canceled subscription stays canceled
select lives_ok($$select public.subscription_from_provider((select a from fx), 'stripe', 'sub_one', 'cus_one', null, 'active', 'Gold plan', 4900,
                                            'month', 1, now() + interval '30 days', null, false, null, now(), now(), false)$$, 'a late event');
select is((select format('%s %s', status, (select count(*) from private.automation_events where kind = 'subscription.cancelled')) from subscriptions where id = (select id from one)),
  'canceled 1', 'a canceled subscription stays canceled');

select * from finish();
rollback;
