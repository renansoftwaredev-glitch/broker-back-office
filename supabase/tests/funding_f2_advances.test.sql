begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(58);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-D (funding F-2 spec §7.5, §7.6): the deal's current advances. Fixtures (superuser; rolled back at the end). Agency 1: M its owner,
-- S staff assigned to K only. K (funding, Chicago, internal plan: the lender hub) and Z (funding, the same agency) each hold deals at
-- Closing; N (funding, no plan: no lender hub) one. Harbor Capital (K's lender) has an active agreement whose commission rules are one per
-- funding position (1, 2 and 3), so the rule Mark funded picks names the position. K's "paid" deal: Summit (the client's, open), Cedar
-- (the statements', open, no balance yet), Old (the client's, paid off); Harbor's accepted offer pays off Summit. K's "none" deal has no
-- rows and 2 positions on file; K's "other" deal holds one row and an unpublished offer; K's "hand" deal's offer pays off an advance
-- staff already marked paid off by hand (EN918, M8); Z's "far" deal is another client's.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.n, 'funding', 'America/Chicago', now() - interval '1 day' from agencies a cross join (values ('K'), ('Z'), ('N')) v (n);
insert into client_plans (client_id, plan_key, addons, internal) select id, null, '{}', true from clients where name in ('K', 'Z');
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'K';
insert into contacts (client_id, first_name) select id, 'Dana' from clients;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.k, v.pos, v.kind from pipelines p cross join (values ('closing', 1, 'open'), ('funded', 2, 'won')) v (k, pos, kind);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select c.id, p.id, s.id, k.id, v.n, v.custom::jsonb
  from (values ('K', 'paid', '{"product": "Term loan", "positions": 5}'), ('K', 'none', '{"product": "Term loan", "positions": 2}'),
               ('K', 'other', '{"product": "Term loan"}'), ('K', 'hand', '{"product": "Term loan"}'), ('Z', 'far', '{"product": "Term loan"}'),
               ('N', 'nohub', '{"product": "Term loan"}')) v (cn, n, custom)
  join clients c on c.name = v.cn
  join pipelines p on p.client_id = c.id
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'closing'
  join contacts k on k.client_id = c.id;
insert into lenders (client_id, name, class, status) select id, 'Harbor Capital', 'term', 'active' from clients where name = 'K';
insert into lender_agreements (client_id, lender_id, extra_client_fee_allowed, status) select client_id, id, true, 'active' from lenders;
insert into lender_commission_rules (client_id, agreement_id, position, rate_bp, basis)
  select a.client_id, a.id, v.pos, v.pos * 100, 'funded_amount' from lender_agreements a cross join (values (1), (2), (3)) v (pos);
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'accepted', now() - interval '3 days', '{}'
  from opportunities o join lenders l on l.client_id = o.client_id where o.name in ('paid', 'none', 'other', 'hand');
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, 'funding_confirmation', 'funding-confirmation-1.pdf', 'application/pdf', 1, 'stored', 'staff', '2026-11-09', o.client_id || '/' || gen_random_uuid()
  from opportunities o;
insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, payment_cents, payment_every, source, as_of, status)
  select o.client_id, o.id, v.lender, v.balance, v.payment, v.every, v.source, date '2026-10-30', v.status
  from opportunities o
  cross join (values ('Summit Ridge Capital', 1420000, 38900, 'daily', 'client', 'open'), ('CEDAR FUNDING', null, 21000, 'daily', 'statements', 'open'),
                     ('Old Lender', 500000, null, null, 'client', 'paid_off')) v (lender, balance, payment, every, source, status)
  where o.name = 'paid';
insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of)
  select o.client_id, o.id, 'Far Lender', 100, 'client', date '2026-10-30' from opportunities o where o.name in ('far', 'other');
-- EN918 (M8): the hand deal's advance was marked paid off by hand on Nov 1, before its offer funds
insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of, status)
  select o.client_id, o.id, 'Hand Lender', 300000, 'client', date '2026-11-01', 'paid_off' from opportunities o where o.name = 'hand';
