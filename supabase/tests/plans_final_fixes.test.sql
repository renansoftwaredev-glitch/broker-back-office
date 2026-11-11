begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(41);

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

-- The final review's fixes of plans and entitlements (rulings PL16, PL1c, PL17). Fixtures (superuser, no user, so the row guard lets them
-- in; rolled back at the end; clients back-dated so the settings audit sees them as existing). Agency 1, M its owner. Funding clients A on
-- Starter with no add-on, L on Starter plus the lender_hub add-on, K Trifecta's own account. Each has a business funding pipeline (Closing,
-- Funded) and three deals at Closing: "fund" (Term loan) and "sba" (an SBA deal), each with a stored funding confirmation and nothing
-- lender-side, and "lender" with the client's lender, a submission (A's at Offer, the others sent), two published offers (one with a
-- reason, one with a disclosure whose key is in the vault), a live link for the deal's contact and a commission (A's received $10.00 with
-- $5.00 clawed back, so each money definer's own refusal would tell that state).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.n, 'funding', 'America/Chicago', now() - interval '1 day' from agencies a cross join (values ('A'), ('L'), ('K')) v (n);
insert into client_plans (client_id, plan_key, addons, internal)
  select id, case when name = 'K' then null else 'starter' end, case when name = 'L' then '{lender_hub}'::text[] else '{}' end, name = 'K'
  from clients;
insert into contacts (client_id, first_name) select id, 'c' || name from clients;
-- FX-0: the fee line is the fee the contact agreed to, here 10% of the net disbursed
insert into authorization_texts (client_id, kind, title, body, body_sha256, published_by)
  select id, 'fee_terms', 'Fee terms', 'Fee terms text', sha256(convert_to('Fee terms text', 'UTF8')), '11111111-1111-1111-1111-111111111111' from clients;
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope)
  select t.client_id, k.id, 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_bp": 1000, "fee_basis": "net_disbursed"}'
  from authorization_texts t join contacts k on k.client_id = t.client_id;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind
  from pipelines p cross join (values ('closing', 'Closing', 1, 'open'), ('funded', 'Funded', 2, 'won')) v (k, n, pos, kind);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select c.id, p.id, s.id, ct.id, c.name || ' ' || v.n, v.custom::jsonb
  from clients c
  join pipelines p on p.client_id = c.id
  join pipeline_stages s on s.pipeline_id = p.id and s.key = 'closing'
  join contacts ct on ct.client_id = c.id
  cross join (values ('fund', '{"product": "Term loan"}'), ('sba', '{"product": "SBA", "sba_deal": true}'), ('lender', '{"product": "Term loan"}')) v (n, custom);
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, received_on, storage_path)
  select o.client_id, o.id, case when o.name like '% lender' then 'lender_disclosure' else 'funding_confirmation' end, 'confirmation-1.pdf',
         'application/pdf', 1, 'stored', 'staff', '2026-10-09', o.client_id || '/' || gen_random_uuid()
  from opportunities o;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version)
  select client_id, id, '\x0102'::bytea, 'v1' from vault_documents where class = 'lender_disclosure';
insert into lenders (client_id, name, class, status) select id, 'Lender ' || name, 'term', 'active' from clients;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', case when l.name = 'Lender A' then 'offer' else 'submitted' end, now(), '{}'
  from opportunities o join lenders l on l.client_id = o.client_id
  where o.name like '% lender';
insert into offers (client_id, submission_id, opportunity_id, amount_cents, published_at, no_disclosure_reason)
  select client_id, id, opportunity_id, 1000000, now(), 'small_provider' from submissions;
insert into offers (client_id, submission_id, opportunity_id, amount_cents, published_at, disclosure_document_id, disclosure_sent_at)
  select s.client_id, s.id, s.opportunity_id, 2000000, now(), d.id, now()
  from submissions s join vault_documents d on d.opportunity_id = s.opportunity_id and d.class = 'lender_disclosure';
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('final-fixes-' || o.client_id, 'UTF8')), now() + interval '14 days'
  from opportunities o where o.name like '% lender';
