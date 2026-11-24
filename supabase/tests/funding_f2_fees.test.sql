begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(112);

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

-- F2-A (funding F-2 spec §5.2 (d) to (g), §5.6): the fee line's due date, the late fee (counted in business days, stopped on the day the
-- fee itself is paid, added only by a press), payments added under a row lock, the one allowed step back (fee_payment_correct), void lines
-- counted as no fee, and Fees owed. Fixtures (superuser; rolled back at the end). Agency 1: M its owner, D an admin, S staff with no grant,
-- G staff with the money grant (S and G assigned to both clients). Client K (funding, Chicago, internal plan: every module): contact Dana,
-- whose fee consent is the fee agreement's terms (10% of the funded amount, due in 2 business days, $25 a business day late up to 100).
-- Client N (funding, no plan: no lender hub): Nia with the same terms, Ola with an older consent (10% of the net disbursed, no due date).
-- Every K fee line is $6,000 (10% of $60,000 funded) on Dana's consent; due Nov 25, 2026 and billed Nov 23 unless its row says otherwise.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('55555555-5555-5555-5555-555555555555', 'admin'), ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.n, 'funding', 'America/Chicago', now() - interval '1 day' from agencies a cross join (values ('K'), ('N')) v (n);
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients where name = 'K';
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, u.u::uuid from clients c, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) u (u);
insert into client_grants (client_id, user_id, kind) select id, '66666666-6666-6666-6666-666666666666', 'money' from clients;
insert into contacts (client_id, first_name, last_name)
  select c.id, v.f, 'Wells' from clients c join (values ('K', 'Dana'), ('N', 'Nia'), ('N', 'Ola')) v (cn, f) on v.cn = c.name;
insert into companies (client_id, name) select id, 'Brightline' from clients where name = 'K';
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, 'fee_terms', 'Fee terms', 'Fee terms text', sha256(convert_to('Fee terms text', 'UTF8')), '11111111-1111-1111-1111-111111111111' from clients;
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select t.client_id, k.id, 'fee_terms', t.id, t.body_sha256, 'granted',
         case when k.first_name = 'Ola' then '{"fee_bp": 1000, "fee_basis": "net_disbursed"}'
              else '{"fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1}' end::jsonb,
         now() - interval '6 years'
  from authorization_texts t join contacts k on k.client_id = t.client_id;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p cross join (values ('closing', 1, 'open'), ('funded', 2, 'won')) v (k, pos, kind);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom, company_id)
  select c.id, p.id, s.id, k.id, v.n, '{"product": "Term loan"}', case when v.n = 'owed_old' then co.id end
  from (values ('K', 'Dana', 'seq'), ('K', 'Dana', 'late'), ('K', 'Dana', 'cap'), ('K', 'Dana', 'paid27'), ('K', 'Dana', 'part'), ('K', 'Dana', 'race'),
               ('K', 'Dana', 'correct'), ('K', 'Dana', 'paidl'), ('K', 'Dana', 'voidl'), ('K', 'Dana', 'fresh'), ('K', 'Dana', 'owed_old'),
               ('K', 'Dana', 'unbilled'), ('K', 'Dana', 'confirm_void'), ('K', 'Dana', 'confirm_live'), ('K', 'Dana', 'lock_void'),
               ('K', 'Dana', 'lock_live'), ('K', 'Dana', 'voidme'), ('K', 'Dana', 'future'), ('K', 'Dana', 'recorrect'),
               ('N', 'Nia', 'mark'), ('N', 'Ola', 'old_mark'), ('N', 'Nia', 'nohub_void'), ('N', 'Nia', 'remark_void')) v (cn, who, n)
  join clients c on c.name = v.cn
  join pipelines p on p.client_id = c.id
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'closing'
  join contacts k on k.client_id = c.id and k.first_name = v.who
  left join companies co on co.client_id = c.id;
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp, basis, authorization_id, status, invoiced_on, due_on, paid_on, paid_cents, late_stops_on)
  select o.client_id, o.id, 6000000, 1000, 'funded_amount', a.id,
         case when o.name in ('unbilled', 'owed_old') then 'to_invoice' when o.name in ('paidl', 'confirm_live', 'lock_live') then 'paid'
              when o.name in ('voidl', 'confirm_void', 'lock_void', 'nohub_void', 'remark_void') then 'void' else 'invoiced' end,
         case when o.name not in ('unbilled', 'owed_old') then date '2026-11-23' end,
         case when o.name = 'part' then null when o.name in ('fresh', 'owed_old', 'future') then date '2026-10-01' else date '2026-11-25' end,
         case when o.name in ('paidl', 'confirm_live', 'lock_live') then date '2026-11-24' end,
         case when o.name in ('paidl', 'confirm_live', 'lock_live') then 600000 end,
         case when o.name in ('paidl', 'confirm_live', 'lock_live') then date '2026-11-24' end
  from opportunities o join authorizations a on a.client_id = o.client_id and a.contact_id = o.contact_id
  where o.name not in ('mark', 'old_mark');
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, 'funding_confirmation', 'funding-confirmation-1.pdf', 'application/pdf', 1, 'stored', 'staff', '2026-11-09', o.client_id || '/' || gen_random_uuid()
  from opportunities o where o.name in ('mark', 'old_mark', 'remark_void');