insert into offers (client_id, submission_id, opportunity_id, amount_cents, total_repayment_cents, no_disclosure_reason, published_at, client_choice, chosen_at, payoff_advance_id)
  select s.client_id, s.id, s.opportunity_id, 1000000, 1300000, 'no_state_rule', now() - interval '2 days', 'accepted', now() - interval '1 day',
         (select a.id from funding_advances a where a.lender_name = 'Hand Lender')
  from submissions s join opportunities o on o.id = s.opportunity_id where o.name = 'hand';
-- Harbor's offer on the paid deal, published, chosen by the client on the link, paying off Summit
insert into offers (client_id, submission_id, opportunity_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_every, payoff_cents,
                    no_disclosure_reason, published_at, client_choice, chosen_at, payoff_advance_id)
  select s.client_id, s.id, s.opportunity_id, 6000000, 4440000, 8100000, 60000, 'daily', 1420000, 'no_state_rule', now() - interval '2 days', 'accepted', now() - interval '1 day',
         (select a.id from funding_advances a where a.lender_name = 'Summit Ridge Capital')
  from submissions s join opportunities o on o.id = s.opportunity_id where o.name = 'paid';
insert into offers (client_id, submission_id, opportunity_id, amount_cents)
  select s.client_id, s.id, s.opportunity_id, 1000000 from submissions s join opportunities o on o.id = s.opportunity_id where o.name = 'other';

create temp table fx as
select (select id from clients where name = 'K') as k, (select id from clients where name = 'Z') as z,
       (select id from lenders) as harbor, (select f.id from offers f join opportunities o on o.id = f.opportunity_id where o.name = 'paid') as offer,
       (select id from offers where published_at is null) as draft,
       (select id from funding_advances where lender_name = 'Summit Ridge Capital') as summit,
       (select id from funding_advances where lender_name = 'CEDAR FUNDING') as cedar,
       (select id from funding_advances where lender_name = 'Far Lender' and client_id = (select id from clients where name = 'K')) as other_row,
       (select id from funding_advances where lender_name = 'Far Lender' and client_id = (select id from clients where name = 'Z')) as far_row,
       (now() at time zone 'America/Chicago')::date - 1 as funded_on;
grant select on fx to authenticated;
create temp table deal as select o.name, o.id, o.client_id from opportunities o;
grant select on deal to authenticated;
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- removed(lender, source): how many rows the current role's delete took (row-level security picks them)
create function pg_temp.removed(p_lender text, p_source text default null) returns int language plpgsql as $$
declare v_n int;
begin
  delete from public.funding_advances where (p_lender is null or lender_name = p_lender) and (p_source is null or source = p_source);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
grant execute on function pg_temp.removed(text, text) to authenticated;
create function pg_temp.row(p_lender text) returns public.funding_advances language sql as $$ select * from public.funding_advances where lender_name = p_lender $$;
-- the commission rule Mark funded chose for a deal: its funding position
create function pg_temp.position(p_name text) returns int language sql as $$
  select r.position from public.commissions m join public.lender_commission_rules r on r.id = m.rule_id where m.opportunity_id = (select id from deal where name = p_name)
$$;

-- ---------------------------------------------------------------- the table's bounds and guards (superuser: the checks are everyone's)

select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, ' ', 1, 'client', current_date from deal where name = 'other'$$,
  '23514', null, 'a lender is named');
select throws_ok(format('insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, %L, 1, %L, current_date from deal where name = %L', repeat('L', 121), 'client', 'other'),
  '23514', null, 'in at most 120 characters');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, 'A', -1, 'client', current_date from deal where name = 'other'$$,
  '23514', null, 'no balance below 0');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, payment_cents, source, as_of) select client_id, id, 'A', 1, 100000000001, 'client', current_date from deal where name = 'other'$$,
  '23514', null, 'no payment above $1,000,000,000');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, source, as_of) select client_id, id, 'A', 'client', current_date from deal where name = 'other'$$,
  '23514', null, 'the client''s row has its balance');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, source, as_of) select client_id, id, 'A', 'lender', current_date from deal where name = 'other'$$,
  '23514', null, 'and so does a lender''s letter');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, payment_every, source, as_of) select client_id, id, 'A', 1, 'yearly', 'client', current_date from deal where name = 'other'$$,
  '23514', null, 'how often is one of the four');
