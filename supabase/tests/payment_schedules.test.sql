begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(57);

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

-- Task 35. Fixtures (superuser; rolled back at the end): M = owner of agency 1 (clients A, no pack, Chicago; FD, funding); M2 = owner of
-- agency 2 (client C). A has Ana with a deal in a sales pipeline; FD has a funding deal with a $10,000.00 fee line referred by partner
-- Lakeshore (10% program rate).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, 'owner' from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111'), ('agency-2', '22222222-2222-2222-2222-222222222222')) v (n, u) on v.n = a.name;
insert into clients (agency_id, name, pack_key, created_at, timezone)
  select a.id, v.c, v.p, now() - interval '1 day', 'America/Chicago' from agencies a
  join (values ('agency-1', 'A', null), ('agency-1', 'FD', 'funding'), ('agency-2', 'C', null)) v (n, c, p) on v.n = a.name;
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, 'Ana' from clients;
insert into pipelines (client_id, key, name) select id, case when name = 'FD' then 'business_funding' else 'sales' end, 'Pipeline' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.k, v.kind, v.pos from pipelines p cross join (values ('open_stage', 'open', 1), ('won', 'won', 2)) v (k, kind, pos);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'Deal' from pipeline_stages s where s.key = 'open_stage';
set local engine.bulk = off;
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp)
  select o.client_id, o.id, 10000000, 1000 from opportunities o join clients c on c.id = o.client_id where c.name = 'FD';
-- FX-0 fix round 1 (M1): a fee is invoiced only when it rests on the client's fee consent; each fee line gets one (captured over 5 years
-- ago, so no client delete is held by FR26). Written with the triggers off: no audit row, no guard, for fixture rows only.
set local session_replication_role = replica;
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select distinct f.client_id, 'fee_terms', 'Fee terms', 'Fee terms text', sha256(convert_to('Fee terms text', 'UTF8')),
         (select m.user_id from agency_members m join clients c on c.agency_id = m.agency_id where c.id = f.client_id order by m.role = 'owner' desc limit 1)
  from deal_fees f;
insert into authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, captured_at)
  select f.client_id, o.contact_id, f.opportunity_id, 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_bp": 1000, "fee_basis": "net_disbursed"}', now() - interval '6 years'
  from deal_fees f join opportunities o on o.id = f.opportunity_id join authorization_texts t on t.client_id = f.client_id and t.kind = 'fee_terms';
update deal_fees f set authorization_id = a.id from authorizations a where a.client_id = f.client_id and a.opportunity_id = f.opportunity_id and a.kind = 'fee_terms';
set local session_replication_role = origin;
insert into payment_settings (client_id) select id from clients;
insert into partner_programs (client_id, name) select id, 'Trifecta Funding' from clients where name = 'FD';
insert into partners (client_id, code, name, kind, earns_commission) select id, 'P-0001', 'Lakeshore', 'iso', true from clients where name = 'FD';
insert into referrals (client_id, partner_id, source, contact_id, opportunity_id, first_name, last_name, business_name, purpose, outcome,
                       consent_version, consent_sha256)
  select o.client_id, x.id, 'form', o.contact_id, o.id, 'Owner', 'One', 'Business One', 'Working capital', 'created', 'v2', repeat('a', 64)
  from opportunities o join partners x on x.client_id = o.client_id;