-- fix round 1 (EN894, minor 3): a late fee never counts a day that has not come yet, so the client's today is pinned to Mon Dec 8, 2026, the
-- day §5.6's staff press Mark paid (as funding_f1_items_held_latest.test.sql pins it); rolled back with the file. Mark funded keeps
-- its own today (the funded day is today or earlier on the real calendar).
create or replace function private.client_today(p_client_id bigint) returns date language sql stable set search_path = '' as $$ select date '2026-12-08' $$;

create temp table fx as
select (select id from clients where name = 'K') as k, (select id from clients where name = 'N') as n,
       private.client_today((select id from clients where name = 'K')) as today;
grant select on fx to authenticated;
-- fee(deal name): its fee line's id; deal(name): the deal's id
create function pg_temp.fee(p_name text) returns bigint language sql as $$
  select f.id from public.deal_fees f join public.opportunities o on o.id = f.opportunity_id where o.name = p_name
$$;
create function pg_temp.deal(p_name text) returns bigint language sql as $$ select o.id from public.opportunities o where o.name = p_name $$;
create function pg_temp.line(p_name text) returns public.deal_fees language sql as $$
  select f.* from public.deal_fees f join public.opportunities o on o.id = f.opportunity_id where o.name = p_name
$$;
grant execute on function pg_temp.fee(text), pg_temp.deal(text) to authenticated;
-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.m() returns void language sql as $$ select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2') $$;

-- ---------------------------------------------------------------- the late-fee twin (G3)

-- late-fee.json, the twin's fixture (tests/unit/funding/money.test.ts holds this literal to the file)
select is(private.funding_late_cents(v.days, jsonb_build_object('late_cents_per_business_day', v.per_day, 'late_max_business_days', v.max_days)), v.cents::bigint,
          format('%s days at %s up to %s', v.days, v.per_day, v.max_days)) from (values
  -- the late fees
  (0, 2500, 100, 0),
  (1, 2500, 100, 2500),
  (3, 2500, 100, 7500),
  (100, 2500, 100, 250000),
  (101, 2500, 100, 250000),
  (365, 100000, 365, 36500000),
  (5, 1, 1, 1)
) v (days, per_day, max_days, cents);

-- ---------------------------------------------------------------- business days (G4)

select is(private.business_days_between('2026-11-25', '2026-12-01'), 3, 'Nov 25 to Dec 1 is 3 business days (Thanksgiving, Nov 26, is none)');
select is(private.business_days_between('2026-12-24', '2026-12-28'), 1, 'Dec 24 to Dec 28 is 1 business day (Christmas and the weekend are none)');
select is(private.business_days_between('2026-12-31', '2027-01-04'), 1, 'Dec 31 to Jan 4 is 1 business day (New Year''s Day is none)');
select is(private.business_days_between('2027-01-15', '2027-01-19'), 1, 'Jan 15 to Jan 19, 2027 is 1 business day (MLK Day, Jan 18, is none)');
select is(private.business_days_between('2026-11-25', '2026-11-25'), 0, 'a day to itself is no business day');
select is(private.business_days_between('2026-12-01', '2026-11-25'), 0, 'a day before the start is no business day');
select is(private.add_business_days('2026-11-23', 2), date '2026-11-25', 'funded Mon Nov 23, 2026: due 2 business days later, Nov 25');