select throws_ok(format('insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, terms_text, source, as_of) select client_id, id, %L, 1, %L, %L, current_date from deal where name = %L', 'A', repeat('t', 201), 'client', 'other'),
  '23514', null, 'the terms in at most 200 characters');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, 'A', 1, 'someone', current_date from deal where name = 'other'$$,
  '23514', null, 'the source is one of four');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source) select client_id, id, 'A', 1, 'client' from deal where name = 'other'$$,
  '23502', null, 'every row has its as-of day');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of, paid_off_offer_id) select client_id, id, 'A', 1, 'client', current_date, (select offer from fx) from deal where name = 'other'$$,
  '23514', null, 'only a paid-off row names the offer that paid it off');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of, status, paid_off_offer_id) select client_id, id, 'A', 1, 'client', current_date, 'paid_off', (select offer from fx) from deal where name = 'other'$$,
  '23503', null, 'EN918 (M7): the offer that paid a row off is one of the row''s own deal');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, 'Lender 123-45-6789', 1, 'client', current_date from deal where name = 'other'$$,
  'CR020', null, 'G7: no identity number in the lender''s name');
select throws_ok($$update funding_advances set terms_text = 'card 4111 1111 1111 1111' where id = (select summit from fx)$$, 'CR020', null, 'nor in the terms');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select (select k from fx), id, 'A', 1, 'client', current_date from deal where name = 'far'$$,
  '23503', null, 'a row is its own client''s deal''s (the composite key)');
select lives_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, payment_cents, payment_every, source, as_of) select client_id, id, 'NEW PAYEE', 21000, 'daily', 'statements', current_date from deal where name = 'other'$$,
  'a row from the statements may wait for its balance');

-- ---------------------------------------------------------------- offers.payoff_advance_id

select lives_ok($$update offers set payoff_advance_id = (select other_row from fx) where id = (select draft from fx)$$, 'an offer pays off an advance of its own deal');
select throws_ok($$update offers set payoff_advance_id = (select summit from fx) where id = (select draft from fx)$$, '23503', null, 'never one of another deal');
select throws_ok($$update offers set payoff_advance_id = (select far_row from fx) where id = (select draft from fx)$$, '23503', null, 'nor of another client');
select throws_ok($$update offers set payoff_advance_id = (select cedar from fx) where id = (select offer from fx)$$, '42501', null, 'a published offer does not change the advance it pays off');

-- ---------------------------------------------------------------- members (row-level security, the grants, the guard)

select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select is((select count(*)::int from funding_advances), 6, 'S reads the rows of the client S is assigned to');
select is((select count(*)::int from funding_advances where client_id = (select z from fx)), 0, 'and none of another client''s');
select lives_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, 'Staff Lender', 250000, 'lender', current_date from deal where name = 'other'$$,
  'S adds a row to a deal of the client');
select is((select created_by from funding_advances where lender_name = 'Staff Lender'), '44444444-4444-4444-4444-444444444444'::uuid, 'the row names who added it');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, 'A', 1, 'client', current_date from deal where name = 'far'$$,
  '42501', null, 'S adds nothing to another client');
select lives_ok($$update funding_advances set balance_cents = 1300000, as_of = date '2026-11-10' where id = (select summit from fx)$$, 'S edits a row');
select lives_ok($$update funding_advances set status = 'paid_off' where lender_name = 'Staff Lender'$$, 'and marks one paid off');
select lives_ok($$update funding_advances set created_by = null where lender_name = 'Staff Lender'$$, 'S writes created_by on a row');
select is((select created_by from funding_advances where lender_name = 'Staff Lender'), '44444444-4444-4444-4444-444444444444'::uuid,
  'EN918 (M8): the guard keeps who added it');