insert into commission_rules (client_id, kind, rate_bp) select id, 'percent', 1000 from clients where name = 'FD';

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from clients where name = 'FD') as fd,
       (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ana,
       (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'A') as deal,
       (select id from deal_fees) as fee;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- the split's arithmetic (splitInstallments)

select is((select array_agg(format('%s %s %s', r.seq, r.due_on, r.amount_cents) order by r.seq)
           from private.installment_rows(300000, '{"deposit_bp": 3000, "count": 2, "first_due": "2026-10-15", "every_days": 30}') r),
  array['1 2026-10-15 90000', '2 2026-11-14 105000', '3 2026-12-14 105000'], 'a 30% deposit rounds and the rest splits evenly');
select is((select array_agg(r.amount_cents order by r.seq) from private.installment_rows(10000, '{"count": 3, "first_due": "2026-10-15", "every_days": 7}') r),
  array[3333, 3333, 3334]::bigint[], 'installments add up exactly: the remainder goes to the last');
select is((select array_agg(r.amount_cents order by r.seq) from private.installment_rows(31375, '{"deposit_bp": 3000, "count": 2, "first_due": "2026-10-15", "every_days": 14}') r),
  array[9413, 10981, 10981]::bigint[], 'the deposit rounds half up, as schedule.ts does');

-- ---------------------------------------------------------------- plans on a draft

insert into invoices (client_id, contact_id, opportunity_id, provider, status, total_cents, subtotal_cents, lines, description, due_on, split_plan)
  select a, ana, deal, 'manual', 'draft', 300000, 300000, '[{"description": "Kitchen remodel", "quantity": 1, "unit_cents": 300000, "taxable": false}]',
         'Kitchen remodel', null, jsonb_build_object('deposit_bp', 3000, 'count', 2, 'every_days', 30, 'first_due', (now() at time zone 'America/Chicago')::date - 40)
  from fx;
create temp table parent as select id, number from invoices where split_plan is not null;
grant select on parent to authenticated, service_role;

select throws_ok($$update invoices set split_plan = '{"count": 1, "first_due": "2026-10-15", "every_days": 30}' where id = (select id from parent)$$,
  '22023', 'The payment plan is not valid.', 'one payment and no deposit is no split');
select throws_ok($$update invoices set repeat_plan = '{"frequency": "monthly", "interval": 1, "send_days_before": 0}' where id = (select id from parent)$$,
  '23514', null, 'an invoice is split or repeated, never both');
select throws_ok($$update invoices set split_plan = null, repeat_plan = '{"frequency": "hourly", "interval": 1, "send_days_before": 0}' where id = (select id from parent)$$,
  '22023', 'The repeat is not valid.', 'a repeat names weekly, monthly, yearly or every n days');

-- ---------------------------------------------------------------- making the installments (the money rule)

set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select invoice_installments_make((select id from parent))$$, '42501', 'client not found', 'another agency''s owner cannot split it');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select throws_ok($$select invoice_installments_make((select id from parent))$$, '42501', 'client not found', 'nor the owner without MFA');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select is(invoice_installments_make((select id from parent)), 3, 'the owner splits it into a deposit and two payments');
select is(invoice_installments_make((select id from parent)), 3, 'a second call answers the same three');
reset role;

select is((select count(*) from invoices where installment_of = (select id from parent)), 3::bigint, 'three installments, made once');
select is((select sum(total_cents) from invoices where installment_of = (select id from parent)), 300000::numeric, 'they add up to the total');
select is((select description from invoices where installment_of = (select id from parent) and installment_seq = 1), 'Deposit on ' || (select number from parent),
  'the first is the deposit');
select is((select description from invoices where installment_of = (select id from parent) and installment_seq = 3), 'Payment 3 of 3 on ' || (select number from parent),
  'the others say which payment they are');
select ok((select bool_and(opportunity_id is null and tax_cents = 0 and status = 'draft') from invoices where installment_of = (select id from parent)),
  'no deal and no tax on an installment');
select ok((select due_on is null and provider_tried_at is not null from invoices where id = (select id from parent)),
  'the parent has no due date of its own and is no longer changed');
select ok(exists (select 1 from audit_log where action = 'invoice.split' and object_id = (select id::text from parent)), 'the split is audited');

-- the app opens and sends them (as sendInvoice does)
update invoices set status = 'open', sent_at = now() - interval '1 hour' where id = (select id from parent);
update invoices set status = 'open', sent_at = now() - interval '1 hour' where installment_of = (select id from parent);

-- ---------------------------------------------------------------- payments: the parent is paid only when every installment is

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select payment_record_manual((select id from parent), 300000, 'check', null)$$, '22023',
  'This invoice is paid in parts. Record the payment on one of its payments.', 'the parent takes no payment of its own');
select lives_ok($$select payment_record_manual((select id from invoices where installment_of = (select id from parent) and installment_seq = 1), 90000, 'check', null)$$,
  'the deposit is paid');
reset role;
select is((select array[status, amount_paid_cents::text] from invoices where id = (select id from parent)), array['partially_paid', '90000'], 'the parent is part paid');
set local role authenticated;
select lives_ok($$select payment_record_manual((select id from invoices where installment_of = (select id from parent) and installment_seq = 2), 105000, 'check', null)$$,
  'the second payment is paid');
