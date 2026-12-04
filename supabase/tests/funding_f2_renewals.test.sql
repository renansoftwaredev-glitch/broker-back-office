begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(83);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- broker P0 Task 12: the fee agreement is each broker's own; this file publishes one (rolled back with the file)
do $$ begin
  update private.platform_settings set fee_agreement = null where id;
  perform public.fee_agreement_publish(array['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'],
    '{"fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1}');
end $$;

-- Task F2-F (funding F-2 spec §10, review I6 and I7; C569): renewals at a fixed 50% paid down. The dates and the estimate are pinned on fixed
-- days (I7's values); the rest runs on days counted from the client's today, so nothing depends on the day the file runs.
-- Fixtures (superuser; rolled back at the end). Agency 1: M its owner, S staff assigned to K; agency 2: N its owner (no access to K).
-- K (funding, Chicago, internal plan: the lender hub): company Acme Bakery LLC with Dana (email marketing consent granted); lender Harbor
-- Capital (an active agreement: renewal check 120 days, 3% commission). Deals at Closing with Harbor's accepted submission and the funding
-- confirmation: "daily" (S owns it; Harbor's accepted offer: $81,000 payback at $600 a business day; Summit Ridge Capital still open on it,
-- Old Lender paid off), "nopay" (Harbor's accepted offer with no How often). Won deals written as Mark funded leaves them (its flag on):
-- "est" (funded Nov 23, 2026), "under", "stale" and the HQ files h_est, h_conf, h_paid, h_renewed, h_back (funded 100 days back, renewal
-- check today), each with our funding's row; a lost deal "gone"; renewal deals "r_open" (open, of h_renewed) and "r_lost" (lost, of h_back);
-- a won personal funding deal "personal".
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (a, u, r) on v.a = a.name;
insert into clients (agency_id, name, pack_key, timezone, created_at) select id, 'K', 'funding', 'America/Chicago', now() - interval '1 day' from agencies where name = 'agency-1';
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'Acme Bakery LLC' from clients;
insert into contacts (client_id, company_id, first_name, email) select c.id, co.id, 'Dana', 'dana@example.test' from clients c join companies co on co.client_id = c.id;
insert into consents (client_id, contact_id, channel, purpose, status) select client_id, id, 'email', 'marketing', 'granted' from contacts;
insert into pipelines (client_id, key, name) select c.id, v.k, v.n from clients c, (values ('business_funding', 'Business funding'), ('personal_funding', 'Personal funding')) v (k, n);
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind from pipelines p
  cross join (values ('new_application', 'New Application', 0, 'open'), ('closing', 'Closing', 1, 'open'), ('funded', 'Funded', 2, 'won'), ('lost', 'Lost', 3, 'lost')) v (k, n, pos, kind);
insert into lenders (client_id, name, class, status) select id, 'Harbor Capital', 'mca', 'active' from clients;
insert into lender_agreements (client_id, lender_id, extra_client_fee_allowed, status, renewal_check_days) select client_id, id, true, 'active', 120 from lenders;
insert into lender_commission_rules (client_id, agreement_id, rate_bp, basis) select client_id, id, 300, 'funded_amount' from lender_agreements;

create temp table fx as
select (select id from clients) as k, (select id from lenders) as harbor, (select id from contacts) as dana, (select id from companies) as acme,
       (now() at time zone 'America/Chicago')::date as today;
grant select on fx to authenticated;
create function pg_temp.deal(p_name text) returns bigint language sql stable as $$ select id from public.opportunities where name = p_name $$;
create function pg_temp.stage(p_pipe text, p_key text) returns bigint language sql stable as $$
  select s.id from public.pipeline_stages s join public.pipelines p on p.id = s.pipeline_id where p.key = p_pipe and s.key = p_key
$$;
create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- our funding's row on a deal, as Mark funded writes it (payback, payment, how often, the balance and its day)
create function pg_temp.ours(p_deal text, p_payback bigint, p_payment bigint, p_every text, p_balance bigint, p_as_of date, p_status text default 'open') returns void language sql as $$
  insert into public.funding_advances (client_id, opportunity_id, lender_name, lender_id, balance_cents, original_cents, payback_cents, payment_cents, payment_every, source, as_of, status)
  select o.client_id, o.id, 'Harbor Capital', (select harbor from fx), p_balance, 6000000, p_payback, p_payment, p_every, 'funded_here', p_as_of, p_status
  from public.opportunities o where o.name = p_deal
$$;
create function pg_temp.paid(p_deal text, p_on date) returns jsonb language sql as $$
  select to_jsonb(p) - 'advance_id' from private.funded_paid_down((select k from fx), pg_temp.deal(p_deal), p_on) p
$$;
create function pg_temp.approve(p_deal text) returns bigint language sql as $$
  select public.client_message_approve(pg_temp.deal(p_deal), 'renewal_ready', '{}', '{}', false)
$$;
-- the HQ list's files of this file (h_ and the renewal deals), as the route lists them
create function pg_temp.hq() returns jsonb language sql as $$
  select coalesce(jsonb_agg(r -> 'name' order by r ->> 'name'), '[]') from jsonb_array_elements(public.funding_hq_route((select k from fx)) #> '{needs,renewals}') r
  where r ->> 'name' like 'h\_%'
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- the deals at Closing, each with Harbor's accepted submission and the funding confirmation
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, owner_user_id, name, custom)
  select (select k from fx), s.pipeline_id, s.id, (select dana from fx), (select acme from fx), '44444444-4444-4444-4444-444444444444', v.n, v.custom::jsonb
  from (values ('daily', '{"product": "Merchant cash advance", "industry": "Bakery", "state": "TX", "entity_type": "LLC", "business_started_on": "2019-04-01", "monthly_revenue_stated": 4000000, "amount_requested": 6000000, "use_of_funds": "Ovens"}'),
               ('nopay', '{"product": "Merchant cash advance"}')) v (n, custom)
  join pipeline_stages s on s.id = pg_temp.stage('business_funding', 'closing');
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, (select harbor from fx), 'Merchant cash advance', 'accepted', timestamptz '2026-07-20 15:00Z', '{}' from opportunities o;
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, 'funding_confirmation', 'funding-confirmation-1.pdf', 'application/pdf', 1, 'stored', 'staff', '2026-08-03', o.client_id || '/' || gen_random_uuid() from opportunities o;
insert into offers (client_id, submission_id, opportunity_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_every, no_disclosure_reason, published_at, client_choice, chosen_at)
  select s.client_id, s.id, s.opportunity_id, 6000000, 5800000, 8100000, 60000, case o.name when 'daily' then 'daily' end, 'no_state_rule',
         timestamptz '2026-07-28 15:00Z', 'accepted', timestamptz '2026-07-29 15:00Z'
  from submissions s join opportunities o on o.id = s.opportunity_id;
insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, payment_cents, payment_every, source, as_of, status)
  select o.client_id, o.id, v.l, v.b, v.p, 'daily', 'client', date '2026-07-15', v.st from opportunities o
  cross join (values ('Summit Ridge Capital', 1420000, 38900, 'open'), ('Old Lender', 500000, 10000, 'paid_off')) v (l, b, p, st) where o.name = 'daily';

-- the won deals, as Mark funded leaves them
select set_config('trifecta.marking_funded', 'on', true);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, status, closed_at, custom)
  select (select k from fx), s.pipeline_id, s.id, (select dana from fx), (select acme from fx), v.n, 'won', now(),
         jsonb_build_object('funded_on', to_char(v.funded, 'YYYY-MM-DD'), 'funded_amount', 6000000, 'net_disbursed', 5800000, 'renewal_check_on', to_char(v.check_on, 'YYYY-MM-DD'))
  from (values ('est', date '2026-11-23', date '2027-03-04'), ('under', (select today - 100 from fx), (select today from fx)),
               ('stale', (select today - 100 from fx), (select today from fx)), ('h_est', (select today - 100 from fx), (select today from fx)),
               ('h_conf', (select today - 100 from fx), (select today from fx)), ('h_paid', (select today - 100 from fx), (select today from fx)),
               ('h_renewed', (select today - 100 from fx), (select today from fx)), ('h_back', (select today - 100 from fx), (select today from fx)),
               -- fix round 1 (EN928): the edges of C569, a paid-off file, a funding without the lender hub
               ('half', (select today - 100 from fx), (select today from fx)), ('day30', (select today - 100 from fx), (select today from fx)),
               ('future', (select today - 100 from fx), (select today from fx)), ('off_new', (select today - 100 from fx), (select today from fx)),
               ('off_old', (select today - 100 from fx), (select today from fx)), ('edge', (select today - 100 from fx), (select today from fx)),
               ('nohub_old', (select today - 100 from fx), (select today from fx))) v (n, funded, check_on)
  join pipeline_stages s on s.id = pg_temp.stage('business_funding', 'funded');
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, closed_at, custom)
  select (select k from fx), s.pipeline_id, s.id, (select dana from fx), 'personal', 'won', now(), '{"funded_on": "2026-08-03"}' from pipeline_stages s where s.id = pg_temp.stage('personal_funding', 'funded');
