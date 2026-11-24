begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(69);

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

-- Task 36. Fixtures (superuser; rolled back at the end): M = owner of agency 1 (clients A, no pack, Chicago; FD, funding). A has Ana with a
-- deal in a sales pipeline; FD has a deal in its funding pipeline with a $10,000.00 fee line.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, pack_key, created_at, timezone)
  select a.id, v.c, v.p, now() - interval '1 day', 'America/Chicago' from agencies a cross join (values ('A', null), ('FD', 'funding')) v (c, p);
set local engine.bulk = on;
insert into contacts (client_id, first_name, last_name) select id, 'Ana', 'Lopez' from clients;
insert into pipelines (client_id, key, name) select id, case when name = 'FD' then 'business_funding' else 'sales' end, 'Pipeline' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.k, v.kind, v.pos from pipelines p cross join (values ('open_stage', 'open', 1), ('won', 'won', 2)) v (k, kind, pos);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, value_cents)
  select s.client_id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = s.client_id), 'Deal', 100 from pipeline_stages s where s.key = 'open_stage';
set local engine.bulk = off;
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp)
  select o.client_id, o.id, 10000000, 1000 from opportunities o join clients c on c.id = o.client_id where c.name = 'FD';
insert into payment_settings (client_id) select id from clients;

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from clients where name = 'FD') as fd,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ana,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'FD') as fana,
       (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'A') as deal,
       (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'FD') as fdeal,
       (select id from deal_fees) as fee,
       (now() at time zone 'America/Chicago')::date as today;
grant select on fx to authenticated, service_role;

-- an estimate of client A for Ana's deal, $3,000.00 in two lines, valid for 30 days; t is its token
create function pg_temp.est(p_client bigint, p_contact bigint, p_deal bigint, p_status text, p_expires date, p_plan jsonb default null) returns bigint
language sql as $$
  insert into invoices (client_id, contact_id, opportunity_id, provider, status, kind, total_cents, subtotal_cents, lines, description, title,
                        terms, expires_on, split_plan, sent_at)
  values (p_client, p_contact, p_deal, 'manual', p_status, 'estimate', 300000, 300000,
          '[{"description": "Kitchen remodel", "quantity": 1, "unit_cents": 260000, "taxable": false},
            {"description": "Permit", "quantity": 1, "unit_cents": 40000, "taxable": false}]',
          'Kitchen remodel and 1 more', 'Estimate', 'Work starts within two weeks.', p_expires, p_plan,
          case when p_status <> 'draft' then now() end)
  returning id;
$$;
create function pg_temp.tok(p_n text) returns text language sql as $$ select repeat(p_n, 43) $$;
create function pg_temp.issue(p_id bigint, p_n text) returns void language sql as $$
  select estimate_issue_link((select client_id from invoices where id = p_id), p_id, sha256(convert_to(pg_temp.tok(p_n), 'UTF8')), null);
$$;

-- ---------------------------------------------------------------- numbers, shape

insert into invoices (client_id, contact_id, provider, status, total_cents, description) select a, ana, 'manual', 'draft', 1000, 'First' from fx;
create temp table e1 as select pg_temp.est(a, ana, deal, 'open', today + 30) as id from fx;
grant select on e1 to authenticated, service_role;
create temp table e2 as select pg_temp.est(a, ana, deal, 'draft', today + 30) as id from fx;
insert into invoices (client_id, contact_id, provider, status, total_cents, description) select a, ana, 'manual', 'draft', 1000, 'Second' from fx;
select is((select array_agg(number order by id) from invoices where client_id = (select a from fx)),
  array['INV-0001', 'EST-0001', 'EST-0002', 'INV-0002'], 'estimates count on their own, with their own prefix');
select throws_ok($$update payment_settings set estimate_prefix = 'INV-' where client_id = (select a from fx)$$, '23514', null,
  'an estimate prefix that is the invoice prefix is refused');
select lives_ok($$update payment_settings set estimate_prefix = 'QT-', estimate_expiry_days = 14 where client_id = (select a from fx)$$,
  'owners choose the estimate prefix and how long one is valid');