reset role;
select is((select status from invoices where id = (select id from parent)), 'partially_paid', 'two of three paid: still part paid');
select is((select status from opportunities where id = (select deal from fx)), 'open', 'and its deal stays open');
set local role authenticated;
select lives_ok($$select payment_record_manual((select id from invoices where installment_of = (select id from parent) and installment_seq = 3), 105000, 'check', null)$$,
  'the last payment is paid');
reset role;
select is((select array[status, amount_paid_cents::text] from invoices where id = (select id from parent)), array['paid', '300000'],
  'the parent invoice is paid only when every installment is');
select is((select array[status, value_cents::text] from opportunities where id = (select deal from fx)), array['won', '300000'],
  'its deal is won, with the paid total as its value');
select is((select count(*) from private.automation_events where kind = 'invoice.paid' and subject_id = (select id from parent)), 1::bigint,
  'invoice.paid once for the parent');
select is((select cents from invoice_totals((select a from fx), null, null) where status = 'received'), 300000::bigint,
  'the totals count the installments, not the parent too');

-- ---------------------------------------------------------------- a split fee pays commission once, on the full fee (Task 94d)

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select fee_invoice((select fee from fx), null);
reset role;
update invoices set split_plan = jsonb_build_object('count', 2, 'every_days', 30, 'first_due', (now() at time zone 'America/Chicago')::date)
  where deal_fee_id = (select fee from fx);
select throws_ok($$update invoices set split_plan = null, repeat_plan = '{"frequency": "monthly", "interval": 1, "send_days_before": 0}' where deal_fee_id = (select fee from fx)$$,
  '22023', 'A fee invoice is not repeated.', 'a fee invoice is not repeated');
set local role authenticated;
select is(invoice_installments_make((select id from invoices where deal_fee_id = (select fee from fx))), 2, 'the fee invoice is split in two');
reset role;
update invoices set status = 'open', sent_at = now() where installment_of = (select id from invoices where deal_fee_id = (select fee from fx));
set local role authenticated;
select payment_record_manual(x.id, x.total_cents, 'other', null) from invoices x where x.installment_of = (select id from invoices where deal_fee_id = (select fee from fx)) and x.installment_seq = 1;
reset role;
select is((select count(*) from commission_lines), 0::bigint, 'half the fee paid: no commission yet');
set local role authenticated;
select payment_record_manual(x.id, x.total_cents, 'other', null) from invoices x where x.installment_of = (select id from invoices where deal_fee_id = (select fee from fx)) and x.installment_seq = 2;
reset role;
select is((select array[status, paid_cents::text] from deal_fees where id = (select fee from fx)), array['paid', '1000000'], 'the fee is paid in full');
select is((select array_agg(amount_cents) from commission_lines), array[100000]::bigint[], 'one commission line, 10% of the full fee');

-- ---------------------------------------------------------------- a late fee is on the late installment, not the parent

update payment_settings set late_fee = '{"kind": "flat", "cents": 2500, "grace_days": 0}' where client_id = (select a from fx);
set local session_replication_role = replica;
update payment_settings set late_fee = late_fee || jsonb_build_object('since', now() - interval '1 day') where client_id = (select a from fx);
set local session_replication_role = origin;
insert into invoices (client_id, contact_id, provider, status, total_cents, description, due_on, split_plan)
  select a, ana, 'manual', 'draft', 20000, 'Two parts', null, jsonb_build_object('count', 2, 'every_days', 1, 'first_due', (now() at time zone 'America/Chicago')::date - 5) from fx;
set local role authenticated;
select invoice_installments_make((select id from invoices where description = 'Two parts'));
reset role;
update invoices set status = 'open', sent_at = now() where description = 'Two parts';
update invoices set status = 'open', sent_at = now() where installment_of = (select id from invoices where description = 'Two parts');
select is(private.invoice_late_fees(), 2, 'one late fee for each late installment');
select ok(not exists (select 1 from invoices f where f.parent_invoice_id = (select id from invoices where description = 'Two parts')), 'none on the parent');