-- EN918 (I2): Remove, a person's own mistake: a row a person added that no offer names; never the client's, our funding's or one an offer pays off
select lives_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, 'Named Lender', 1, 'lender', current_date from deal where name = 'other'$$,
  'S adds another row');
reset role;
update offers set payoff_advance_id = (select id from funding_advances where lender_name = 'Named Lender') where id = (select draft from fx);
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select is(pg_temp.removed('Staff Lender'), 1, 'S removes a row a person added');
select is(pg_temp.removed('Named Lender'), 0, 'never one an offer pays off');
select is(pg_temp.removed('Summit Ridge Capital'), 0, 'nor the client''s own');
select throws_ok($$insert into funding_advances (client_id, opportunity_id, lender_name, balance_cents, source, as_of) select client_id, id, 'Ours', 1, 'funded_here', current_date from deal where name = 'other'$$,
  '42501', null, 'our own funding''s row is Mark funded''s');
select throws_ok($$update funding_advances set source = 'funded_here' where id = (select cedar from fx)$$, '42501', null, 'no row turns into it');
select throws_ok($$update funding_advances set opportunity_id = (select id from deal where name = 'none') where id = (select cedar from fx)$$, '42501', null, 'and no row moves to another deal');
reset role;
select ok(not has_table_privilege('anon', 'public.funding_advances', 'select') and has_table_privilege('authenticated', 'public.funding_advances', 'delete')
          and has_table_privilege('service_role', 'public.funding_advances', 'select'),
  'the anonymous role reads nothing; a member deletes (the policy says which rows); the portal''s reads (the service role) select');
update funding_advances set balance_cents = 1420000, as_of = date '2026-10-30' where id = (select summit from fx);

-- ---------------------------------------------------------------- Mark funded (§7.2)

select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select public.deal_mark_funded((select id from deal where name = 'paid'), (select harbor from fx), (select funded_on from fx), 6000000, 4440000)$$,
  'Mark funded with the offer that pays off Summit');
reset role;
select is((select jsonb_build_object('status', r.status, 'by', r.paid_off_offer_id, 'as_of', r.as_of, 'balance', r.balance_cents) from pg_temp.row('Summit Ridge Capital') r),
  jsonb_build_object('status', 'paid_off', 'by', (select offer from fx), 'as_of', (select funded_on from fx), 'balance', 1420000),
  'the advance the funded offer pays off turns paid off, by that offer, on the funded day (its balance as stated)');
select is((pg_temp.row('CEDAR FUNDING')).status, 'open', 'another open advance stays open');
select is((select to_jsonb(r) - array['id', 'client_id', 'opportunity_id', 'created_at', 'updated_at'] from funding_advances r where r.source = 'funded_here' and r.opportunity_id = (select id from deal where name = 'paid')),
  jsonb_build_object('lender_name', 'Harbor Capital', 'lender_id', (select harbor from fx), 'balance_cents', 8100000, 'original_cents', 6000000, 'payback_cents', 8100000,
                     'payment_cents', 60000, 'payment_every', 'daily', 'terms_text', null, 'source', 'funded_here', 'as_of', (select funded_on from fx), 'status', 'open',
                     'paid_off_offer_id', null, 'created_by', '11111111-1111-1111-1111-111111111111'),
  'our funding is a row: the lender, original = funded, payback and payment from the offer, balance = payback, as of the funded day');
select is(pg_temp.position('paid'), 2, 'the position is the open advances this offer does not pay off (Cedar), plus 1; the positions on file are not read');
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select public.deal_mark_funded((select id from deal where name = 'paid'), (select harbor from fx), (select funded_on from fx), 6000000, 4440000)$$,
  'Mark funded again with the same figures');
