begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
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

-- Invoice money (engine Task 34b). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S = staff of agency 1, assigned to A and FD, no money grant
-- Agency 1: A (no pack), FD (funding). Contacts Ana and Bo on A, one on FD. FD's deal with a fee line of $1,000.00.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, created_at, timezone)
  select a.id, v.c, v.p, now() - interval '1 day', 'America/Chicago' from agencies a cross join (values ('A', null), ('FD', 'funding')) v (c, p);
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
set local engine.bulk = on;
insert into contacts (client_id, first_name, email) select c.id, v.n, lower(v.n) || '@example.test' from clients c cross join (values ('Ana'), ('Bo')) v (n) where c.name = 'A';
insert into contacts (client_id, first_name, email) select id, 'Fay', 'fay@example.test' from clients where name = 'FD';
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients where name = 'FD';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position) select client_id, id, 'closing', 'Closing', 'open', 1 from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'Funding deal' from pipeline_stages s;
set local engine.bulk = off;
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp, status, invoice_ref, invoiced_on)
  select client_id, id, 1000000, 1000, 'invoiced', 'QB-12', current_date from opportunities;
insert into payment_settings (client_id) select id from clients;

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from clients where name = 'FD') as fd,
       (select id from contacts where first_name = 'Ana') as ana,
       (select id from contacts where first_name = 'Bo') as bo,
       (select id from deal_fees) as fee,
       null::bigint as coupon, null::bigint as d1, null::bigint as d2, null::bigint as d3, null::bigint as d4, null::bigint as parent;
grant select, update on fx to authenticated, service_role;

-- drafts on A: d1, d2 (Ana), d3 (Bo), d4 (Ana)
with made as (
  insert into invoices (client_id, contact_id, provider, status, total_cents, description)
  select (select a from fx), k, 'manual', 'draft', 1000, 'Job ' || n from (values (1, (select ana from fx)), (2, (select ana from fx)), (3, (select bo from fx)), (4, (select ana from fx))) v (n, k)
  returning id, description)
update fx set d1 = (select id from made where description = 'Job 1'), d2 = (select id from made where description = 'Job 2'),
              d3 = (select id from made where description = 'Job 3'), d4 = (select id from made where description = 'Job 4');

-- ---------------------------------------------------------------- surcharging stays reserved

select throws_ok($$update invoices set processing_fee_cents = 1 where id = (select d1 from fx)$$, '23514', null, 'processing_fee_cents cannot be anything but 0');
select col_default_is('public', 'invoices', 'processing_fee_cents', '0', 'processing_fee_cents defaults to 0');

-- ---------------------------------------------------------------- the parts add up

select lives_ok($$update invoices set lines = '[{"description": "Furnace tune-up", "quantity": 2, "unit_cents": 15000, "taxable": true},
                                                 {"description": "Filter", "quantity": 1, "unit_cents": 2500, "taxable": false}]',
                                      subtotal_cents = 32500, discount = '{"kind": "percent", "bp": 1000}', discount_cents = 3250,
                                      taxes = '[{"label": "State", "rate_ppm": 88750, "cents": 2396}]', tax_cents = 2396, total_cents = 31646
                  where id = (select d1 from fx)$$, 'an invoice whose lines, discount and tax add up is kept');