insert into commissions (client_id, opportunity_id, lender_id, received_cents, received_on, clawed_back_cents, clawed_back_on)
  select o.client_id, o.id, l.id, v.received, v.received_on, v.clawed, v.received_on
  from opportunities o
  join lenders l on l.client_id = o.client_id
  cross join lateral (select case when l.name = 'Lender A' then 1000 end as received, case when l.name = 'Lender A' then 500 end as clawed,
                             case when l.name = 'Lender A' then current_date - 2 end as received_on) v
  where o.name like '% lender';

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'L') as l,
  (select id from clients where name = 'K') as k,
  (select id from opportunities where name = 'A fund') as a_fund,
  (select id from opportunities where name = 'A sba') as a_sba,
  (select id from opportunities where name = 'A lender') as a_deal,
  (select id from opportunities where name = 'L fund') as l_fund,
  (select id from opportunities where name = 'K fund') as k_fund,
  (select s.id from pipeline_stages s join clients c on c.id = s.client_id where c.name = 'A' and s.key = 'funded') as funded_a,
  (select id from lenders where name = 'Lender A') as lender_a,
  (select id from lenders where name = 'Lender L') as lender_l,
  (select id from lenders where name = 'Lender K') as lender_k,
  (select s.id from submissions s join lenders l on l.id = s.lender_id where l.name = 'Lender A') as sub_a,
  (select s.id from submissions s join lenders l on l.id = s.lender_id where l.name = 'Lender L') as sub_l,
  (select s.id from submissions s join lenders l on l.id = s.lender_id where l.name = 'Lender K') as sub_k,
  (select o.id from offers o join clients c on c.id = o.client_id where c.name = 'A' and o.disclosure_document_id is null) as offer_a,
  (select o.id from offers o join clients c on c.id = o.client_id where c.name = 'L' and o.disclosure_document_id is null) as offer_l,
  (select o.id from offers o join clients c on c.id = o.client_id where c.name = 'K' and o.disclosure_document_id is null) as offer_k,
  (select o.id from offers o join clients c on c.id = o.client_id where c.name = 'A' and o.disclosure_document_id is not null) as disclosed_a,
  (select o.id from offers o join clients c on c.id = o.client_id where c.name = 'L' and o.disclosure_document_id is not null) as disclosed_l,
  (select o.id from offers o join clients c on c.id = o.client_id where c.name = 'K' and o.disclosure_document_id is not null) as disclosed_k,
  (select m.id from commissions m join lenders l on l.id = m.lender_id where l.name = 'Lender A') as comm_a,
  (select m.id from commissions m join lenders l on l.id = m.lender_id where l.name = 'Lender L') as comm_l,
  (select m.id from commissions m join lenders l on l.id = m.lender_id where l.name = 'Lender K') as comm_k,
  (select sha256(convert_to('final-fixes-' || id, 'UTF8')) from clients where name = 'A') as token_a,
  (select sha256(convert_to('final-fixes-' || id, 'UTF8')) from clients where name = 'L') as token_l,
  (select sha256(convert_to('final-fixes-' || id, 'UTF8')) from clients where name = 'K') as token_k,
  (now() at time zone 'America/Chicago')::date - 1 as day;
grant select on fx to authenticated, service_role;

-- as(user, aal): the user's JWT claims, and role authenticated (`reset role` afterwards keeps the claims for superuser calls).
create function pg_temp.as(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------- PL16: Mark funded without the lender hub (owner M, client A)
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select is((select deal_mark_funded(a_fund, null, day, 5000000, 4850000) from fx), '{"fee": "created", "commission": "off"}'::jsonb,
  'without the lender hub Mark funded records the deal funded with its fee line and no commission (PL16)');
select is((select o.status || ':' || s.key || ':' || (o.custom ->> 'funded_amount') || ':' || (o.custom ->> 'net_disbursed')
           from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select a_fund from fx)),
  'won:funded:5000000:4850000', '... the deal is won at Funded with its figures');
select is((select base_cents || ':' || rate_bp || ':' || amount_cents || ':' || status from deal_fees where opportunity_id = (select a_fund from fx)),
  '4850000:1000:485000:to_invoice', '... and its fee line is the agreed 10% of the net disbursed, to invoice');
select is((select deal_mark_funded(a_fund, null, day, 5000000, 4850000) from fx), '{"fee": "exists", "commission": "off"}'::jsonb,
  'marking it again with the same figures says it is already marked');
select throws_ok($$select deal_mark_funded(a_fund, null, day, 6000000, 4850000) from fx$$, '22023', 'This deal is already marked funded with other figures.',
  '... and other figures are refused');
select throws_ok($$select deal_mark_funded(a_sba, lender_a, day, 5000000, 4850000) from fx$$, 'PL001', null,
  'a lender, the commission part, is refused with PL001 without the lender hub');
select is((select deal_mark_funded(a_sba, null, day, 5000000, 4850000) from fx), '{"fee": "sba", "commission": "off"}'::jsonb,
  'the deal''s own fee rule still holds without the lender hub: an SBA deal gets no fee line ...');
select is((select count(*) from deal_fees where opportunity_id = (select a_sba from fx)), 0::bigint, '... and none is written');
select throws_ok($$update opportunities set stage_id = (select funded_a from fx) where id = (select a_deal from fx)$$, 'CR024', null,
  'a funding deal still reaches Funded only through Mark funded');
reset role;
select is((select count(*) from commissions where opportunity_id in ((select a_fund from fx), (select a_sba from fx))), 0::bigint,
  'no commission row is written without the lender hub');

-- ---------------------------------------------------------------- the lender hub (L) and an own account (K): Mark funded as before
do $$ begin perform pg_temp.as('11111111-1111-1111-1111-111111111111', 'aal2'); end $$;
select throws_ok($$select deal_mark_funded(l_fund, null, day, 5000000, 4850000) from fx$$, '22023', 'lender not found',
  'with the lender hub the lender is still required');