select set_config('trifecta.marking_funded', '', true);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, closed_at)
  select (select k from fx), s.pipeline_id, s.id, (select dana from fx), 'gone', 'lost', now() from pipeline_stages s where s.id = pg_temp.stage('business_funding', 'lost');
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status, closed_at, custom)
  select (select k from fx), s.pipeline_id, s.id, (select dana from fx), v.n, v.st, case when v.st = 'lost' then now() end, jsonb_build_object('renewal_of_deal', pg_temp.deal(v.of))
  from (values ('r_open', 'open', 'new_application', 'h_renewed'), ('r_lost', 'lost', 'lost', 'h_back'), ('r_nohub', 'open', 'new_application', 'nohub_old')) v (n, st, stage, of)
  join pipeline_stages s on s.id = pg_temp.stage('business_funding', v.stage);
select pg_temp.ours('est', 8100000, 60000, 'daily', 8100000, date '2026-11-23');
select pg_temp.ours('under', 8100000, 60000, 'daily', 4860000, (select today from fx)); -- 40% paid down, confirmed today
select pg_temp.ours('stale', 8100000, 60000, 'daily', 3159000, (select today - 31 from fx)); -- 61%, confirmed 31 days ago
select pg_temp.ours('h_est', 8100000, 60000, 'daily', 8100000, (select today - 100 from fx));
select pg_temp.ours('h_conf', 8100000, 60000, 'daily', 3159000, (select today - 2 from fx));
select pg_temp.ours('h_paid', 8100000, 60000, 'daily', 0, (select today from fx), 'paid_off');
select pg_temp.ours('h_renewed', 8100000, 60000, 'daily', 8100000, (select today - 100 from fx));
select pg_temp.ours('h_back', 8100000, 60000, 'daily', 8100000, (select today - 100 from fx));
select pg_temp.ours('half', 8100000, 60000, 'daily', 4050000, (select today from fx)); -- exactly 50%, confirmed today
select pg_temp.ours('day30', 8100000, 60000, 'daily', 3159000, (select today - 30 from fx)); -- 61%, confirmed exactly 30 days ago
select pg_temp.ours('future', 8100000, 60000, 'daily', 3159000, (select today + 1 from fx)); -- a day still to come (written past the function)
select pg_temp.ours('off_new', 8100000, 60000, 'daily', 0, (select today from fx), 'paid_off');
select pg_temp.ours('off_old', 8100000, 60000, 'daily', 0, (select today - 40 from fx), 'paid_off');
select pg_temp.ours('edge', 100000, 1000, 'daily', 50004, (select today from fx)); -- 49,996 of 100,000 paid: 5000 bp half up, 49%
-- funded without the lender hub: Mark funded names no lender and has no offer
insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, original_cents, source, as_of)
  select o.client_id, o.id, 'Our funding', null, 6000000, 'funded_here', (select today - 100 from fx) from opportunities o where o.name = 'nohub_old';