-- the customer's pages: the parent lists its payments; an installment says which it is and shows the late-fee policy (Task 34b carry)
set local role service_role;
select invoice_issue_link((select a from fx), (select id from invoices where description = 'Two parts'), sha256(convert_to(repeat('p', 43), 'UTF8')), null);
select invoice_issue_link((select a from fx), x.id, sha256(convert_to(repeat('q', 43), 'UTF8')), null)
  from invoices x where x.installment_of = (select id from invoices where description = 'Two parts') and x.installment_seq = 2;
select is(jsonb_path_query_array(invoice_view(repeat('p', 43), false), '$.installments[*].amount_cents'), '[10000, 10000]'::jsonb,
  'the parent lists its two payments');
select is(invoice_view(repeat('q', 43), false) -> 'installment' ->> 'seq', '2', 'an installment says which payment it is');
select is(invoice_view(repeat('q', 43), false) -> 'late_fee', '{"kind": "flat", "cents": 2500, "grace_days": 0}'::jsonb,
  'and the late fee it may take, as the customer was told');
select is(invoice_view(repeat('p', 43), false) -> 'late_fee', '{"kind": "flat", "cents": 2500, "grace_days": 0}'::jsonb,
  'the parent''s page says it too, though it has no due date of its own');
reset role;

-- ---------------------------------------------------------------- repeating invoices: the sweep

insert into coupons (client_id, code, kind, value, duration) select a, 'SAVE5', 'fixed', 500, 'forever' from fx;
insert into recurring_invoices (client_id, contact_id, description, lines, money, money_coupon, coupon_id, coupon_code, coupon_until, frequency, interval, anchor_on,
                                max_count, issued_count, next_issue_on)
  select a, ana, v.d, '[{"description": "Lawn care", "quantity": 1, "unit_cents": 5000, "taxable": false}]',
         '{"subtotal_cents": 5000, "discount": null, "discount_cents": 0, "coupon_cents": 0, "taxes": [], "tax_cents": 0, "total_cents": 5000}',
         '{"subtotal_cents": 5000, "discount": null, "discount_cents": 0, "coupon_cents": 500, "taxes": [], "tax_cents": 0, "total_cents": 4500}',
         (select id from coupons), 'SAVE5', (now() at time zone 'America/Chicago')::date + 1, 'monthly', 1, (now() at time zone 'America/Chicago')::date + v.shift - 31,
         3, 1, (now() at time zone 'America/Chicago')::date + v.shift
  from fx cross join (values ('Due today', 0), ('Due tomorrow', 1)) v (d, shift);
update recurring_invoices set anchor_on = next_issue_on - interval '1 month';
select is(private.recurring_invoice_sweep(), 1, 'the sweep issues the invoice due on the client''s local date only');
select is((select array[status, due_on::text, recurring_seq::text, total_cents::text] from invoices where recurring_invoice_id is not null),
  array['draft', ((now() at time zone 'America/Chicago')::date)::text, '2', '4500'], 'a draft due today, the second of the rule, with the coupon while it lasts');
select is((select count(*) from private.invoice_send_queue), 1::bigint, 'queued for the engine to send');
select is((select count(*) from private.automation_events where kind = 'invoice.created'), 1::bigint, 'invoice.created once');
select is(private.recurring_invoice_sweep(), 0, 'once per period: nothing more today');
-- a month later (the next date brought back to today)
update recurring_invoices set next_issue_on = (now() at time zone 'America/Chicago')::date where description = 'Due today';
select is(private.recurring_invoice_sweep(), 1, 'the next period issues');
select is((select array[issued_count::text, active::text] from recurring_invoices where description = 'Due today'), array['3', 'false'],
  'and the rule stops after max_count');

-- the batch cap (EN190): three rules due, a run of two takes two
update recurring_invoices set next_issue_on = (now() at time zone 'America/Chicago')::date, active = true, max_count = null;
insert into recurring_invoices (client_id, contact_id, description, lines, money, frequency, interval, anchor_on, next_issue_on)
  select a, ana, 'Third', '[{"description": "Lawn care", "quantity": 1, "unit_cents": 5000, "taxable": false}]',
         '{"subtotal_cents": 5000, "discount": null, "discount_cents": 0, "coupon_cents": 0, "taxes": [], "tax_cents": 0, "total_cents": 5000}',
         'weekly', 1, (now() at time zone 'America/Chicago')::date, (now() at time zone 'America/Chicago')::date from fx;