update payment_settings set estimate_prefix = 'EST-' where client_id = (select a from fx);
select throws_ok($$update payment_settings set estimate_expiry_days = 0 where client_id = (select a from fx)$$, '23514', null, 'an estimate is valid 1 to 365 days');
select throws_ok($$update invoices set status = 'paid' where id = (select id from e1)$$, '23514', null, 'an estimate is never paid');
select throws_ok($$update invoices set status = 'accepted' where kind = 'invoice' and client_id = (select a from fx)$$, '23514', null, 'an invoice is never accepted');
select throws_ok($$update invoices set repeat_plan = '{"frequency": "monthly", "interval": 1, "send_days_before": 0}' where id = (select id from e2)$$,
  '23514', null, 'an estimate is never repeated');
select lives_ok($$update invoices set split_plan = '{"deposit_bp": 3000, "count": 2, "first_due": "2026-10-15", "every_days": 30}' where id = (select id from e2)$$,
  'an estimate names the deposit and payments it is paid in');
select throws_ok($$update invoices set deal_fee_id = (select fee from fx) where id = (select id from e2)$$, '23514', null,
  'an estimate never bills a funding fee');
select throws_ok($$update invoices set expires_on = current_date where kind = 'invoice' and client_id = (select a from fx)$$, '23514', null,
  'only an estimate expires');

-- ---------------------------------------------------------------- the link: issued by the server only

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select estimate_issue_link((select a from fx), (select id from e1), sha256('x'), null)$$, '42501', null, 'a member cannot issue an estimate token');
select throws_ok($$select estimate_view(repeat('a', 43))$$, '42501', null, 'a member cannot read an estimate by token');
select throws_ok($$select estimate_decide(repeat('a', 43), 'accept', null)$$, '42501', null, 'a member cannot answer an estimate');
reset role;
select throws_ok($$select estimate_issue_link((select fd from fx), (select id from e1), sha256('x'), null)$$, '22023', null, 'another client''s estimate gets no token');
select throws_ok($$select estimate_issue_link((select a from fx), (select min(id) from invoices where kind = 'invoice'), sha256('x'), null)$$, '22023', null,
  'an invoice gets no estimate token');
select lives_ok($$select pg_temp.issue((select id from e1), 'a')$$, 'the server issues the token');
select lives_ok($$select pg_temp.issue((select id from e2), 'b')$$, 'a draft can hold a token before it is sent');
select is(invoice_view(pg_temp.tok('a'), false), null, 'an estimate''s token never opens an invoice page');

-- ---------------------------------------------------------------- the page

select is(estimate_view(repeat('z', 43)), null, 'an unknown token shows nothing');
select is(estimate_view('short'), null, 'a malformed token shows nothing');
select is(estimate_view(pg_temp.tok('b')), null, 'a draft''s link shows nothing');
select is((select v ->> 'number' || ' ' || (v ->> 'status') || ' ' || (v ->> 'expires_on') || ' ' || (v -> 'business' ->> 'name') || ' ' ||
                  jsonb_array_length(v -> 'lines') || ' ' || (v ->> 'total_cents') from estimate_view(pg_temp.tok('a')) v),
  format('EST-0001 open %s A 2 300000', (select today + 30 from fx)), 'an open estimate shows its business, lines and total');
update invoices set expires_on = (select today - 1 from fx) where id = (select id from e1);
select is(estimate_view(pg_temp.tok('a')) ->> 'status', 'expired', 'a link past its date says it expired');
select is((select status from invoices where id = (select id from e1)), 'open', 'showing the page changes nothing (GET never decides)');

-- ---------------------------------------------------------------- an answer after the date: expired, once

select is(estimate_decide(pg_temp.tok('a'), 'accept', null) ->> 'outcome', 'expired', 'an estimate past its date cannot be accepted');
select is((select status from invoices where id = (select id from e1)), 'expired', 'answering it after its date marks it expired');
select is((select count(*) from private.automation_events where kind = 'estimate.expired'), 1::bigint, 'estimate.expired is emitted once');
select is((select count(*) from invoices where estimate_id = (select id from e1)), 0::bigint, 'an expired estimate makes no invoice');