-- ---------------------------------------------------------------- the twin (G3): paid-down.json

-- paid-down.json, the twin's fixture (tests/unit/funding/renewals.test.ts holds this literal to the file)
select is(private.paid_down_bp(v.paid::bigint, v.payback::bigint), v.bp::int, format('%s of %s', v.paid, v.payback)) from (values
  -- the paid-down bp
  (2760000, 8100000, 3407),
  (4941000, 8100000, 6100),
  (0, 8100000, 0),
  (8100000, 8100000, 10000),
  (500000, 1000000, 5000),
  (1, 3, 3333),
  (2, 3, 6667),
  (1, 20000, 1),
  (1, 20001, 0),
  (99999999999, 100000000000, 10000),
  (100, 0, null),
  (null, 8100000, null),
  (100, null, null),
  (49996, 100000, 5000)
) v (paid, payback, bp);

-- ---------------------------------------------------------------- the renewal date and the balance task's day (I7)

select is((select row(r.eligible_on, r.ask_on)::text from private.funding_renewal_dates('daily', date '2026-11-23', 8100000, 60000) r), '(2027-03-04,2027-02-25)',
  'daily: $600 a business day on $81,000 takes 68 payments: Thu Mar 4, 2027 (Nov 26, Dec 25, Jan 1, Jan 18 and Feb 15 skipped); the task 5 business days before, Thu Feb 25');
