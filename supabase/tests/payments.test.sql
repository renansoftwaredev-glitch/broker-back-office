begin;
create extension if not exists pgtap with schema extensions;
select plan(50);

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
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.n, v.kind, v.pos from pipelines p
  cross join (values ('new', 'New', 'open', 1), ('won', 'Won', 'won', 2)) v (k, n, kind, pos);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, value_cents)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'Deal', 1000
  from pipeline_stages s where s.key = 'new';
set local engine.bulk = off;
insert into payment_settings (client_id) select id from clients;
insert into invoices (client_id, contact_id, opportunity_id, provider, status, total_cents, description)
  select c.id, (select k.id from contacts k where k.client_id = c.id), (select o.id from opportunities o where o.client_id = c.id), 'manual', 'open', 50000, 'Job'
  from clients c where c.name in ('A', 'C', 'FD');

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'CR') as cr, (select id from clients where name = 'FD') as fd,
       (select id from clients where name = 'C') as c,
       (select i.id from invoices i join clients c on c.id = i.client_id where c.name = 'A') as inv,
       (select i.id from invoices i join clients c on c.id = i.client_id where c.name = 'C') as inv_c,
       (select i.id from invoices i join clients c on c.id = i.client_id where c.name = 'FD') as inv_f,
       (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'A') as d,
       (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'FD') as fd_deal,
       (select row(o.stage_id, o.value_cents)::text from opportunities o join clients c on c.id = o.client_id where c.name = 'FD') as fd_before,
       jsonb_build_object('provider', 'stripe', 'type', 'failed', 'providerPaymentId', 'pi_1', 'amountCents', 1200, 'method', 'card',
                          'failureCode', 'card_declined', 'occurredAt', now()) as ev;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- an outsider
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from payments), 0::bigint, 'an outsider reads no payment');
select is((select count(*) from invoices), 0::bigint, 'an outsider reads no invoice');
select throws_ok($$select payment_record_manual((select inv from fx), 100, 'cash', null)$$, '42501', null, 'an outsider records no payment');

-- ---------------------------------------------------------------- the owner M records a check on A
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is((select array_agg(number order by id) from invoices where client_id = (select a from fx)), array['INV-' || (select inv from fx)], 'a manual invoice is numbered INV-<id>');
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
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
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
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select payment_record_manual((select inv_f from fx), 50000, 'check', null)$$, 'a payment on a funding deal is recorded');
select is((select row(stage_id, value_cents)::text from opportunities where id = (select fd_deal from fx)), (select fd_before from fx), 'a payment on a funding deal records the payment and leaves the deal''s stage and value alone');   -- EF5
select is((select status from invoices where id = (select inv_f from fx)), 'paid', 'the funding deal''s invoice is paid');

-- ---------------------------------------------------------------- staff without the money grant (EN10)
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from invoices where client_id = (select fd from fx)), 0::bigint, 'staff without the money grant read no invoice of a funding client');   -- EN10
select is((select collected_month_cents from agency_hq_summary() where name = 'FD'), null::bigint, 'nor its collections on HQ');
select is((select count(*) from invoices where client_id = (select a from fx)), 1::bigint, 'staff read the invoices of a client of theirs on another pack');
select throws_ok($$select payment_record_manual((select inv_f from fx), 1, 'cash', null)$$, '42501', null, 'nor record a payment on a funding client''s invoice');
select throws_ok($$select payment_void_manual((select id from payments where invoice_id = (select inv from fx)))$$, 'CR007', null, 'staff cannot void a payment');   -- S, assigned to A

-- G holds the money grant on FD
reset role;
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from payments where client_id = (select fd from fx)), 1::bigint, 'staff with the money grant read a funding client''s payments');

-- ---------------------------------------------------------------- a payment recorded by mistake (owner M)
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$select payment_void_manual((select id from payments where invoice_id = (select inv from fx)))$$, 'an owner removes a manual payment');
select is((select row(status, amount_paid_cents, paid_at)::text from invoices where id = (select inv from fx)), '(open,0,)', 'its invoice is open again');
select is((select body ->> 'text' from activities where opportunity_id = (select d from fx) order by id desc limit 1), 'Payment removed: $500.00 (Manual), recorded by mistake',
  'the timeline says it was removed');

select * from finish();
rollback;