-- ---------------------------------------------------------------- the late fee as counted (funding_fee_late)

select is((private.funding_fee_late(pg_temp.fee('late'), '2026-11-25')).total_cents, 0::bigint, 'no late fee on the due date');
select is((select row(x.days, x.total_cents)::text from private.funding_fee_late(pg_temp.fee('late'), '2026-12-01') x), '(3,7500)',
  '$75 on Dec 1: 3 business days late');
select is((select row(x.days, x.total_cents)::text from private.funding_fee_late(pg_temp.fee('late'), private.add_business_days('2026-11-25', 100)) x),
  '(100,250000)', '$2,500 at 100 business days late');
select is((select row(x.days, x.total_cents)::text from private.funding_fee_late(pg_temp.fee('late'), private.add_business_days('2026-11-25', 101)) x),
  '(100,250000)', '... and still $2,500 at 101: counting stops at 100 business days');
select is((select row(x.days, x.total_cents)::text from private.funding_fee_late(pg_temp.fee('part'), '2027-06-01') x), '(0,0)',
  'a line with no due date has no late fee');

-- a client who paid on Nov 27, recorded on Dec 5: the fee itself paid on Nov 27 stops the count there
select pg_temp.m();
select lives_ok($$select fee_update(pg_temp.fee('paid27'), null, 'paid', null, '2026-11-23', '2026-11-27', 600000)$$, 'the $6,000 paid on Nov 27 is recorded on Dec 5');
reset role;
select is((pg_temp.line('paid27')).late_stops_on, date '2026-11-27', 'the late count stops on the day the fee itself was paid');
select is((select row(x.days, x.total_cents)::text from private.funding_fee_late(pg_temp.fee('paid27'), '2026-12-05') x), '(1,2500)',
  'so the late fee as of Dec 5 is $25 (1 business day), not $150');

-- ---------------------------------------------------------------- fee_late_add

select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select throws_ok($$select fee_late_add(pg_temp.fee('late'), '2026-12-01')$$, '42501', null, 'staff without the money grant cannot add a late fee');
reset role;
select pg_temp.m();
select throws_ok($$select fee_late_add(pg_temp.fee('late'), '2026-11-25')$$, '22023', 'No new late fee is due.', 'nothing to add on the due date');
select is(fee_late_add(pg_temp.fee('late'), '2026-12-01'), 7500::bigint, 'the owner adds the $75 late fee as of Dec 1');
select throws_ok($$select fee_late_add(pg_temp.fee('late'), '2026-12-01')$$, '22023', 'No new late fee is due.', 'pressed again: nothing new');
select throws_ok($$select fee_late_add(pg_temp.fee('late'), '2026-11-30')$$, '22023', 'No new late fee is due.', 'an earlier day never lowers it');
select throws_ok($$select fee_late_add(pg_temp.fee('paidl'), '2026-12-01')$$, '22023', 'This fee is paid or void, so no late fee can be added.', 'refused on a paid line');
select throws_ok($$select fee_late_add(pg_temp.fee('voidl'), '2026-12-01')$$, '22023', 'This fee is paid or void, so no late fee can be added.', 'refused on a void line');
select ok(fee_late_add(pg_temp.fee('fresh')) > 0, 'with no day given, a late fee is added');
reset role;
select is((pg_temp.line('fresh')).late_fee_cents, (select (private.funding_fee_late(pg_temp.fee('fresh'), today)).total_cents from fx),
  '... the late fee so far as of the client''s today');
-- fix round 1 (EN894, minor 3): a day that has not come yet charges only up to today
select pg_temp.m();
select ok(fee_late_add(pg_temp.fee('future'), '2027-06-01') > 0, 'a late fee asked as of a day not come yet');
reset role;
select is((pg_temp.line('future')).late_fee_cents, (select (private.funding_fee_late(pg_temp.fee('future'), today)).total_cents from fx),
  '... is the late fee so far as of the client''s today, no day after it');