-- ---------------------------------------------------------------- sent: estimate.sent, never invoice.sent

create temp table e3 as select pg_temp.est(a, ana, deal, 'draft', today + 30) as id from fx;
grant select on e3 to authenticated, service_role;
update invoices set status = 'open', sent_at = now() where id = (select id from e3);
select is((select array_agg(kind) from private.automation_events where kind in ('estimate.sent', 'invoice.sent') and subject_id = (select id from e3)),
  array['estimate.sent'], 'sending an estimate emits estimate.sent, not invoice.sent');
select pg_temp.issue((select id from e3), 'c');

-- ---------------------------------------------------------------- accept: one invoice, the deal won, once

-- Merge 36 (Task 71 D2): a client's rule for an accepted estimate scores the estimate's contact
insert into scoring_rules (client_id, event_kind, points) select a, 'estimate.accepted', 25 from fx;
create temp table acc as select estimate_decide(pg_temp.tok('c'), 'accept', null) as r;
select is((select r ->> 'outcome' from acc), 'accepted', 'the customer accepts');
select is((select status from invoices where id = (select id from e3)), 'accepted', 'the estimate is accepted');
select ok((select decided_at is not null from invoices where id = (select id from e3)), 'when it was accepted is kept');
select is((select format('%s %s %s %s %s %s', kind, status, total_cents, jsonb_array_length(lines), opportunity_id = (select deal from fx), terms)
           from invoices where estimate_id = (select id from e3)),
  'invoice draft 300000 2 t Work starts within two weeks.', 'accepting makes one draft invoice with the estimate''s lines, total, deal and terms');
select is((select (r ->> 'invoice_id')::bigint from acc), (select id from invoices where estimate_id = (select id from e3)), 'the answer names the invoice');
select is((select due_on from invoices where estimate_id = (select id from e3)), (select today + 30 from fx), 'the invoice is due after the client''s default days');
select is((select count(*) from private.automation_events where kind = 'estimate.accepted' and subject_id = (select id from e3)), 1::bigint,
  'estimate.accepted is emitted');
update private.automation_events set processed_at = now() where kind = 'estimate.accepted' and subject_id = (select id from e3);
select is((select score from contact_scores where contact_id = (select ana from fx)), 25, 'the accepted estimate, once the engine processes it, adds the rule''s points to its contact');
select is((select format('%s %s', o.status, o.value_cents) from opportunities o where o.id = (select deal from fx)), 'won 300000',
  'the deal is won, at the estimate''s total');
select ok(exists (select 1 from activities where contact_id = (select ana from fx) and body ->> 'text' = 'Estimate EST-0003 accepted'),
  'the timeline says it was accepted');
select ok(exists (select 1 from notifications where user_id = '11111111-1111-1111-1111-111111111111' and text = 'Estimate EST-0003 was accepted'),
  'the owners are told, with no amount');
select is(estimate_decide(pg_temp.tok('c'), 'accept', null) ->> 'outcome', 'already', 'a second accept changes nothing');
select is(estimate_decide(pg_temp.tok('c'), 'decline', 'Too much') ->> 'outcome', 'already', 'a decline after the accept changes nothing');
select is((select count(*) from invoices where estimate_id = (select id from e3)), 1::bigint, 'still one invoice');
select is((select count(*) from private.automation_events where kind in ('estimate.accepted', 'estimate.declined') and subject_id = (select id from e3)),
  1::bigint, 'still one event');
select ok((estimate_view(pg_temp.tok('c')) -> 'invoice' ->> 'number') is not null, 'the accepted page names its invoice');

-- ---------------------------------------------------------------- accept with a deposit: the invoice is split from the day it is accepted

