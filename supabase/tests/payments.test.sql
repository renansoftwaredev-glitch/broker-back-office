begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(70);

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

-- The payment seam (engine Task 24). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A and FD, no money grant
-- G = staff of agency 1, assigned to FD, with the money grant on FD   M2 = owner of agency 2   O = outsider (member of no agency)
-- Agency 1: A (no pack), CR (credit-repair), FD (funding); agency 2: C. All back-dated one day (EF10). A contact per client; A's deal d in
-- Sales (New, Won); FD's deal fd_deal in business_funding (New, Funded). Open invoices: inv on d (A), inv_c (C), inv_f on fd_deal (FD).
-- No charges: credit repair is on hold (EN7).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at)
  select a.id, v.c, v.p, now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A', null), ('agency-1', 'CR', 'credit-repair'), ('agency-1', 'FD', 'funding'), ('agency-2', 'C', null)) v (n, c, p)
    on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('A', '44444444-4444-4444-4444-444444444444'), ('FD', '44444444-4444-4444-4444-444444444444'), ('FD', '66666666-6666-6666-6666-666666666666')) v (n, u)
    on v.n = c.name;
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients where name = 'FD';
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, 'k' || lower(name) from clients;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'FD';
insert into pipelines (client_id, key, name) select id, 'renewals', 'Renewals' from clients where name = 'FD'; -- a funding client's other pipeline
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.n, v.kind, v.pos from pipelines p
  cross join (values ('new', 'New', 'open', 1), ('won', 'Won', 'won', 2)) v (k, n, kind, pos);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, value_cents)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'Deal', 1000
  from pipeline_stages s where s.key = 'new';
set local engine.bulk = off;
insert into payment_settings (client_id) select id from clients;
insert into invoices (client_id, contact_id, opportunity_id, provider, status, total_cents, description)
  select o.client_id, o.contact_id, o.id, 'manual', 'open', 50000, 'Job'
  from opportunities o join clients c on c.id = o.client_id where c.name in ('A', 'FD') order by o.id;
insert into invoices (client_id, contact_id, provider, status, total_cents, description)
  select c.id, k.id, 'manual', 'open', 50000, 'Job' from clients c join contacts k on k.client_id = c.id where c.name = 'C';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'CR') as cr, (select id from clients where name = 'FD') as fd,
       (select id from clients where name = 'C') as c,
       (select i.id from invoices i join clients c on c.id = i.client_id where c.name = 'A') as inv,
       (select i.id from invoices i join clients c on c.id = i.client_id where c.name = 'C') as inv_c,
       (select i.id from invoices i join opportunities o on o.id = i.opportunity_id join pipelines p on p.id = o.pipeline_id where p.key = 'business_funding') as inv_f,
       (select i.id from invoices i join opportunities o on o.id = i.opportunity_id join pipelines p on p.id = o.pipeline_id where p.key = 'renewals') as inv_r,
       (select o.id from opportunities o join pipelines p on p.id = o.pipeline_id where p.key = 'renewals') as fd_renewal,
       (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'A') as d,
       (select o.id from opportunities o join pipelines p on p.id = o.pipeline_id where p.key = 'business_funding') as fd_deal,
       (select row(o.stage_id, o.value_cents)::text from opportunities o join pipelines p on p.id = o.pipeline_id where p.key = 'business_funding') as fd_before,
       jsonb_build_object('provider', 'stripe', 'type', 'failed', 'providerPaymentId', 'pi_1', 'amountCents', 1200, 'method', 'card',
                          'failureCode', 'card_declined', 'occurredAt', now()) as ev;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- an outsider
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from payments), 0::bigint, 'an outsider reads no payment');
select is((select count(*) from invoices), 0::bigint, 'an outsider reads no invoice');
select throws_ok($$select payment_record_manual((select inv from fx), 100, 'cash', null)$$, '42501', null, 'an outsider records no payment');

-- ---------------------------------------------------------------- the owner M records a check on A
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is((select array_agg(number order by c.name, i.id) from invoices i join clients c on c.id = i.client_id where c.name in ('A', 'FD')), array['INV-0001', 'INV-0001', 'INV-0002'],
  'invoice numbers count per client from INV-0001 (EN158)');