select is((pg_temp.line('late')).late_fee_cents, 7500::bigint, 'the line now carries the $75 late fee');
select is((select count(*) from activities where opportunity_id = pg_temp.deal('late') and type = 'system' and body ->> 'text' = 'A late fee was added to our fee.'),
  1::bigint, 'an activity says a late fee was added, with no amount in it (G8: every member reads the history)');

-- ---------------------------------------------------------------- fee_update: part payments and payments never lowered

select pg_temp.m();
select lives_ok($$select fee_update(pg_temp.fee('part'), null, 'paid', 'FA-1', '2026-11-23', '2026-11-20', 300000)$$, 'a $3,000 payment recorded as paid');
reset role;
select is((select row(f.status, f.paid_cents, f.paid_on)::text from deal_fees f where f.id = pg_temp.fee('part')), '(invoiced,300000,2026-11-20)',
  'a part payment keeps the line Billed, saved with its day');
select pg_temp.m();
select lives_ok($$select fee_update(pg_temp.fee('part'), null, 'paid', 'FA-1', '2026-11-23', '2026-11-21', 600000)$$, 'the total reaches the fee');
reset role;
select is((pg_temp.line('part')).status, 'paid', 'at owed 0 the line turns Paid');
select pg_temp.m();
select throws_ok($$select fee_update(pg_temp.fee('part'), null, 'paid', 'FA-1', '2026-11-23', '2026-11-21', 500000)$$, '22023', null,
  'fee_update never lowers what was paid (Correct the payment does)');
-- fix round 1 (EN894, I3): a fee is voided only by Void this fee, with its reason
select throws_ok($$select fee_update(pg_temp.fee('unbilled'), null, 'void', null, null, null, null)$$, '22023', 'Void a fee with Void this fee, by an owner or admin.',
  'fee_update never voids a fee');
reset role;

-- ---------------------------------------------------------------- the Nov 27 / Dec 8 / Dec 10 sequence

-- due Nov 25; on Dec 8 staff press Mark paid with "Paid on" Nov 27: the warning, then Add the late fee first, then the $6,000
select pg_temp.m();
select is(fee_payment_add(pg_temp.fee('seq'), 600000, '2026-11-27'), '{"saved": false, "late_cents": 2500}'::jsonb,
  'Mark paid warns first: a $25 late fee as of Nov 27 is not added yet');
reset role;
select is((pg_temp.line('seq')).paid_cents, null, 'and saves nothing');
select pg_temp.m();
select is(fee_late_add(pg_temp.fee('seq'), '2026-11-27'), 2500::bigint, 'Add the late fee first adds $25 (fee_late_add on Nov 27)');
select is(fee_payment_add(pg_temp.fee('seq'), 600000, '2026-11-27'), '{"saved": true, "status": "invoiced", "owed_cents": 2500}'::jsonb,
  'the $6,000 is saved; $25 is still owed');
reset role;
select is((select row(f.status, f.paid_cents, f.late_stops_on)::text from deal_fees f where f.id = pg_temp.fee('seq')), '(invoiced,600000,2026-11-27)',
  'the line stays Billed, the late count stopped on Nov 27');
-- EN895: a paid day after the client's today is refused, through both payment functions
select pg_temp.m();
select throws_ok($$select fee_payment_add(pg_temp.fee('seq'), 2500, '2026-12-09')$$, '22023', 'That day has not come yet.',
  'on Dec 8, a payment dated Dec 9 is refused');
select throws_ok($$select fee_payment_correct(pg_temp.fee('seq'), 600000, '2026-12-09', 'The day was later')$$, '22023', 'That day has not come yet.',
  '... and so is a correction dated Dec 9');
reset role;
-- the $25 arrives on Dec 10, and staff record it that day
create or replace function private.client_today(p_client_id bigint) returns date language sql stable set search_path = '' as $$ select date '2026-12-10' $$;
select pg_temp.m();
select is(fee_payment_add(pg_temp.fee('seq'), 2500, '2026-12-10'), '{"saved": true, "status": "paid", "owed_cents": 0}'::jsonb, 'the $25 paid Dec 10');
reset role;
create or replace function private.client_today(p_client_id bigint) returns date language sql stable set search_path = '' as $$ select date '2026-12-08' $$;
select is((select row(f.status, f.paid_cents, f.paid_on, f.late_stops_on)::text from deal_fees f where f.id = pg_temp.fee('seq')),
  '(paid,602500,2026-12-10,2026-11-27)', 'Paid: $6,025 by Dec 10, the late count still stopped on Nov 27');