create temp table e4 as select pg_temp.est(a, ana, null, 'open', today + 30, '{"deposit_bp": 3000, "count": 2, "first_due": "2020-01-01", "every_days": 30}') as id from fx;
select pg_temp.issue((select id from e4), 'd');
select is(estimate_decide(pg_temp.tok('d'), 'accept', null) ->> 'outcome', 'accepted', 'an estimate with a deposit is accepted');
select is((select array_agg(format('%s %s', x.due_on - (select today from fx), x.total_cents) order by x.installment_seq)
           from invoices x join invoices p on p.id = x.installment_of where p.estimate_id = (select id from e4)),
  array['0 90000', '30 105000', '60 105000'], 'its invoice is split: the deposit due the day it is accepted, then the payments');

-- ---------------------------------------------------------------- decline: the reason on the deal, masked

create temp table e5 as select pg_temp.est(a, ana, deal, 'open', null) as id from fx;
select pg_temp.issue((select id from e5), 'e');
select is(estimate_decide(pg_temp.tok('e'), 'decline', '  Too much. My SSN is 123-45-6789  ') ->> 'outcome', 'declined', 'the customer declines');
select is((select status || ' ' || decline_reason from invoices where id = (select id from e5)), 'declined Too much. My SSN is [number removed]',
  'the reason is kept, trimmed, a sensitive number masked');
select ok(exists (select 1 from activities where opportunity_id = (select deal from fx) and type = 'note'
                  and body ->> 'text' = 'Estimate EST-0005 declined. Their reason: Too much. My SSN is [number removed]'), 'the deal has a note with the reason');
select is((select count(*) from private.automation_events where kind = 'estimate.declined' and subject_id = (select id from e5)), 1::bigint, 'estimate.declined is emitted');
select is((select count(*) from invoices where estimate_id = (select id from e5)), 0::bigint, 'a declined estimate makes no invoice');

-- ---------------------------------------------------------------- the hourly expiry, on the client's local date

create temp table e6 as select pg_temp.est(a, ana, null, 'open', today - 1) as id from fx;
select is(private.estimate_expiry_sweep(), 1, 'an open estimate past its date expires');
select is(private.estimate_expiry_sweep(), 0, 'once');

-- ---------------------------------------------------------------- a funding client: no funding deal is moved, its value stays

create temp table e7 as select pg_temp.est(fd, fana, fdeal, 'open', null) as id from fx;
select pg_temp.issue((select id from e7), 'f');
select is(estimate_decide(pg_temp.tok('f'), 'accept', null) ->> 'outcome', 'accepted', 'a funding client''s estimate is accepted');
select is((select format('%s %s', o.status, o.value_cents) from opportunities o where o.id = (select fdeal from fx)), 'open 100',
  'a funding deal is never moved by an estimate, and its value stays (EN159)');


-- ---------------------------------------------------------------- fix round 1 (task-36-review.md)

-- C-1: no path can put a pay link on an estimate
select throws_ok($$update invoices set provider_invoice_id = 'in_x' where id = (select id from e2)$$, '23514', null, 'an estimate never holds a provider invoice');
select throws_ok($$update invoices set hosted_url = 'https://pay.example.test/x' where id = (select id from e2)$$, '23514', null, 'an estimate never holds a pay link');

-- M-4: an answer after Withdraw changes nothing
create temp table e8 as select pg_temp.est(a, ana, null, 'open', null) as id from fx;
select pg_temp.issue((select id from e8), 'g');
update invoices set status = 'void' where id = (select id from e8);
select is(estimate_decide(pg_temp.tok('g'), 'accept', null) ->> 'outcome', 'void', 'a withdrawn estimate is not accepted');
select is((select count(*) from invoices where estimate_id = (select id from e8)), 0::bigint, 'it makes no invoice');

-- I-1: a deal that already has another payment request is held for review; one with none is not
select is((select r ->> 'review' from acc), 'false', 'a deal with no other payment request is not held');
create temp table e12 as select pg_temp.est(a, ana, deal, 'open', null) as id from fx;
select pg_temp.issue((select id from e12), 'h');
select is(estimate_decide(pg_temp.tok('h'), 'accept', null) ->> 'review', 'true', 'a deal that already has an invoice is held for review');