select throws_ok($$select payment_record_manual((select inv from fx), 50001, 'cash', null)$$, '22023', null, 'no more than the amount due');
select throws_ok($$select payment_record_manual((select inv from fx), 100, 'card', null)$$, '22023', null, 'a manual payment is cash, a check or other');
select lives_ok($$select payment_record_manual((select inv from fx), 50000, 'check', null)$$, 'staff record a check');
select is((select status from invoices where id = (select inv from fx)), 'paid', 'a full payment marks the invoice paid');
select is((select amount_paid_cents from invoices where id = (select inv from fx)), 50000::bigint, 'the invoice records the amount paid');
select is((select row(o.status, o.value_cents)::text from opportunities o where o.id = (select d from fx)), '(won,50000)', 'the deal is won and its value is what was paid');
select is((select s.kind from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select d from fx)), 'won', 'the deal is in its pipeline''s won stage');
select is((select body ->> 'text' from activities where opportunity_id = (select d from fx) order by id desc limit 1), 'Payment received: $500.00 (Manual)', 'the timeline shows the payment');
select is((select count(*) from activities where opportunity_id = (select d from fx) and type = 'stage_change'), 1::bigint, 'the stage change is on the timeline');
select is((select row(provider, method, status, recorded_by)::text from payments where invoice_id = (select inv from fx)),
  '(manual,check,succeeded,11111111-1111-1111-1111-111111111111)', 'the payment is manual, in the member''s name');
select throws_ok($$select payment_record_manual((select inv from fx), 100, 'cash', null)$$, '22023', null, 'a paid invoice takes no more payment');
select throws_ok($$select payment_record_manual((select inv_c from fx), 100, 'cash', null)$$, '42501', null, 'another agency''s invoice is refused');
select throws_ok($$insert into invoices (client_id, provider, status, total_cents) select a, 'manual', 'open', 1 from fx$$, '42501', null, 'members write no invoice');
select throws_ok($$update payments set amount_cents = 1$$, '42501', null, 'members write no payment');
select is((select collected_cents from payment_summary((select a from fx), date_trunc('month', now())::date, now()::date)), 50000::bigint, 'collected this month');
select is((select collected_month_cents from agency_hq_summary() where name = 'A'), 50000::bigint, 'HQ gets the month''s collections');
select is((select collected_month_cents from agency_hq_summary() where name = 'FD'), 0::bigint, 'the owner reads a funding client''s collections');
reset role;
select is((select count(*) from private.automation_events where kind in ('payment.received', 'invoice.paid') and subject_type = 'invoice' and subject_id = (select inv from fx)),
  2::bigint, 'payment.received and invoice.paid are emitted');
select is((select payload -> 'match' from private.automation_events where kind = 'invoice.paid'), '{"kind": "invoice", "provider": "manual"}'::jsonb,
  'the events match on provider and kind');

-- ---------------------------------------------------------------- a provider's events (service role)
set local role service_role;
select is(payment_record((select a from fx), (select ev from fx)), payment_record((select a from fx), (select ev from fx)), 'the same provider event twice records one payment');
select is((select count(*) from payments where provider_payment_id = 'pi_1'), 1::bigint, 'one row for the provider payment');
select lives_ok($$select payment_record((select a from fx), jsonb_set((select ev from fx), '{type}', '"succeeded"'))$$, 'a later success of the same payment');
select lives_ok($$select payment_record((select a from fx), jsonb_set((select ev from fx), '{type}', '"failed"'))$$, 'older news');
select is((select status from payments where provider_payment_id = 'pi_1'), 'succeeded', 'a status only moves forward');
select lives_ok($$select payment_record((select a from fx), (select ev from fx) || '{"type": "refunded", "refundedCents": 200}')$$, 'a partial refund');
select is((select row(status, refunded_cents)::text from payments where provider_payment_id = 'pi_1'), '(partially_refunded,200)', 'the refund is recorded');
select throws_ok($$select payment_record((select a from fx), '{"type": "succeeded"}')$$, '22023', null, 'a malformed event is refused');
reset role;
select is((select array_agg(kind order by id) from private.automation_events where kind like 'payment.%' and subject_type = 'contact'),
  null::text[], 'a payment with no invoice and no contact starts nothing');