select throws_ok($$update invoices set total_cents = 31647 where id = (select d1 from fx)$$, '22023', 'invoice money does not add up', 'a total that is not the sum of its parts is refused');
select throws_ok($$update invoices set subtotal_cents = 32000, total_cents = 31146 where id = (select d1 from fx)$$, '22023', 'invoice money does not add up', 'a subtotal that is not the lines'' sum is refused');
select throws_ok($$update invoices set lines = '[{"description": "x", "quantity": 0, "unit_cents": 1, "taxable": true}]' where id = (select d1 from fx)$$, '22023', null, 'a line with quantity 0 is refused');
select throws_ok($$update invoices set lines = '[{"description": "x", "quantity": 1.5, "unit_cents": 1, "taxable": true}]' where id = (select d1 from fx)$$, '22023', null, 'a quantity that is not whole is refused');
select throws_ok($$update invoices set lines = '[{"description": "x", "quantity": 1, "unit_cents": 1, "taxable": true, "extra": 1}]' where id = (select d1 from fx)$$, '22023', null, 'a line with anything else in it is refused');
select throws_ok($$update invoices set coupon_cents = 5 where id = (select d2 from fx)$$, '22023', null, 'an invoice with no lines takes no coupon or discount');
select lives_ok($$update invoices set lines = '[{"description": "Repair", "quantity": 1, "unit_cents": 10000, "taxable": true}]', subtotal_cents = 10000,
                                      taxes = '[{"label": "State", "rate_ppm": 88750, "cents": 815}]', tax_cents = 815, tax_inclusive = true, total_cents = 10000
                  where id = (select d2 from fx)$$, 'with prices that include tax, the total is the subtotal');
select throws_ok($$update invoices set lines = '[{"description": "SSN 123-45-6789", "quantity": 1, "unit_cents": 10000, "taxable": true}]' where id = (select d2 from fx)$$,
  'CR020', null, 'a line refuses a sensitive number');

-- ---------------------------------------------------------------- coupons

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$insert into coupons (client_id, code, kind, value) select a, 'STAFF5', 'fixed', 500 from fx$$, '42501', null, 'staff cannot create a coupon');
select throws_ok($$insert into invoice_items (client_id, name, unit_cents) select a, 'Tune-up', 15000 from fx$$, '42501', null, 'staff cannot save an item');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$insert into coupons (client_id, code, kind, value, max_redemptions, limit_per_contact) select a, 'SAVE5', 'fixed', 500, 2, 1 from fx$$, 'an owner creates a coupon');
select throws_ok($$insert into coupons (client_id, code, kind, value) select a, 'save5', 'percent', 1000 from fx$$, '23505', null, 'a code is used once per client, in any case');
select throws_ok($$insert into coupons (client_id, code, kind, value) select a, 'HALF', 'percent', 10001 from fx$$, '23514', null, 'a percent is at most 100%');
select lives_ok($$insert into invoice_items (client_id, name, unit_cents, taxable) select a, 'Tune-up', 15000, true from fx$$, 'an owner saves an item');
reset role;
update fx set coupon = (select id from coupons where code = 'SAVE5');

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from invoice_items), 1::bigint, 'staff read the saved items to pick them');
select is(coupon_redeem((select coupon from fx), (select ana from fx), (select d1 from fx)), true, 'a member uses the coupon on a draft');
select is(coupon_redeem((select coupon from fx), (select ana from fx), (select d1 from fx)), true, 'again on the same invoice: still true, counted once');
select is(coupon_redeem((select coupon from fx), (select ana from fx), (select d2 from fx)), false, 'once per contact: Ana cannot use it again');
select is(coupon_redeem((select coupon from fx), (select bo from fx), (select d3 from fx)), true, 'Bo can: the second use of two');
select is(coupon_redeem((select coupon from fx), (select ana from fx), (select d4 from fx)), false, 'two uses at the limit make one more: none');
select is((select count(*) from coupon_redemptions), 2::bigint, 'two uses recorded');
select throws_ok($$select coupon_redeem((select coupon from fx), (select bo from fx), (select d1 from fx))$$, '22023', null, 'only on a draft of that contact');
reset role;
update invoices set status = 'void' where id = (select d3 from fx);
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select (count(*) filter (where r.coupon_id = (select coupon from fx)))::int from coupon_redemptions r), 2, 'a void invoice''s use stays recorded');
reset role;
-- d4 to Bo, then the void invoice's use no longer counts
update invoices set contact_id = (select bo from fx) where id = (select d4 from fx);
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is(coupon_redeem((select coupon from fx), (select bo from fx), (select d4 from fx)), true, 'a use on a void invoice no longer counts');
reset role;
update coupons set active = false where id = (select coupon from fx);
update invoices set status = 'draft', contact_id = (select bo from fx) where id = (select d3 from fx);
delete from coupon_redemptions where invoice_id = (select d3 from fx);
update coupons set max_redemptions = null, limit_per_contact = null where id = (select coupon from fx);
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is(coupon_redeem((select coupon from fx), (select bo from fx), (select d3 from fx)), false, 'a coupon switched off does not apply');
reset role;
update coupons set active = true, ends_on = (now() at time zone 'America/Chicago')::date - 1 where id = (select coupon from fx);
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is(coupon_redeem((select coupon from fx), (select bo from fx), (select d3 from fx)), false, 'nor one past its end date');
reset role;
-- the money rule: staff without the money grant reach no coupon of a funding client
insert into coupons (client_id, code, kind, value) select fd, 'FD10', 'percent', 1000 from fx;
insert into invoices (client_id, contact_id, provider, status, total_cents, description)
  select fd, (select id from contacts where first_name = 'Fay'), 'manual', 'draft', 1000, 'Fee' from fx;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select coupon_redeem((select id from coupons where code = 'FD10'), (select id from contacts where first_name = 'Fay'),
                                        (select id from invoices where description = 'Fee'))$$, '42501', 'client not found', 'staff without the money grant: client not found');