select pg_temp.m();
select is((select s.fees_collected_cents from funding_money_stats((select k from fx), '2026-12-10', '2026-12-10') s), 602500::bigint,
  '"Fees collected" counts the late fee paid');
select throws_ok($$select fee_payment_add(pg_temp.fee('seq'), 100, '2026-12-08')$$, '22023', 'This fee is paid or void, so no payment can be added.',
  'no payment on a paid line');
reset role;

-- ---------------------------------------------------------------- a late fee added before a late-recorded payment is capped

select pg_temp.m();
select is(fee_late_add(pg_temp.fee('cap'), '2026-12-05'), 15000::bigint, 'a $150 late fee added on Dec 5');
-- fix round 1 (EN894, I1): $6,150 was owed before the cap; paid on Nov 27, only $6,025 is
select throws_ok($$select fee_payment_add(pg_temp.fee('cap'), 615000, '2026-11-27')$$, '22023', 'That is more than is owed: as of the day paid, $6,025 is owed.',
  'a payment above what is owed once the late fee is capped is refused');
select is(fee_payment_add(pg_temp.fee('cap'), 600000, '2026-11-27'), '{"saved": true, "status": "invoiced", "owed_cents": 2500}'::jsonb,
  'then the fee recorded as paid on Nov 27, with no warning');
reset role;
select is((pg_temp.line('cap')).late_fee_cents, 2500::bigint, 'the late fee is capped at $25: no day after the client paid is charged');

-- ---------------------------------------------------------------- fee_payment_add: added in SQL under a row lock

select pg_temp.m();
select lives_ok($$select fee_payment_add(pg_temp.fee('race'), 100000, '2026-11-20')$$, 'a first payment of $1,000');
select lives_ok($$select fee_payment_add(pg_temp.fee('race'), 150000, '2026-11-21')$$, 'a second of $1,500');
reset role;
select is((select row(f.paid_cents, f.paid_on, f.status)::text from deal_fees f where f.id = pg_temp.fee('race')), '(250000,2026-11-21,invoiced)',
  'both amounts are added (two at once: tests/integration/funding-money.test.ts)');
select ok(pg_get_functiondef('public.fee_payment_add(bigint, bigint, date, boolean)'::regprocedure) ~* 'for update',
  'fee_payment_add locks the line before it adds');
select pg_temp.m();
select throws_ok($$select fee_payment_add(pg_temp.fee('unbilled'), 100000, '2026-11-20')$$, '22023', 'Record the bill you sent first.', 'no payment before the bill is recorded');
select throws_ok($$select fee_payment_add(pg_temp.fee('race'), 350001, '2026-11-22')$$, '22023', 'That is more than is owed: as of the day paid, $3,500 is owed.',
  'no more than is owed, with the figure');
select throws_ok($$select fee_payment_add(pg_temp.fee('race'), 0, '2026-11-22')$$, '22023', null, 'an amount above zero');
select is(fee_payment_add(pg_temp.fee('race'), 350000, '2026-11-22', true), '{"saved": true, "status": "paid", "owed_cents": 0}'::jsonb,
  'Save without it: saved with no late fee check');
reset role;
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select throws_ok($$select fee_payment_add(pg_temp.fee('late'), 100, '2026-11-20')$$, '42501', null, 'staff without the money grant cannot add a payment');
reset role;

-- ---------------------------------------------------------------- fee_payment_correct: owners and admins, with a reason

select pg_temp.m();
select lives_ok($$select fee_payment_add(pg_temp.fee('correct'), 600000, '2026-11-20')$$, 'the fee paid in full on Nov 20');
reset role;
select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select throws_ok($$select fee_payment_correct(pg_temp.fee('correct'), 400000, '2026-11-20', 'Typed wrong')$$, 'CR007', 'Ask an owner or admin to correct a payment.',
  'staff with the money grant cannot correct a payment');