-- I-3 and M-4: the coupon's use follows the money; the made invoice carries every money part exactly; declined uses stop counting
insert into coupons (client_id, code, kind, value, max_redemptions) select a, 'SAVE5', 'fixed', 500, 1 from fx;
create function pg_temp.money_est(p_n text) returns bigint language sql as $$
  with e as (
    insert into invoices (client_id, contact_id, provider, status, kind, total_cents, subtotal_cents, lines, description, title, discount,
                          discount_cents, coupon_id, coupon_code, coupon_cents, taxes, tax_cents, tax_inclusive, sent_at)
    select a, ana, 'manual', 'open', 'estimate', 97443, 100000, '[{"description": "Furnace", "quantity": 1, "unit_cents": 100000, "taxable": true}]',
           'Furnace', 'Estimate', '{"kind": "percent", "bp": 1000}', 10000, (select id from coupons), 'SAVE5', 500,
           '[{"label": "State", "rate_ppm": 88750, "cents": 7943}]', 7943, false, now()
    from fx returning id)
  select id from e;
$$;
create temp table e9 as select pg_temp.money_est('i') as id;
create temp table e10 as select pg_temp.money_est('j') as id;
insert into coupon_redemptions (client_id, coupon_id, contact_id, invoice_id)
  select a, (select id from coupons), ana, x.id from fx cross join (select id from e9 union all select id from e10) x;
select pg_temp.issue((select id from e9), 'i');
select pg_temp.issue((select id from e10), 'j');
select is(estimate_decide(pg_temp.tok('i'), 'accept', null) ->> 'outcome', 'accepted', 'an estimate with a discount, coupon and tax is accepted');
select is((select format('%s %s %s %s %s %s %s %s %s', v.discount, v.discount_cents, v.coupon_id = (select id from coupons), v.coupon_code, v.coupon_cents,
                         v.taxes, v.tax_cents, v.tax_inclusive, v.total_cents)
           from invoices v where v.estimate_id = (select id from e9)),
  format('%s 10000 t SAVE5 500 %s 7943 f 97443', '{"bp": 1000, "kind": "percent"}', '[{"cents": 7943, "label": "State", "rate_ppm": 88750}]'),
  'its invoice carries the discount, the coupon, each tax and the total exactly');
select is((select array_agg(r.invoice_id) from coupon_redemptions r where r.coupon_id = (select id from coupons) and r.invoice_id in
            (select id from e9 union all select v.id from invoices v where v.estimate_id = (select id from e9))),
  array[(select v.id from invoices v where v.estimate_id = (select id from e9))], 'the coupon''s use moves to the invoice the estimate made');
select is(estimate_decide(pg_temp.tok('j'), 'decline', null) ->> 'outcome', 'declined', 'the other estimate is declined');
update coupons set max_redemptions = 2;
insert into invoices (client_id, contact_id, provider, status, total_cents, description) select a, ana, 'manual', 'draft', 1000, 'Draft' from fx;
create temp table d1 as select max(id) as id from invoices where description = 'Draft';
grant select on d1, e9, e10 to authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is(coupon_redeem((select id from coupons), (select ana from fx), (select id from d1)), true,
  'a declined estimate''s use no longer counts toward the coupon''s limit');
reset role;

-- M-2: a status-only client's decline note keeps the reason on the estimate (EN10)
create temp table e11 as select pg_temp.est(fd, fana, fdeal, 'open', null) as id from fx;
select pg_temp.issue((select id from e11), 'k');
select is(estimate_decide(pg_temp.tok('k'), 'decline', '$4,800 is too much') ->> 'outcome', 'declined', 'a funding client''s estimate is declined');
select ok(exists (select 1 from activities where opportunity_id = (select fdeal from fx) and type = 'note'
                  and body ->> 'text' = 'Estimate EST-0002 declined. Their reason is on the estimate.'), 'its note leaves the reason on the estimate');

select * from finish();
rollback;