select is((select count(*) from coupons), 1::bigint, 'and they do not read a funding client''s coupons');
reset role;
select is((select array_agg(has_function_privilege(r, 'public.coupon_redeem(bigint, bigint, bigint)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, false], 'coupon_redeem: members only');

-- ---------------------------------------------------------------- tax rates and the late-fee policy

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$update payment_settings set tax_rates = '[{"label": "State", "rate_ppm": 88750}, {"label": "City", "rate_ppm": 10000}]',
                  late_fee = '{"kind": "flat", "cents": 2500, "grace_days": 5, "every_days": 30, "max_count": 2, "cap_cents": 4000}' where client_id = (select a from fx)$$,
  'an owner saves tax rates and a late fee');
select throws_ok($$update payment_settings set tax_rates = '[{"label": "State", "rate_ppm": 88750}, {"label": "state", "rate_ppm": 1}]' where client_id = (select a from fx)$$,
  '22023', null, 'each tax rate has its own name');
select throws_ok($$update payment_settings set tax_rates = '[{"label": "Big", "rate_ppm": 300001}]' where client_id = (select a from fx)$$, '22023', null, 'a rate is at most 30%');
select throws_ok($$update payment_settings set late_fee = '{"kind": "percent", "bp": 5001, "grace_days": 0}' where client_id = (select a from fx)$$, '22023', null, 'a late fee is at most 50%');
select throws_ok($$update payment_settings set late_fee = '{"kind": "flat", "cents": 100, "grace_days": 0, "every_days": 7}' where client_id = (select a from fx)$$, '22023', null,
  'a repeating late fee needs its count');
reset role;
select is((select count(*) from audit_log where action = 'settings.payment_settings.update' and client_id = (select a from fx)), 1::bigint, 'the tax and late-fee change is audited');

-- private.late_fee_due: grace, repeat, count and cap
select is(private.late_fee_due(50000, date '2026-10-01', date '2026-10-06', '{"kind": "flat", "cents": 2500, "grace_days": 5}', 0, 0), 0::bigint, 'no fee within the grace days');
select is(private.late_fee_due(50000, date '2026-10-01', date '2026-10-07', '{"kind": "percent", "bp": 150, "grace_days": 5}', 0, 0), 750::bigint, '1.5% of what is due after the grace days');
select is(array[private.late_fee_due(50000, date '2026-10-01', date '2026-11-05', '{"kind": "flat", "cents": 2500, "grace_days": 5, "every_days": 30, "max_count": 2, "cap_cents": 4000}', 1, 2500),
                private.late_fee_due(50000, date '2026-10-01', date '2026-11-06', '{"kind": "flat", "cents": 2500, "grace_days": 5, "every_days": 30, "max_count": 2, "cap_cents": 4000}', 1, 2500),
                private.late_fee_due(50000, date '2026-10-01', date '2027-01-01', '{"kind": "flat", "cents": 2500, "grace_days": 5, "every_days": 30, "max_count": 2, "cap_cents": 4000}', 2, 4000)],
  array[0, 1500, 0]::bigint[], 'the second fee waits 30 days, stops at the cap ($40.00 in all) and at the count');

-- the hourly pass: one draft late fee linked to its open invoice, once; the owner is told with no amount
insert into invoices (client_id, contact_id, provider, status, total_cents, description, due_on, sent_at)
  select a, ana, 'manual', 'open', 50000, 'Old job', (now() at time zone 'America/Chicago')::date - 6, now() from fx; -- sent once the policy was on (fix round 1, I-1)
update fx set parent = (select id from invoices where description = 'Old job');
select is(private.invoice_late_fees(), 1, 'one late fee made');
select is((select row(status, total_cents, title, contact_id = (select ana from fx), late_fee_seq, lines -> 0 ->> 'taxable')::text from invoices where parent_invoice_id = (select parent from fx)),
  '(draft,2500,"Late fee",t,1,false)', 'a draft "Late fee" invoice for $25.00 on the same contact, linked to its invoice');
select is(private.invoice_late_fees(), 0, 'the next run makes nothing more');
select is((select text from notifications where user_id = '11111111-1111-1111-1111-111111111111'),
  format('Late fee %s on %s is ready to send', (select number from invoices where parent_invoice_id = (select parent from fx)), (select number from invoices where id = (select parent from fx))),
  'the owner is told it is ready to send, with no amount');
select ok(exists (select 1 from audit_log where action = 'money.invoices.insert' and object_id = (select id::text from invoices where parent_invoice_id = (select parent from fx))),
  'the new late fee is audited');

-- ---------------------------------------------------------------- carries

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select fee_invoice((select fee from fx), null)$$, '22023', 'This fee was invoiced in another tool.', 'a line invoiced in another tool says so');
reset role;
update deal_fees set invoice_ref = null, status = 'invoiced' where id = (select fee from fx);
insert into invoices (client_id, contact_id, provider, status, total_cents, description, deal_fee_id)
  select fd, (select id from contacts where first_name = 'Fay'), 'manual', 'open', 100000, 'Client fee', fee from fx;
update deal_fees set invoice_id = (select id from invoices where description = 'Client fee') where id = (select fee from fx);
select throws_ok($$update deal_fees set status = 'paid', paid_cents = 100000 where id = (select fee from fx)$$, '22023',
  'This fee has an invoice that is still open. Record the payment on the invoice, or void the invoice first.', 'a fee with a live invoice is not marked paid by hand');

-- the page gives the lines and the parts of the total
update invoices set status = 'open' where id = (select d1 from fx);
set local role service_role;
select invoice_issue_link((select a from fx), (select d1 from fx), sha256(convert_to(repeat('m', 43), 'UTF8')), null);
select is((select jsonb_build_array(v -> 'lines' -> 0, v -> 'money' -> 'discount_bp', v -> 'money' -> 'taxes' -> 0 -> 'cents', v -> 'total_cents')
           from invoice_view(repeat('m', 43), false) v),
  '[{"description": "Furnace tune-up", "quantity": 2, "unit_cents": 15000, "amount_cents": 30000}, 1000, 2396, 31646]'::jsonb, 'the page has the lines, the discount and each tax');
reset role;
select ok(exists (select 1 from audit_log where action = 'money.invoices.update' and object_id = (select d1::text from fx) and after ->> 'status' = 'open'),
  'an invoice''s status change is audited');

select * from finish();
rollback;