select is((select deal_mark_funded(l_fund, lender_l, day, 5000000, 4850000) from fx), '{"fee": "never_submitted", "commission": "not_stated"}'::jsonb,
  'with the add-on Mark funded keeps the fee rule that reads the submissions, and the commission');
select is((select deal_mark_funded(k_fund, lender_k, day, 5000000, 4850000) from fx), '{"fee": "never_submitted", "commission": "not_stated"}'::jsonb,
  '... and so does an own account');
select is((select count(*) from commissions where opportunity_id in ((select l_fund from fx), (select k_fund from fx))), 2::bigint,
  '... each with its commission row');

-- ---------------------------------------------------------------- PL1c: the last lender-side definers check the hub first (A)
-- Each call below would get the function's own 22023 sentence, which tells the hidden row's state: A's submission is at Offer (no step
-- back to acknowledged; already sent), its offer is published, and its commission has $5.00 clawed back of $10.00 received.
select throws_ok($$select submission_set_status(sub_a, 'acknowledged', null) from fx$$, 'PL001', null,
  'submission_set_status refuses a client without the lender hub with PL001 before its own answer (PL1c)');
select throws_ok($$select submission_mark_sent(sub_a, '{}', '{}') from fx$$, 'PL001', null, 'submission_mark_sent too');
select throws_ok($$select offer_publish(offer_a, null, 'small_provider') from fx$$, 'PL001', null, 'offer_publish too');
select throws_ok($$select commission_record(comm_a, 100, day) from fx$$, 'PL001', null, 'commission_record too');
select throws_ok($$select commission_clawback(comm_a, 2000, day, 'Repaid early') from fx$$, 'PL001', null, 'commission_clawback too');
select throws_ok($$select commission_returned(comm_a, 1000, day) from fx$$, 'PL001', null, 'commission_returned too');
-- a client with the add-on (L) and an own account (K) get the functions' own answers
select lives_ok($$select submission_set_status(sub_l, 'acknowledged', null) from fx$$, 'submission_set_status works with the add-on');
select throws_ok($$select submission_mark_sent(sub_l, '{}', '{}') from fx$$, '22023', 'This submission was already sent.', '... submission_mark_sent answers');
select throws_ok($$select offer_publish(offer_l, null, 'small_provider') from fx$$, '22023', 'This offer is already published.', '... offer_publish answers');
select lives_ok($$select commission_record(comm_l, 1000, day) from fx$$, '... commission_record works');
select lives_ok($$select commission_clawback(comm_l, 500, day, 'Repaid early') from fx$$, '... commission_clawback works');
select lives_ok($$select commission_returned(comm_l, 500, day) from fx$$, '... and commission_returned works');
select lives_ok($$select submission_set_status(sub_k, 'acknowledged', null) from fx$$, 'submission_set_status works for an own account');
select throws_ok($$select submission_mark_sent(sub_k, '{}', '{}') from fx$$, '22023', 'This submission was already sent.', '... submission_mark_sent answers');
select throws_ok($$select offer_publish(offer_k, null, 'small_provider') from fx$$, '22023', 'This offer is already published.', '... offer_publish answers');
select lives_ok($$select commission_record(comm_k, 1000, day) from fx$$, '... commission_record works');
select lives_ok($$select commission_clawback(comm_k, 500, day, 'Repaid early') from fx$$, '... commission_clawback works');
select lives_ok($$select commission_returned(comm_k, 500, day) from fx$$, '... and commission_returned works');

-- ---------------------------------------------------------------- PL17: the client's document link follows the lender hub (service role)
reset role;
set local request.jwt.claims = '';
set local role service_role;
select is((select array[client_module_on(a, 'lender_hub'), client_module_on(l, 'lender_hub'), client_module_on(k, 'lender_hub')] from fx),
  array[false, true, true], 'client_module_on tells the link whether the client has the lender hub');
select throws_ok($$select link_offer_choice(a, token_a, offer_a, 'accepted', 'ua') from fx$$, 'PL001', null,
  'the link refuses an offer choice when the client''s lender hub is off (PL17)');
select throws_ok($$select link_disclosure_key(a, token_a, disclosed_a) from fx$$, 'PL001', null, '... and an offer''s disclosure');
select lives_ok($$select link_offer_choice(l, token_l, offer_l, 'accepted', 'ua') from fx$$, 'a client with the add-on still chooses an offer');
select lives_ok($$select link_offer_choice(k, token_k, offer_k, 'accepted', 'ua') from fx$$, '... and so does an own account');
select lives_ok($$select link_disclosure_key(l, token_l, disclosed_l) from fx$$, 'a client with the add-on still opens a disclosure');
select lives_ok($$select link_disclosure_key(k, token_k, disclosed_k) from fx$$, '... and so does an own account');
reset role;
select is((select array_agg(has_function_privilege(r, 'public.client_module_on(bigint, text)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, false, true], 'client_module_on is for the service role only');
select ok((select prosecdef and provolatile = 's' and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.client_module_on(bigint, text)'::regprocedure),
  '... a stable definer with an empty search_path');

select * from finish();
rollback;