reset role;
select pg_temp.m();
select throws_ok($$select fee_payment_correct(pg_temp.fee('correct'), 400000, '2026-11-20', '  ')$$, '22023', null, 'a correction needs a reason');
select throws_ok($$select fee_payment_correct(pg_temp.fee('unbilled'), 0, '2026-11-20', 'Typed wrong')$$, '22023', null, 'only a paid or part-paid line is corrected');
select lives_ok($$select fee_payment_correct(pg_temp.fee('correct'), 600000, '2026-11-19', 'The day was Nov 19')$$, 'corrected to the full amount on another day');
reset role;
select is((select row(f.status, f.paid_cents, f.paid_on)::text from deal_fees f where f.id = pg_temp.fee('correct')), '(paid,600000,2026-11-19)',
  'still Paid: nothing is owed, so it does not step back');
select pg_temp.m();
select lives_ok($$select fee_payment_correct(pg_temp.fee('correct'), 400000, '2026-11-19', 'Only part of it arrived')$$, 'corrected to $4,000');
reset role;
select is((select row(f.status, f.paid_cents, f.late_stops_on)::text from deal_fees f where f.id = pg_temp.fee('correct')), '(invoiced,400000,)',
  'back to Billed with $2,000 owed, and the late count no longer stopped');
select is((select count(*) from activities where opportunity_id = pg_temp.deal('correct') and type = 'system'
           and body ->> 'text' = 'A fee payment was corrected: Only part of it arrived'), 1::bigint, 'the reason is written to the activity');
select pg_temp.as('55555555-5555-5555-5555-555555555555', 'aal2');
select lives_ok($$select fee_payment_correct(pg_temp.fee('correct'), 600000, '2026-11-19', 'The rest was found')$$, 'an admin corrects it too');
reset role;
select is((pg_temp.line('correct')).status, 'paid', '... and the line is Paid again');
-- fix round 1 (EN894, minor 4): a corrected paid day moves late_stops_on earlier, and the late fee with it, never later
select pg_temp.m();
select is(fee_late_add(pg_temp.fee('recorrect'), '2026-12-05'), 15000::bigint, 'a $150 late fee added on Dec 5');
select is(fee_payment_add(pg_temp.fee('recorrect'), 600000, '2026-12-01', true), '{"saved": true, "status": "invoiced", "owed_cents": 7500}'::jsonb,
  'the fee recorded as paid on Dec 1: the late fee capped at $75');
select lives_ok($$select fee_payment_correct(pg_temp.fee('recorrect'), 600000, '2026-11-27', 'It was paid earlier')$$, 'the paid day corrected to Nov 27');
reset role;
select is((select row(f.late_stops_on, f.late_fee_cents, f.status)::text from deal_fees f where f.id = pg_temp.fee('recorrect')), '(2026-11-27,2500,invoiced)',
  'the late count now stops on Nov 27, and the late fee is $25');
select pg_temp.m();
select lives_ok($$select fee_payment_correct(pg_temp.fee('recorrect'), 600000, '2026-12-03', 'Typed the wrong day')$$, 'corrected to a later day');
reset role;
select is((select row(f.late_stops_on, f.late_fee_cents)::text from deal_fees f where f.id = pg_temp.fee('recorrect')), '(2026-11-27,2500)',
  '... the late count never moves later');
-- every other step back from paid is still refused
select throws_ok($$update deal_fees set status = 'invoiced' where id = pg_temp.fee('paidl')$$, '22023', 'A fee cannot go from paid to invoiced.',
  'a direct paid to invoiced is refused, whoever writes');
select pg_temp.m();
select throws_ok($$select fee_update(pg_temp.fee('paidl'), null, 'invoiced', null, '2026-11-23', '2026-11-24', 600000)$$, '22023', 'A fee cannot go from paid to invoiced.',
  '... and through fee_update');
reset role;

-- ---------------------------------------------------------------- fee_void: owners and admins, with a reason