-- ---------------------------------------------------------------- the default provider (admin D)
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select throws_ok($$update payment_settings set default_provider = 'stripe' where client_id = (select cr from fx)$$, 'PY001', null, 'a credit-repair client cannot make Stripe its default (PY001)');
select lives_ok($$update payment_settings set default_provider = 'authorize_net' where client_id = (select cr from fx)$$, 'a credit-repair client can use Authorize.net');
select throws_ok($$update payment_settings set default_provider = 'stripe' where client_id = (select fd from fx)$$, 'PY001', null, 'a funding client cannot make Stripe its default (PY001)');
select lives_ok($$update payment_settings set default_provider = 'stripe' where client_id = (select a from fx)$$, 'PY001 holds for exactly the funding and credit-repair packs');
reset role;
select is((select count(*) from audit_log where action = 'settings.payment_settings.update'), 2::bigint, 'each change of the default is audited');

-- ---------------------------------------------------------------- credit repair (EN7) and funding deals (EF5)
set local role service_role;
select throws_ok($$insert into invoices (client_id, provider, status, total_cents) select cr, 'manual', 'open', 9900 from fx$$, 'PY002', null, 'a credit-repair client''s invoice is refused (PY002)');   -- EN7: the payable-charge tests return with credit repair
reset role;
select is((select count(*) from private.invoice_counters where client_id = (select cr from fx)), 0::bigint, 'a refused credit-repair invoice took no number');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select payment_record_manual((select inv_f from fx), 50000, 'check', null)$$, 'a payment on a funding deal is recorded');
select is((select row(stage_id, value_cents)::text from opportunities where id = (select fd_deal from fx)), (select fd_before from fx), 'a payment on a funding deal records the payment and leaves the deal''s stage and value alone');   -- EF5
select is((select status from invoices where id = (select inv_f from fx)), 'paid', 'the funding deal''s invoice is paid');
select lives_ok($$select payment_record_manual((select inv_r from fx), 50000, 'cash', null)$$, 'a payment on a funding client''s deal in another pipeline');
select is((select row(status, value_cents)::text from opportunities where id = (select fd_renewal from fx)), '(won,1000)',
  'that deal is won and keeps its value: the paid amount is never written to a funding client''s deal (EN159)');
select is((select body ->> 'text' from activities where opportunity_id = (select fd_renewal from fx) and type = 'system'), 'Payment received (Manual)',
  'a funding client''s timeline line names no amount (EN10)');

-- ---------------------------------------------------------------- staff without the money grant (EN10)
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from invoices where client_id = (select fd from fx)), 0::bigint, 'staff without the money grant read no invoice of a funding client');   -- EN10
select is((select collected_month_cents from agency_hq_summary() where name = 'FD'), null::bigint, 'nor its collections on HQ');
select is((select count(*) from invoices where client_id = (select a from fx)), 1::bigint, 'staff read the invoices of a client of theirs on another pack');
select is((select count(*) from activities where client_id = (select fd from fx) and body::text like '%$%'), 0::bigint,
  'staff without the money grant read no amount in a funding client''s activities (EN10)');
select is((select count(*) from activities where client_id = (select fd from fx) and body ->> 'text' = 'Payment received (Manual)'), 2::bigint, 'they read that payments came in');
select throws_ok($$select payment_record_manual((select inv_f from fx), 1, 'cash', null)$$, '42501', null, 'nor record a payment on a funding client''s invoice');
select throws_ok($$select payment_void_manual((select id from payments where invoice_id = (select inv from fx)))$$, 'CR007', null, 'staff cannot void a payment');   -- S, assigned to A

-- G holds the money grant on FD
reset role;
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from payments where client_id = (select fd from fx)), 2::bigint, 'staff with the money grant read a funding client''s payments');

-- ---------------------------------------------------------------- a payment recorded by mistake (owner M)
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select payment_void_manual((select id from payments where invoice_id = (select inv from fx)))$$, 'an owner removes a manual payment');
select is((select row(status, amount_paid_cents, paid_at)::text from invoices where id = (select inv from fx)), '(open,0,)', 'its invoice is open again');
select is((select body ->> 'text' from activities where opportunity_id = (select d from fx) order by id desc limit 1), 'Payment removed: $500.00 (Manual), recorded by mistake',
  'the timeline says it was removed');