select is((select row(r.eligible_on, r.ask_on)::text from private.funding_renewal_dates('weekly', date '2026-11-23', 1000000, 100000) r), '(2026-12-28,2026-12-18)',
  'weekly: $1,000 on $10,000 takes 5 payments: Mon Dec 28, 2026; the task 5 business days before (Dec 25 skipped)');
select is((select row(r.eligible_on, r.ask_on)::text from private.funding_renewal_dates('every_2_weeks', date '2026-11-23', 1000000, 100000) r), '(2027-02-01,2027-01-25)',
  'every 2 weeks: 5 two-week spans');
select is((select row(r.eligible_on, r.ask_on)::text from private.funding_renewal_dates('monthly', date '2027-01-31', 3000000, 500000) r), '(2027-04-30,2027-04-23)',
  'monthly: funded Jan 31, 2027, $5,000 on $30,000 takes 3 payments: Apr 30, 2027 (Postgres month addition)');
select is((select row(r.eligible_on, r.ask_on)::text from private.funding_renewal_dates('daily', date '2026-11-23', 8100000, 8100000) r), '(2026-11-24,2026-11-23)',
  'one payment reaches the point: the task is due on the funded day, not before it');
select is((select array_agg(row(r.eligible_on, r.ask_on)::text order by v.n) from (values (1, 'daily', 8100000, 0), (2, 'daily', 0, 60000), (3, null, 8100000, 60000), (4, 'yearly', 8100000, 60000)) v (n, every, payback, payment)
           cross join lateral private.funding_renewal_dates(v.every, date '2026-11-23', v.payback::bigint, v.payment::bigint) r),
  array['(,)', '(,)', '(,)', '(,)'], 'no date without a payment, a payback and How often');

-- ---------------------------------------------------------------- the estimate and the confirmed balance (§10.2)

select is(array[private.funding_payments_made('daily', date '2026-11-23', date '2027-02-01'), private.funding_payments_made('weekly', date '2026-11-23', date '2026-12-07'),
                private.funding_payments_made('weekly', date '2026-11-23', date '2026-12-06'), private.funding_payments_made('every_2_weeks', date '2026-11-23', date '2026-12-07'),
                private.funding_payments_made('monthly', date '2027-01-31', date '2027-02-27'), private.funding_payments_made('monthly', date '2027-01-31', date '2027-02-28'),
                private.funding_payments_made('monthly', date '2027-01-31', date '2027-03-30'), private.funding_payments_made('monthly', date '2027-01-31', date '2027-03-31'), private.funding_payments_made('daily', date '2026-11-23', date '2026-11-20')],
  array[46, 2, 1, 1, 0, 1, 1, 2, 0],
  'payments made: business days (46 by Feb 1); whole weeks (2 by Dec 7, 1 by Dec 6); whole two-week spans; month k once the funded day plus k months is reached (none by Feb 27, one on Feb 28, still one on Mar 30, two on Mar 31); none before funding');
select is(pg_temp.paid('est', date '2027-02-01'),
  '{"basis": "estimate", "as_of": "2026-11-23", "lender": "Harbor Capital", "paid_bp": 3407, "paid_pct": 34, "paid_cents": 2760000, "balance_cents": 8100000, "payback_cents": 8100000}',
  'the estimate on Feb 1, 2027: 46 payments, $27,600 of $81,000, 3407 bp');
select is((pg_temp.paid('est', date '2028-01-03') ->> 'paid_cents')::bigint, 8100000::bigint, 'the estimate stops at the payback');
update funding_advances set balance_cents = 3159000, as_of = date '2027-03-02' where opportunity_id = pg_temp.deal('est');
select is(pg_temp.paid('est', date '2027-02-01') - array['lender', 'payback_cents'],
  '{"basis": "confirmed", "as_of": "2027-03-02", "paid_bp": 6100, "paid_pct": 61, "paid_cents": 4941000, "balance_cents": 3159000}',
  'a balance confirmed after the funded day: $31,590 of $81,000 still owed is 6100 bp, whatever the day asked');