select pg_temp.as('66666666-6666-6666-6666-666666666666', 'aal2');
select throws_ok($$select fee_void(pg_temp.fee('voidme'), 'Funded elsewhere')$$, 'CR007', 'Ask an owner or admin to void a fee.', 'staff cannot void a fee');
reset role;
select pg_temp.m();
select throws_ok($$select fee_void(pg_temp.fee('voidme'), '')$$, '22023', null, 'voiding needs a reason');
select lives_ok($$select fee_void(pg_temp.fee('voidme'), 'Funded elsewhere')$$, 'the owner voids the fee with a reason');
select throws_ok($$select fee_void(pg_temp.fee('voidme'), 'Again')$$, '22023', 'This fee is already void.', 'a void line stays void');
reset role;
select is((pg_temp.line('voidme')).status, 'void', 'the line is void');
select is((select count(*) from activities where opportunity_id = pg_temp.deal('voidme') and body ->> 'text' = 'Our fee was voided: Funded elsewhere'), 1::bigint,
  'the reason is written to the activity');

-- ---------------------------------------------------------------- void lines count as no fee

-- Mark funded's no-hub check: before F2-A a void line marked the open deal funded already ("exists"); now the deal is marked as new
select pg_temp.m();
select throws_ok($$select deal_mark_funded(pg_temp.deal('nohub_void'), null, '2026-11-09', 6000000, 6000000)$$, 'CR025', null,
  'a void line is no fee in Mark funded''s no-hub check: the deal is marked as new (here, the confirmation is missing)');
select lives_ok($$select statement_figure_confirm(pg_temp.deal('confirm_void'), 'positions', 1, null, false, null, now())$$,
  'statement_figure_confirm: a void line does not lock the figures');
select throws_ok($$select statement_figure_confirm(pg_temp.deal('confirm_live'), 'positions', 1, null, false, null, now())$$, 'CR033', null,
  '... a live one does');
reset role;
select lives_ok($$update opportunities set custom = custom || '{"funded_amount": 100}' where id = pg_temp.deal('lock_void')$$,
  'lock_funded_figures: a void line does not lock the figures');
select throws_ok($$update opportunities set custom = custom || '{"funded_amount": 100}' where id = pg_temp.deal('lock_live')$$, 'CR033', null, '... a live one does');

-- fix round 1 (EN894, minor 1): marked again with a void line, no new line is made, and Mark funded says so
select pg_temp.m();
select is(deal_mark_funded(pg_temp.deal('remark_void'), null, '2026-11-09', 6000000, 6000000) ->> 'fee', 'fee_void',
  'a deal whose fee line is void is marked funded with no new fee line, and says it is void');
reset role;
select is((select array_agg(f.status) from deal_fees f where f.opportunity_id = pg_temp.deal('remark_void')), array['void'], '... its one fee line stays void');

-- ---------------------------------------------------------------- Mark funded sets the due date

-- EN901 (I1): Nia's older 3% fee (7 years ago), revoked 5 years ago, after her fee agreement (6 years ago): the revocation is another fee's,
-- so the agreement stays the fee consent in force and Mark funded makes its 10% line below
with other as (insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
               select t.client_id, k.id, 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_bp": 300, "fee_basis": "funded_amount"}', now() - interval '7 years'
               from authorization_texts t join contacts k on k.client_id = t.client_id and k.first_name = 'Nia' returning id, client_id, contact_id)
insert into authorizations (client_id, contact_id, kind, status, revokes_id, scope, captured_at)
select client_id, contact_id, 'fee_terms', 'revoked', id, '{"fee_bp": 300, "fee_basis": "funded_amount"}', now() - interval '5 years' from other;
select is((select a.scope ->> 'fee_bp' from authorizations a
           where a.id = private.authorization_in_force((select n from fx), (select id from contacts where first_name = 'Nia'), 'fee_terms', '{}')),
  '1000', 'I1: another fee''s later revocation leaves Nia''s fee agreement the fee consent in force');
select pg_temp.m();
select lives_ok($$select deal_mark_funded(pg_temp.deal('mark'), null, '2026-11-09', 6000000, 5800000)$$, 'Nia''s deal is marked funded on Mon Nov 9, 2026');
select lives_ok($$select deal_mark_funded(pg_temp.deal('old_mark'), null, '2026-11-09', 6000000, 5800000)$$, 'Ola''s too');
reset role;
select is((select row(f.amount_cents, f.due_on, f.late_fee_cents, f.late_stops_on)::text from deal_fees f where f.id = pg_temp.fee('mark')),
  '(600000,2026-11-12,0,)', 'the fee agreement''s line: $6,000 due Nov 12, 2 business days later (Veterans Day, Nov 11, is none)');