reset role;
select is((select count(*)::int from funding_advances where source = 'funded_here' and opportunity_id = (select id from deal where name = 'paid')), 1, 'adds no second row');
select pg_temp.as('44444444-4444-4444-4444-444444444444', 'aal2');
select is(pg_temp.removed(null, 'funded_here'), 0,
  'EN918 (I2): our funding''s row is never removed, though a person (Mark funded''s) added it');
reset role;

-- EN918 (M8): the advance the funded offer pays off was already marked paid off by hand: it stays as staff left it
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select public.deal_mark_funded((select id from deal where name = 'hand'), (select harbor from fx), (select funded_on from fx), 1000000, 900000)$$,
  'Mark funded when the advance it pays off was marked paid off by hand');
reset role;
select is((select jsonb_build_object('status', r.status, 'by', r.paid_off_offer_id, 'as_of', r.as_of) from pg_temp.row('Hand Lender') r),
  '{"status": "paid_off", "by": null, "as_of": "2026-11-01"}'::jsonb, 'it stays paid off by hand, on its own day');
select is(pg_temp.position('hand'), 1, 'and counts as no open advance: the position is 1');
select is((select count(*)::int from funding_advances r where r.source = 'funded_here' and r.opportunity_id = (select id from deal where name = 'hand')), 1, 'our funding''s row is added');

-- a deal with no rows: today's position (the positions on file plus 1); our row without an offer has no balance
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select public.deal_mark_funded((select id from deal where name = 'none'), (select harbor from fx), (select funded_on from fx), 5000000, 4800000)$$, 'Mark funded a deal with no rows');
reset role;
select is(pg_temp.position('none'), 3, 'no rows keeps today''s position: 2 on file, plus 1');
select is((select jsonb_build_object('lender', r.lender_name, 'original', r.original_cents, 'balance', r.balance_cents, 'payback', r.payback_cents) from funding_advances r where r.opportunity_id = (select id from deal where name = 'none')),
  '{"lender": "Harbor Capital", "original": 5000000, "balance": null, "payback": null}'::jsonb, 'its own row: no accepted offer, so no payback or balance yet');

-- without the lender hub there is no lender to name
select pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2');
select lives_ok($$select public.deal_mark_funded((select id from deal where name = 'nohub'), null, (select funded_on from fx), 5000000, 4800000)$$, 'Mark funded without the lender hub');
reset role;
select is((select jsonb_build_object('lender', r.lender_name, 'lender_id', r.lender_id, 'original', r.original_cents, 'source', r.source) from funding_advances r where r.opportunity_id = (select id from deal where name = 'nohub')),
  '{"lender": "Our funding", "lender_id": null, "original": 5000000, "source": "funded_here"}'::jsonb, 'our funding still has its row');

-- ---------------------------------------------------------------- deleting: an advance a published offer names, and its client

select lives_ok($$delete from funding_advances where id = (select summit from fx)$$, 'an advance a published offer names is deleted (by the superuser: no member deletes)');
select is((select jsonb_build_object('advance', payoff_advance_id, 'payoff', payoff_cents, 'choice', client_choice) from offers where id = (select offer from fx)),
  '{"advance": null, "payoff": 1420000, "choice": "accepted"}'::jsonb, 'the offer forgets it (the key''s set null); nothing else of it changes');
insert into offers (client_id, submission_id, opportunity_id, amount_cents, no_disclosure_reason, published_at, payoff_advance_id)
  select s.client_id, s.id, s.opportunity_id, 1, 'no_state_rule', now(), (select id from funding_advances where lender_name = 'Old Lender')
  from submissions s join opportunities o on o.id = s.opportunity_id where o.name = 'paid';
select lives_ok($$delete from clients where id = (select k from fx)$$, 'a client whose published offer names an advance is deleted with everything');

-- ---------------------------------------------------------------- the definer

select ok((select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int)'::regprocedure)
          and not has_function_privilege('anon', 'public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int)', 'execute')
          and has_function_privilege('authenticated', 'public.deal_mark_funded(bigint, bigint, date, bigint, bigint, int)', 'execute'),
  'deal_mark_funded: a definer with an empty search path, for members only');

select * from finish();
rollback;