select is(private.recurring_invoice_sweep(2), 2, 'a run issues at most its batch');

-- the engine's claim on the queue
set local role service_role;
select is((select count(*) from invoice_send_claim(2)), 2::bigint, 'the engine claims at most its batch');
select is((select count(*) from invoice_send_claim(10)), 2::bigint, 'a second claim takes only the ones not leased');
reset role;

-- ---------------------------------------------------------------- Task 35 fix round 1

-- M-2: a repeat is sent less than a whole period before it is due (else several periods would be made at once)
select throws_ok($$update invoices set split_plan = null, repeat_plan = '{"frequency": "weekly", "interval": 1, "send_days_before": 7}' where description = 'Kitchen remodel'$$,
  '22023', 'Send each one less than a whole period before it is due.', 'a weekly repeat is not sent 7 days ahead');
select throws_ok($$update invoices set split_plan = null, repeat_plan = '{"frequency": "every_n_days", "interval": 10, "send_days_before": 10}' where description = 'Kitchen remodel'$$,
  '22023', 'Send each one less than a whole period before it is due.', 'nor a 10-day repeat 10 days ahead');

-- M-1: every payment voided (at the provider, say) voids the invoice; a paid invoice with a voided payment shows nothing due, and the
-- part waived
insert into invoices (client_id, contact_id, provider, status, total_cents, subtotal_cents, lines, description, split_plan)
  select a, ana, 'manual', 'draft', 30000, 30000, '[{"description": "Waived", "quantity": 1, "unit_cents": 30000, "taxable": false}]', v.d,
         jsonb_build_object('count', 3, 'every_days', 7, 'first_due', (now() at time zone 'America/Chicago')::date)
  from fx cross join (values ('All void'), ('One waived')) v (d);
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select invoice_installments_make(x.id) from invoices x where x.description in ('All void', 'One waived');
reset role;
update invoices set status = 'open', sent_at = now() where description in ('All void', 'One waived');
update invoices x set status = 'open', sent_at = now() from invoices p where x.installment_of = p.id and p.description in ('All void', 'One waived');
set local role service_role;
select invoice_void((select a from fx), x.id, null) from invoices x join invoices p on p.id = x.installment_of where p.description = 'All void';
select invoice_void((select a from fx), x.id, null) from invoices x join invoices p on p.id = x.installment_of where p.description = 'One waived' and x.installment_seq = 3;
reset role;
select is((select status from invoices where description = 'All void'), 'void', 'every payment void: the invoice is void');
select is((select count(*) from private.automation_events where kind = 'invoice.voided' and subject_id = (select id from invoices where description = 'All void')), 1::bigint,
  'and invoice.voided once for it');
-- re-review N-1: the member's own void of the invoice (its payments voided it first) is still audited in their name, once
set local role service_role;
select is(invoice_void((select a from fx), (select id from invoices where description = 'All void'), '11111111-1111-1111-1111-111111111111'), true,
  'voiding an invoice its payments already voided answers true');
select is(invoice_void((select a from fx), (select id from invoices where description = 'All void'), '11111111-1111-1111-1111-111111111111'), true, 'and again');
reset role;
select is((select count(*) from audit_log where action = 'invoice.void' and object_id = (select id::text from invoices where description = 'All void')
           and actor_user_id = '11111111-1111-1111-1111-111111111111'), 1::bigint, 'audited once, in the member''s name');
set local role authenticated;
select payment_record_manual(x.id, x.total_cents, 'other', null) from invoices x join invoices p on p.id = x.installment_of where p.description = 'One waived' and x.status = 'open';
reset role;
set local role service_role;
select invoice_issue_link((select a from fx), (select id from invoices where description = 'One waived'), sha256(convert_to(repeat('w', 43), 'UTF8')), null);
select is((select array[v ->> 'status', v ->> 'due_cents', v ->> 'waived_cents'] from (select invoice_view(repeat('w', 43), false) as v) x), array['paid', '0', '10000'],
  'a paid invoice with a voided payment shows nothing due and the part waived');
reset role;

select * from finish();
rollback;