select is((pg_temp.line('old_mark')).due_on, null, 'an older consent names no due days: no due date, so no late fee');

-- ---------------------------------------------------------------- Fees owed

select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select throws_ok($$select * from funding_fees_owed((select k from fx))$$, 'CR007', null, 'a member without the money grant cannot read Fees owed');
reset role;
select pg_temp.m();
select is((select array_agg(o.name order by o.name) from funding_fees_owed((select k from fx)) w join opportunities o on o.id = w.opportunity_id),
  array['cap', 'fresh', 'future', 'late', 'owed_old', 'recorrect', 'unbilled']::text[], 'every line not paid or void');
select is((select array_agg(w.due_on order by w.ordinality) from funding_fees_owed((select k from fx)) with ordinality w),
  array['2026-10-01', '2026-10-01', '2026-10-01', '2026-11-25', '2026-11-25', '2026-11-25', '2026-11-25']::date[], '... oldest due first');
-- fix round 1 (EN894, minor 2): HQ's "Fees outstanding" agrees with Fees owed: the fee plus the late fee added, less what was paid
select is((select s.fees_outstanding_cents from funding_money_stats((select k from fx), '2026-01-01', '2026-12-31') s),
  (select sum(w.owed_cents)::bigint from funding_fees_owed((select k from fx)) w), '"Fees outstanding" is the sum of what Fees owed lists');
select is((select row(w.business, w.status, w.amount_cents, w.owed_cents, w.due_on)::text from funding_fees_owed((select k from fx)) w where w.opportunity_id = pg_temp.deal('owed_old')),
  '(Brightline,to_invoice,600000,600000,2026-10-01)', 'a row: the business, the status, the fee, what is owed and the due date');
select is((select row(w.business, w.owed_cents, w.late_fee_cents)::text from funding_fees_owed((select k from fx)) w where w.opportunity_id = pg_temp.deal('late')),
  '("Dana Wells",607500,7500)', 'with no company, the contact''s name; owed is the fee plus the late fee added less what was paid');
-- kept for the check below, made as the superuser (the late-fee helpers are no API role's)
select set_config('test.owed_old', (select row(w.late_days, w.late_so_far_cents, w.late_fee_cents)::text from funding_fees_owed((select k from fx)) w
                                    where w.opportunity_id = pg_temp.deal('owed_old')), true) is not null;
reset role;
select is(current_setting('test.owed_old'), (select row(x.days, x.total_cents, 0)::text from private.funding_fee_late(pg_temp.fee('owed_old'), (select today from fx)) x),
  '... the late fee so far as of the client''s today, and the late fee added');

-- ---------------------------------------------------------------- definers, search_path and grants

select is((select array_agg(p.prosecdef and p.proconfig @> array['search_path=""'] order by p.oid::regprocedure::text) from pg_proc p
           where p.oid in ('public.fee_late_add(bigint, date)'::regprocedure, 'public.fee_payment_add(bigint, bigint, date, boolean)'::regprocedure,
                           'public.fee_payment_correct(bigint, bigint, date, text)'::regprocedure, 'public.fee_void(bigint, text)'::regprocedure,
                           'public.funding_fees_owed(bigint)'::regprocedure, 'public.fee_update(bigint, int, text, text, date, date, bigint)'::regprocedure,
                           'public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int)'::regprocedure)),
  array[true, true, true, true, true, true, true], 'the money functions are definers with an empty search_path');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.fee_late_add(bigint, date)', 'public.fee_payment_add(bigint, bigint, date, boolean)', 'public.fee_payment_correct(bigint, bigint, date, text)',
                             'public.fee_void(bigint, text)', 'public.funding_fees_owed(bigint)']) f, unnest(array['anon', 'authenticated']) r),
  array[false, true, false, true, false, true, false, true, false, true], '... callable by signed-in members only');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.business_days_between(date, date)', 'private.funding_late_cents(integer, jsonb)', 'private.funding_fee_late(bigint, date)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, false, false, false, false], 'the late-fee helpers are callable by no API role');

select * from finish();
rollback;