update funding_advances set balance_cents = 9000000 where opportunity_id = pg_temp.deal('est');
select is(pg_temp.paid('est', date '2027-02-01') ->> 'paid_bp', '0', 'a balance above the payback is 0 bp');
select is(pg_temp.paid('est', date '2027-02-01') ->> 'basis', 'confirmed', '... and still the lender''s figure');
update funding_advances set balance_cents = 8100000, as_of = date '2026-11-23', payment_cents = 0 where opportunity_id = pg_temp.deal('est');
select is(pg_temp.paid('est', date '2027-02-01') -> 'basis', 'null'::jsonb, 'no estimate when the payment is 0');
update funding_advances set payment_cents = 60000, payback_cents = 0 where opportunity_id = pg_temp.deal('est');
select is(pg_temp.paid('est', date '2027-02-01') -> 'basis', 'null'::jsonb, '... when the payback is 0');
update funding_advances set payback_cents = 8100000, payment_every = null where opportunity_id = pg_temp.deal('est');
select is(pg_temp.paid('est', date '2027-02-01') -> 'basis', 'null'::jsonb, '... or when How often is not set');
update funding_advances set payment_every = 'daily' where opportunity_id = pg_temp.deal('est');
select is(pg_temp.paid('h_paid', (select today from fx)) - array['as_of', 'lender', 'balance_cents', 'payback_cents'], '{"basis": "paid_off", "paid_bp": 10000, "paid_pct": 100, "paid_cents": 8100000}',
  'our funding marked paid off is all paid down');
select is((select (p ->> 'paid_bp') || ':' || (p ->> 'paid_pct') from pg_temp.paid('edge', (select today from fx)) p), '5000:49',
  'fix round 1 (M3): the whole percent shown is paid × 100 over the payback, rounded down, from the integers (49.996% is 49, though its bp rounds half up to 5000)');
select is((select count(*)::int from private.funded_paid_down((select k from fx), pg_temp.deal('gone'), (select today from fx))), 0, 'a deal with no funding of ours has nothing');

-- ---------------------------------------------------------------- Mark funded with a schedule (§10.2)

select pg_temp.as('44444444-4444-4444-4444-444444444444');
select lives_ok($$select public.deal_mark_funded(pg_temp.deal('daily'), (select harbor from fx), date '2026-08-03', 6000000, 5800000)$$,
  'S marks the daily deal funded on Mon Aug 3, 2026');
select lives_ok($$select public.deal_mark_funded(pg_temp.deal('nopay'), (select harbor from fx), date '2026-08-03', 6000000, 5800000)$$,
  '... and the deal whose offer has no How often');
reset role;
select is((select custom ->> 'renewal_check_on' from opportunities where name = 'daily'), '2026-11-09',
  'the renewal check is the day of the payment that reaches 50% paid down (68 business days: Labor Day, Columbus Day and Veterans Day skipped), not the agreement''s 120 days');
select is((select array_agg(t.title || ' | ' || ((t.due_at at time zone 'America/Chicago')::date)::text || ' | ' || (t.assignee_user_id = '44444444-4444-4444-4444-444444444444')::text order by t.title)
           from tasks t where t.opportunity_id = pg_temp.deal('daily') and (t.title like '%renewal%' or t.title like '%balance%')),
  array['Ask Harbor Capital for Acme Bakery LLC''s balance | 2026-11-02 | true'],
  'one task, to ask the lender for the balance 5 business days before, for the deal''s owner; no "Check renewal for" and no "Set the renewal check date"');
select is((select custom ->> 'renewal_check_on' from opportunities where name = 'nopay'), '2026-12-01', 'without a schedule the agreement''s days set the check, as before');
select is((select array_agg(t.title order by t.title) from tasks t where t.opportunity_id = pg_temp.deal('nopay') and (t.title like '%renewal%' or t.title like '%balance%')),
  array['Check renewal for nopay'], '... with today''s task, and no balance task');

-- ---------------------------------------------------------------- Confirm the balance (§10.2)

select pg_temp.as('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.advance_balance_confirm((select id from funding_advances where source = 'funded_here' and opportunity_id = pg_temp.deal('daily')), 3159000, (select today from fx))$$,
  '42501', 'client not found', 'a member of another agency is refused');
select pg_temp.as('44444444-4444-4444-4444-444444444444');
create temp table ours as select id from funding_advances where source = 'funded_here' and opportunity_id = pg_temp.deal('daily');
grant select on ours to authenticated;
select throws_ok($$select public.advance_balance_confirm((select id from ours), -1, (select today from fx))$$, '22023', 'Enter the balance the lender gave you, $0 or more.',
  'a negative balance is refused');