select lives_ok($$select payment_void_manual((select id from payments where invoice_id = (select inv_r from fx)))$$, 'an owner removes a funding client''s manual payment');
select is((select body ->> 'text' from activities where opportunity_id = (select fd_renewal from fx) order by id desc limit 1), 'Payment removed (Manual), recorded by mistake',
  'its line names no amount either');

-- ---------------------------------------------------------------- numbers (server code, EN158)
reset role;
set local role service_role;
select throws_ok($$insert into invoices (client_id, provider, status, total_cents) select a, 'manual', 'open', -1 from fx$$, '23514', null, 'a refused invoice');
select lives_ok($$insert into invoices (client_id, provider, status, total_cents) select a, 'manual', 'open', 100 from fx$$, 'the next invoice');
select is((select number from invoices where client_id = (select a from fx) order by id desc limit 1), 'INV-0002', 'a refused insert uses no number: the next one follows on');
select is((select number from invoices where id = (select inv_c from fx)), 'INV-0001', 'another agency''s client starts at INV-0001 too');

-- ---------------------------------------------------------------- Task 92-4 (C87): a Stripe refund of a payment recorded from a snapshot
-- An invoice paid while the client's Stripe account could not be read is recorded from the event's payload, keyed '<invoice>:paid' (no
-- PaymentIntent then). A refund made in Stripe names the PaymentIntent and, re-fetched, the invoice it paid: it lands on that payment,
-- which is re-keyed to the PaymentIntent, never on a second row beside it.
insert into invoices (client_id, provider, provider_invoice_id, status, total_cents, description) select a, 'stripe', 'in_snap', 'open', 30000, 'Repair' from fx;
select lives_ok($$select payment_record((select a from fx), '{"provider": "stripe", "type": "succeeded", "providerPaymentId": "in_snap:paid", "providerInvoiceId": "in_snap", "amountCents": 30000, "method": "other"}')$$,
  'a payment recorded from a snapshot');
select lives_ok($$select payment_record((select a from fx), '{"provider": "stripe", "type": "refunded", "providerPaymentId": "pi_snap", "providerInvoiceId": "in_snap", "amountCents": 30000, "refundedCents": 10000, "method": "other"}')$$,
  'its refund, keyed on the PaymentIntent');
select is((select array_agg(row(provider_payment_id, status, refunded_cents)::text) from payments where client_id = (select a from fx) and provider_payment_id in ('in_snap:paid', 'pi_snap')),
  array['(pi_snap,partially_refunded,10000)'], 'the refund lands on the snapshot payment, now keyed on its PaymentIntent');
select is((select amount_paid_cents from invoices where provider_invoice_id = 'in_snap'), 20000::bigint, 'the invoice counts the refund');
-- Fix round 1 (m5): a PaymentIntent that already holds its own row is never given the '<invoice>:paid' row too (a unique-key failure)
insert into invoices (client_id, provider, provider_invoice_id, status, total_cents, description) select a, 'stripe', 'in_both', 'open', 30000, 'Repair' from fx;
select lives_ok($$select payment_record((select a from fx), '{"provider": "stripe", "type": "succeeded", "providerPaymentId": "in_both:paid", "providerInvoiceId": "in_both", "amountCents": 10000, "method": "other"}')$$,
  'one payment of the invoice recorded from a snapshot');
select lives_ok($$select payment_record((select a from fx), '{"provider": "stripe", "type": "succeeded", "providerPaymentId": "pi_both", "amountCents": 20000, "method": "other"}')$$,
  'another recorded under its PaymentIntent');
select lives_ok($$select payment_record((select a from fx), '{"provider": "stripe", "type": "refunded", "providerPaymentId": "pi_both", "providerInvoiceId": "in_both", "amountCents": 20000, "refundedCents": 5000, "method": "other"}')$$,
  'a refund of the PaymentIntent that names the invoice');
select is((select array_agg(row(provider_payment_id, status, refunded_cents)::text order by provider_payment_id) from payments where client_id = (select a from fx) and provider_payment_id in ('in_both:paid', 'pi_both')),
  array['(in_both:paid,succeeded,0)', '(pi_both,partially_refunded,5000)'], 'it lands on the PaymentIntent''s own row; the snapshot row keeps its key');

select * from finish();
rollback;