select throws_ok($$select public.advance_balance_confirm((select id from ours), 3159000, date '2026-08-03')$$, '22023', 'Use a day after the funded day, today or earlier.',
  'a balance as of the funded day is refused (that is the payback)');
select throws_ok($$select public.advance_balance_confirm((select id from ours), 3159000, (select today + 1 from fx))$$, '22023', 'Use a day after the funded day, today or earlier.',
  '... and one as of a day still to come');
select throws_ok($$select public.advance_balance_confirm((select id from funding_advances where lender_name = 'Summit Ridge Capital' and opportunity_id = pg_temp.deal('daily')), 100, (select today from fx))$$,
  '22023', 'Confirm the balance on our own funding''s row.', 'only our own funding''s row is confirmed here');
select is(public.advance_balance_confirm((select id from ours), 3159000, (select today from fx)), (select id from ours), 'S confirms Harbor''s balance of $31,590 as of today');
reset role;
select is((select row(a.balance_cents, a.as_of, a.source)::text from funding_advances a where a.id = (select id from ours)), row(3159000, (select today from fx), 'funded_here')::text,
  'the row holds the balance and its day, and stays our funding''s');
select is(pg_temp.paid('daily', (select today from fx)) - array['as_of', 'lender', 'balance_cents', 'payback_cents'], '{"basis": "confirmed", "paid_bp": 6100, "paid_pct": 61, "paid_cents": 4941000}',
  '61% paid down, Harbor''s figure');
select is((select t.done_at is not null from tasks t where t.opportunity_id = pg_temp.deal('daily') and t.title like 'Ask %balance'), true, 'the balance task is done');
select is((select a.body ->> 'text' from activities a where a.opportunity_id = pg_temp.deal('daily') and a.type = 'system' order by a.id desc limit 1),
  format('Harbor Capital confirmed the balance as of %s.', to_char((select today from fx), 'FMMon FMDD, YYYY')), 'the deal''s history says so, with no amount');

-- ---------------------------------------------------------------- C569: a renewal email only once the renewal is due

select pg_temp.as('44444444-4444-4444-4444-444444444444');
select lives_ok($$select pg_temp.approve('daily')$$, 'renewal_ready is approved on a file whose balance Harbor confirmed today at 61% paid down');
select throws_ok($$select pg_temp.approve('h_est')$$, '22023', 'Confirm the balance with Harbor Capital first.', 'never on the estimate alone');
select throws_ok($$select pg_temp.approve('stale')$$, '22023', 'Confirm the balance with Harbor Capital first.', 'nor on a balance confirmed more than 30 days ago');
select throws_ok($$select pg_temp.approve('under')$$, '22023', 'Harbor Capital''s confirmed balance is under 50% paid down. Email about a renewal once it reaches 50%.',
  'nor on a confirmed balance under 50% paid down');
select throws_ok($$select pg_temp.approve('gone')$$, '22023', 'A renewal email goes only on a funded file.', 'nor on a lost file');
select throws_ok($$select pg_temp.approve('personal')$$, '22023', 'This message is for business funding deals only.', 'personal funding keeps its own refusal');
-- fix round 1 (EN928): the edges
select lives_ok($$select pg_temp.approve('half')$$, 'exactly 50% paid down is due (paid × 10000 = 5000 × payback)');
select lives_ok($$select pg_temp.approve('day30')$$, 'a balance confirmed exactly 30 days ago still counts');
select throws_ok($$select pg_temp.approve('future')$$, '22023', 'Confirm the balance with Harbor Capital first.', 'M5: a balance dated after today never counts');
select throws_ok($$select pg_temp.approve('edge')$$, '22023', 'Harbor Capital''s confirmed balance is under 50% paid down. Email about a renewal once it reaches 50%.',
  '49.996% is under 50%, though its bp rounds half up to 5000 (the point is tested on integers)');
select lives_ok($$select pg_temp.approve('off_new')$$, 'our funding marked paid off within 30 days is due');
select lives_ok($$select pg_temp.approve('off_old')$$, 'M4: and one marked paid off 40 days ago (a paid-off file does not go stale)');
reset role;
select is((select string_agg(m.template, ',') from client_messages m where m.opportunity_id = pg_temp.deal('daily')), 'renewal_ready', 'the approved email waits on the file');

-- ---------------------------------------------------------------- the reader of the deal page

select pg_temp.as('44444444-4444-4444-4444-444444444444');
select is((select v - 'paid' from public.deal_renewal(pg_temp.deal('daily')) v), '{"of": null, "due": true, "renewal": null}', 'the deal page reads the file''s renewal: due, none started');
select is((select v #>> '{paid,basis}' || ':' || (v #>> '{paid,paid_bp}') from public.deal_renewal(pg_temp.deal('daily')) v), 'confirmed:6100', '... with its paid down');
select is((select v -> 'due' from public.deal_renewal(pg_temp.deal('h_est')) v), 'false'::jsonb, 'an estimate is not due');
select is((select v -> 'of' from public.deal_renewal(pg_temp.deal('r_nohub')) v), jsonb_build_object('id', pg_temp.deal('nohub_old'), 'funded_on', (select today - 100 from fx), 'lender', null),
  'I1: a renewal of a funding made without the lender hub names no lender (never "Our funding")');
reset role;

-- ---------------------------------------------------------------- Funding HQ's Renewals (§10.2)

create temp table est as select (pg_temp.paid('h_est', (select today from fx)) -> 'paid_bp') as bp, (pg_temp.paid('h_est', (select today from fx)) -> 'paid_pct') as pct;
grant select on est to authenticated;
select pg_temp.as('11111111-1111-1111-1111-111111111111');
select is(pg_temp.hq(), '["h_back", "h_conf", "h_est"]',
  'today''s list keeps the files due; one whose renewal deal is open, and one whose funding is paid off, have left it; one whose renewal deal was lost is back');
select is((select jsonb_object_agg(r ->> 'name', jsonb_build_array(r -> 'basis', r -> 'paid_bp', r -> 'paid_pct', r -> 'confirmed_on'))
           from jsonb_array_elements(public.funding_hq_route((select k from fx)) #> '{needs,renewals}') r where r ->> 'name' in ('h_est', 'h_conf')),
  jsonb_build_object('h_est', jsonb_build_array('estimate', (select bp from est), (select pct from est), null),
                     'h_conf', jsonb_build_array('confirmed', 6100, 61, (select today - 2 from fx))),
  'each row says how far it is paid down and whether that is the estimate or the lender''s figure (and since when)');

-- ---------------------------------------------------------------- Start the renewal (§10.2)

select pg_temp.as('44444444-4444-4444-4444-444444444444');
create temp table started (id bigint);
grant select, insert on started to authenticated;
select lives_ok($$insert into started select public.renewal_start(pg_temp.deal('daily'))$$, 'S starts the renewal of the daily file');
reset role;
select is((select jsonb_build_object('name', o.name, 'stage', s.key, 'status', o.status, 'contact', o.contact_id = (select dana from fx), 'company', o.company_id = (select acme from fx),
                                     'owner', o.owner_user_id, 'custom', o.custom)
           from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select id from started)),
  jsonb_build_object('name', 'Renewal: Acme Bakery LLC', 'stage', 'new_application', 'status', 'open', 'contact', true, 'company', true, 'owner', '44444444-4444-4444-4444-444444444444',
                     'custom', jsonb_build_object('product', 'Merchant cash advance', 'industry', 'Bakery', 'state', 'TX', 'entity_type', 'LLC', 'business_started_on', '2019-04-01',
                                                  'monthly_revenue_stated', 4000000, 'renewal_of_deal', pg_temp.deal('daily'), 'existing_advances', 2)),
  'a business funding deal "Renewal: Acme Bakery LLC" at New Application, for the same company, contact and owner, with the file''s facts (not its ask) and renewal_of_deal');
select is((select array_agg(a.lender_name || ':' || a.source || ':' || a.balance_cents || ':' || a.as_of || ':' || a.status order by a.lender_name) from funding_advances a where a.opportunity_id = (select id from started)),
  array['Harbor Capital:lender:3159000:' || (select today from fx) || ':open', 'Summit Ridge Capital:client:1420000:2026-07-15:open'],
  'the open advances are copied; our funding as the lender''s figure with its latest balance, so the new deal holds no funded_here row; the paid-off one stays behind');
select is((select array_agg(a.body ->> 'text' order by a.opportunity_id = (select id from started)) from activities a
           where a.type = 'system' and a.body ->> 'text' like '%enewal%' and a.opportunity_id in (pg_temp.deal('daily'), (select id from started))),
  array['Started the renewal of Acme Bakery LLC''s funding as a new deal.', 'Opened as the renewal of daily.'], 'both deals'' histories say so');
select pg_temp.as('44444444-4444-4444-4444-444444444444');
select is((select v -> 'renewal' from public.deal_renewal(pg_temp.deal('daily')) v), jsonb_build_object('id', (select id from started), 'name', 'Renewal: Acme Bakery LLC'),
  'the old file names its renewal');
select is((select v -> 'of' from public.deal_renewal((select id from started)) v), jsonb_build_object('id', pg_temp.deal('daily'), 'funded_on', '2026-08-03', 'lender', 'Harbor Capital'),
  'the renewal names the funding it renews');
select throws_ok($$select public.renewal_start(pg_temp.deal('daily'))$$, '22023', 'This file already has a renewal deal.', 'a second press makes no second deal');
select throws_ok($$select public.renewal_start((select id from started))$$, '22023', 'Start a renewal from a funded business funding deal.', 'an open deal starts none');
select throws_ok($$select public.renewal_start(pg_temp.deal('personal'))$$, '22023', 'Start a renewal from a funded business funding deal.', 'nor a personal funding one');
select lives_ok($$select public.renewal_start(pg_temp.deal('h_conf'))$$, 'S starts the renewal of h_conf');
select pg_temp.as('11111111-1111-1111-1111-111111111111');
select is(pg_temp.hq(), '["h_back", "h_est"]', 'h_conf leaves the list once its renewal deal is open');
reset role;
update opportunities set status = 'lost', closed_at = now(), stage_id = pg_temp.stage('business_funding', 'lost') where name = 'Renewal: Acme Bakery LLC' and custom -> 'renewal_of_deal' = to_jsonb(pg_temp.deal('h_conf'));
select pg_temp.as('11111111-1111-1111-1111-111111111111');
select is(pg_temp.hq(), '["h_back", "h_conf", "h_est"]', '... and comes back when it is lost');
reset role;
-- fix round 1 (M1): our funding with no balance confirmed since the funded day is copied as a statements row with no balance (its payback
-- is not a balance anyone gave)
create temp table back (id bigint);
grant select, insert on back to authenticated;
select pg_temp.as('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into back select public.renewal_start(pg_temp.deal('h_back'))$$, 'S starts the renewal of h_back, its funding never confirmed');
reset role;
select is((select array_agg(a.lender_name || ':' || a.source || ':' || coalesce(a.balance_cents::text, 'none') || ':' || a.as_of order by a.id) from funding_advances a where a.opportunity_id = (select id from back)),
  array['Harbor Capital:statements:none:' || (select today - 100 from fx)], 'M1: copied as a statements row, its balance left for the lender''s figure');

-- ---------------------------------------------------------------- the functions' modes and grants (G9)

select is((select string_agg(p.oid::regprocedure::text || ':' || (p.prosecdef, p.proconfig @> array['search_path=""'], has_function_privilege('anon', p.oid, 'execute'),
                                    has_function_privilege('authenticated', p.oid, 'execute'))::text, ' | ' order by p.proname)
           from pg_proc p where p.oid in ('public.advance_balance_confirm(bigint, bigint, date)'::regprocedure, 'public.renewal_start(bigint)'::regprocedure,
                                          'public.deal_renewal(bigint)'::regprocedure, 'public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int)'::regprocedure,
                                          'public.funding_hq_route(bigint, uuid)'::regprocedure, 'public.client_message_approve(bigint, text, jsonb, text[], boolean)'::regprocedure)),
  'advance_balance_confirm(bigint,bigint,date):(t,t,f,t) | client_message_approve(bigint,text,jsonb,text[],boolean):(t,t,f,t) | deal_mark_funded(bigint,bigint,date,bigint,bigint,integer):(t,t,f,t) | deal_renewal(bigint):(t,t,f,t) | funding_hq_route(bigint,uuid):(t,t,f,t) | renewal_start(bigint):(t,t,f,t)',
  'the public functions: definers with an empty search path, for members only');
select is((select bool_or(has_function_privilege(r, p.oid, 'execute')) or bool_or(not coalesce(p.proconfig @> array['search_path=""'], false))
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r
           where n.nspname = 'private' and p.proname in ('paid_down_bp', 'funding_renewal_dates', 'funding_payment_on', 'funding_payments_made', 'funded_paid_down', 'funding_renewal_due')),
  false, 'the private helpers: no API role runs them, each with an empty search path');

select * from finish();
rollback;
