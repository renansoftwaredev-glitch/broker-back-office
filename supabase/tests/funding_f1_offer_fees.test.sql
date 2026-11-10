begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2j (ruling EN758; C477, a release condition; funding spec §13.2, §13.5): link_portal_view gives, per published offer the portal
-- shows, deal_mark_funded's no-fee facts (submitted, SBA, card product, the lender bars the fee), and once for the file the fee terms the
-- client agreed (the newest fee consent in force for the deal's contact) as numbers with the date agreed; never the commission, the fee
-- line or another client's or contact's terms.
-- Fixtures (superuser; rolled back at the end): clients A and B (funding, an internal plan: the lender hub). Each deal has its own contact
-- and one link (token "fees-<deal>"). A's lenders: Harbor (its agreement allows a client fee), Bayview (bars it), Cove (not stated), Delta
-- (no agreement), Eagle (one agreement allows, one bars), Fern (bars, but that agreement ended). Main's offers: one from each lender for a
-- Term loan, then Harbor's SBA, Business credit card and 0% card; Harbor's unpublished Line of credit and Bayview's declined Equipment
-- offer are not the client's to see. Fix round 1 (EN761): each offer gives its amount as the lender states it (Main's differ by offer; Net's
-- second offer, a Line of credit, states none).
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, pack_key, timezone) select id, v.n, 'funding', 'America/Chicago' from agencies, (values ('A'), ('B')) v (n);
insert into client_plans (client_id, internal) select id, true from clients on conflict (client_id) do update set internal = true;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'submitted', 'Submitted', 70, 'open' from pipelines;
insert into authorization_texts (client_id, kind, title, body, body_sha256)
  select id, 'fee_terms', 'Our fee', 'Text of our fee', sha256(convert_to('Text of our fee', 'UTF8')) from clients;

create function pg_temp.c(p_name text) returns bigint language sql stable as $$ select id from public.clients where name = p_name $$;
-- a deal of the client with its own contact and one link
create function pg_temp.deal(p_client text, p_name text, p_custom jsonb) returns bigint language plpgsql as $$
declare
  v_contact bigint;
  v_deal bigint;
begin
  insert into public.contacts (client_id, first_name, email) values (pg_temp.c(p_client), p_name, lower(p_name) || '@example.test') returning id into v_contact;
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select s.client_id, s.pipeline_id, s.id, v_contact, p_name, p_custom from public.pipeline_stages s where s.client_id = pg_temp.c(p_client)
  returning id into v_deal;
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  values (pg_temp.c(p_client), v_contact, v_deal, sha256(convert_to('fees-' || p_name, 'UTF8')), now() + interval '14 days', now());
  return v_deal;
end $$;
-- a fee consent the deal's contact gave at p_at
create function pg_temp.consent(p_deal text, p_scope jsonb, p_at timestamptz) returns bigint language sql as $$
  insert into public.authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select o.client_id, o.contact_id, 'fee_terms', t.id, t.body_sha256, 'granted', p_scope, p_at
  from public.opportunities o join public.authorization_texts t on t.client_id = o.client_id where o.name = p_deal
  returning id
$$;
-- a lender of A, with one agreement per value of extra_client_fee_allowed given (null: not stated)
create function pg_temp.lender(p_name text, p_allows boolean[]) returns void language plpgsql as $$
declare
  v_lender bigint;
begin
  insert into public.lenders (client_id, name, class, status) values (pg_temp.c('A'), p_name, 'term', 'active') returning id into v_lender;
  insert into public.lender_agreements (client_id, lender_id, extra_client_fee_allowed) select pg_temp.c('A'), v_lender, a from unnest(p_allows) a;
end $$;
-- an offer on the deal from the lender: a submission of the product at the status, its offer published unless told otherwise
create function pg_temp.offer(p_deal text, p_lender text, p_product text, p_status text default 'offer', p_published boolean default true,
                               p_amount bigint default 6000000)
returns bigint language plpgsql as $$
declare
  v_submission bigint;
  v_offer bigint;
begin
  insert into public.submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, p_product, p_status, now() - interval '3 days', '{}'
  from public.opportunities o join public.lenders l on l.client_id = o.client_id and l.name = p_lender where o.name = p_deal
  returning id into v_submission;
  insert into public.offers (client_id, submission_id, opportunity_id, amount_cents, published_at)
  select s.client_id, s.id, s.opportunity_id, p_amount, case when p_published then now() end from public.submissions s where s.id = v_submission
  returning id into v_offer;
  return v_offer;
end $$;
create function pg_temp.view(p_deal text) returns jsonb language sql stable as $$
  select public.link_portal_view(o.client_id, sha256(convert_to('fees-' || p_deal, 'UTF8'))) from public.opportunities o where o.name = p_deal
$$;
-- the view's offer facts, one line per offer: "<lender> <product>: submitted sba card bars"
create function pg_temp.fees(p_deal text) returns text language sql stable as $$
  select string_agg(l.name || ' ' || u.product || ': ' || concat_ws(' ', x ->> 'submitted', x ->> 'sba', x ->> 'card', x ->> 'lender_bars_fee'), ' | ' order by n)
  from jsonb_array_elements(pg_temp.view(p_deal) -> 'offer_fees') with ordinality e (x, n)
  join public.offers f on f.id = (x ->> 'offer_id')::bigint
  join public.submissions u on u.id = f.submission_id
  join public.lenders l on l.id = u.lender_id
$$;
-- every number anywhere in the view
create function pg_temp.numbers(p_deal text) returns jsonb language sql stable as $$
  select jsonb_path_query_array(pg_temp.view(p_deal), 'lax $.** ? (@.type() == "number")')
$$;
grant execute on all functions in schema pg_temp to service_role;

select pg_temp.lender(n, a) from (values ('Harbor', array[true]), ('Bayview', array[false]), ('Cove', array[null::boolean]), ('Delta', '{}'::boolean[]),
                                          ('Eagle', array[true, false]), ('Fern', array[false])) v (n, a);
update lender_agreements set status = 'ended' where lender_id = (select id from lenders where name = 'Fern');
select pg_temp.deal('A', d, c::jsonb) from (values ('Main', '{"product": "Term loan"}'), ('Flags', '{"product": "Term loan", "sba_deal": true, "card_product": true}'),
                                                   ('Fixed', '{}'), ('Net', '{}'), ('Revoked', '{}'), ('Legacy', '{}'), ('None', '{}'), ('Moved', '{}')) v (d, c);
select pg_temp.deal('B', 'Other', '{}');
select pg_temp.offer('Main', l, 'Term loan', 'offer', true, 6000000 + n * 1000) from unnest(array['Harbor', 'Bayview', 'Cove', 'Delta', 'Eagle', 'Fern']) with ordinality u (l, n);
select pg_temp.offer('Main', 'Harbor', p, 'offer', true, 6000000 + (6 + n) * 1000) from unnest(array['SBA', 'Business credit card', '0% card']) with ordinality u (p, n);
select pg_temp.offer('Main', 'Harbor', 'Line of credit', 'offer', false);
select pg_temp.offer('Main', 'Bayview', 'Equipment');
update submissions set status = 'declined', decline_code = 'other' where product = 'Equipment';
-- fix round 2 (EN763, task-f1-2j-review.md M4): Cove's Revenue-based financing offer, published, then the file withdrawn from Cove
select pg_temp.offer('Main', 'Cove', 'Revenue-based financing');
update submissions set status = 'withdrawn' where product = 'Revenue-based financing';
select pg_temp.offer(d, 'Harbor', 'Term loan') from unnest(array['Flags', 'Fixed', 'Net', 'Revoked', 'Legacy', 'None', 'Moved']) d;
select pg_temp.offer('Net', 'Harbor', 'Line of credit', 'offer', true, null);

-- the fee consents: Main a rate of the amount funded; Fixed a rate, then an amount (the newest wins); Net a rate of the net disbursed;
-- Revoked one stopped since; Legacy one that names no fee (before FX-0); None none. Another contact of A, and B's client, each agreed a fee.
select pg_temp.consent('Main', '{"fee_bp": 300, "fee_basis": "funded_amount"}', '2026-10-30 14:00:00+00');
select pg_temp.consent('Fixed', '{"fee_bp": 500, "fee_basis": "net_disbursed"}', '2026-10-01 10:00:00+00');
select pg_temp.consent('Fixed', '{"fee_cents": 150000}', '2026-10-02 10:00:00+00');
select pg_temp.consent('Net', '{"fee_bp": 250, "fee_basis": "net_disbursed"}', '2026-10-03 10:00:00+00');
select pg_temp.consent('Revoked', '{"fee_bp": 300, "fee_basis": "net_disbursed"}', '2026-10-04 10:00:00+00');
insert into authorizations (client_id, contact_id, kind, status, revokes_id, scope, captured_at)
  select a.client_id, a.contact_id, 'fee_terms', 'revoked', a.id, '{}', '2026-10-05 10:00:00+00'
  from authorizations a join contacts k on k.id = a.contact_id where k.first_name = 'Revoked';
select pg_temp.consent('Legacy', '{}', '2026-10-06 10:00:00+00');
select pg_temp.consent('Other', '{"fee_cents": 5550000}', '2026-10-07 10:00:00+00');
insert into contacts (client_id, first_name) values (pg_temp.c('A'), 'Stranger');
insert into authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
  select k.client_id, k.id, 'fee_terms', t.id, t.body_sha256, 'granted', '{"fee_cents": 7770000}', '2026-10-08 10:00:00+00'
  from contacts k join authorization_texts t on t.client_id = k.client_id where k.first_name = 'Stranger';
-- Main's money rows staff see: a commission rule, an expected commission and a fee line (each a figure the client must never get)
insert into lender_commission_rules (client_id, agreement_id, rate_bp, basis)
  select a.client_id, a.id, 4321, 'funded_amount' from lender_agreements a join lenders l on l.id = a.lender_id where l.name = 'Harbor';
insert into commissions (client_id, opportunity_id, lender_id, rate_bp, basis, expected_cents)
  select o.client_id, o.id, l.id, 4321, 'funded_amount', 6543210 from opportunities o, lenders l where o.name = 'Main' and l.name = 'Harbor';
insert into deal_fees (client_id, opportunity_id, base_cents, rate_bp, fixed_cents, basis)
  select client_id, id, 6000000, null, 8765432, 'net_disbursed' from opportunities where name = 'Main';
-- Moved: another contact of A holds the deal now; the link is still its first contact's
update opportunities set contact_id = (select id from contacts where first_name = 'Stranger') where name = 'Moved';

set local role service_role;

-- ---------------------------------------------------------------- (a) each offer's no-fee facts, as deal_mark_funded reads them

select is(pg_temp.fees('Main'),
  'Harbor Term loan: true false false false | Bayview Term loan: true false false true | Cove Term loan: true false false false | '
  'Delta Term loan: true false false false | Eagle Term loan: true false false false | Fern Term loan: true false false false | '
  'Harbor SBA: true true false false | Harbor Business credit card: true false true false | Harbor 0% card: true false true false',
  'Main: one line per offer the client sees, oldest first; an unpublished offer and a declined or withdrawn submission''s are not there');
select is((pg_temp.view('Main') -> 'offer_fees' -> 1 ->> 'lender_bars_fee')::boolean, true, '... a lender whose agreement bars a client fee bars it');
select is(array[(pg_temp.view('Main') -> 'offer_fees' -> 2 ->> 'lender_bars_fee')::boolean, (pg_temp.view('Main') -> 'offer_fees' -> 3 ->> 'lender_bars_fee')::boolean],
  array[false, false], '... an agreement that does not state it, or no agreement, does not bar it');
select is((pg_temp.view('Main') -> 'offer_fees' -> 4 ->> 'lender_bars_fee')::boolean, false, '... nor an agreement that bars it beside an active one that allows it');
select is((pg_temp.view('Main') -> 'offer_fees' -> 5 ->> 'lender_bars_fee')::boolean, false, '... nor an agreement that ended');
select is(pg_temp.view('Main') -> 'offer_fees' -> 6 -> 'sba', 'true'::jsonb, '... an SBA submission is SBA');
select is(array[pg_temp.view('Main') -> 'offer_fees' -> 7 -> 'card', pg_temp.view('Main') -> 'offer_fees' -> 8 -> 'card'], array['true'::jsonb, 'true'::jsonb],
  '... a business credit card or a 0% card is a card product');
select is(pg_temp.fees('Flags'), 'Harbor Term loan: true true true false', 'Flags: the deal''s own SBA and card flags count for a Term loan offer too');
select is((select count(*)::int from jsonb_array_elements(pg_temp.view('Main') -> 'offer_fees') x
           where x ? 'offer_id' and x ? 'amount_cents' and (x - array['offer_id', 'submitted', 'sba', 'card', 'lender_bars_fee', 'amount_cents']) = '{}'),
  9, '... each offer gives its id, the four facts and its amount, nothing else');
-- fix round 1 (EN761): the worked fee's base is the published offer's own amount, as the lender states it
select is((select count(*)::int from jsonb_array_elements(pg_temp.view('Main') -> 'offer_fees') x
           join offers f on f.id = (x ->> 'offer_id')::bigint where x -> 'amount_cents' = to_jsonb(f.amount_cents) and f.amount_cents <> 6000000),
  9, 'Main: each offer gives its own amount in cents');
select is((select jsonb_agg(x -> 'amount_cents' order by n) from jsonb_array_elements(pg_temp.view('Net') -> 'offer_fees') with ordinality e (x, n)),
  '[6000000, null]'::jsonb, 'Net: an offer that states no amount gives null');

-- ---------------------------------------------------------------- (a) the fee terms the client agreed, as numbers with the date

select is((pg_temp.view('Main') -> 'fee_terms') - 'agreed_at', '{"cents": null, "bp": 300, "basis": "funded_amount"}'::jsonb,
  'Main: a rate in basis points with what it applies to');
select is((pg_temp.view('Main') -> 'fee_terms' ->> 'agreed_at')::timestamptz, '2026-10-30 14:00:00+00'::timestamptz, '... and the time the client agreed it');
select is((pg_temp.view('Fixed') -> 'fee_terms') - 'agreed_at', '{"cents": 150000, "bp": null, "basis": null}'::jsonb, 'Fixed: the newest consent wins: an amount in cents');
select is((pg_temp.view('Fixed') -> 'fee_terms' ->> 'agreed_at')::timestamptz, '2026-10-02 10:00:00+00'::timestamptz, '... agreed on the newer date');
select is((pg_temp.view('Net') -> 'fee_terms') - 'agreed_at', '{"cents": null, "bp": 250, "basis": "net_disbursed"}'::jsonb, 'Net: a rate of the net disbursed');
select is(array[pg_temp.view('Revoked') -> 'fee_terms', pg_temp.view('Legacy') -> 'fee_terms', pg_temp.view('None') -> 'fee_terms', pg_temp.view('Flags') -> 'fee_terms'],
  array['null'::jsonb, 'null'::jsonb, 'null'::jsonb, 'null'::jsonb],
  'Revoked, Legacy, None, Flags: no consent in force names a fee, so there are no terms (no_fee_agreed)');
select is((pg_temp.view('Other') -> 'fee_terms') - 'agreed_at', '{"cents": 5550000, "bp": null, "basis": null}'::jsonb, 'Other: B''s own client sees its own terms');

-- ---------------------------------------------------------------- (f) only the link's own deal and contact; never the commission

select is(array[pg_temp.view('Moved') -> 'offer_fees', pg_temp.view('Moved') -> 'fee_terms'], array['[]'::jsonb, 'null'::jsonb],
  'Moved: a deal no longer the link contact''s gives no offers and no terms');
select is((select array_agg(n order by n) from jsonb_array_elements(pg_temp.numbers('Main')) n where n::numeric in (4321, 6543210, 8765432, 5550000, 7770000)),
  null, 'Main: no commission rate or amount, no fee line, and no other client''s or contact''s fee is anywhere in the view');
-- fix round 1 (EN761): amount_cents is now the offer's own (as published); the fee line's and the commission's keys stay out
select ok(pg_temp.view('Main')::text !~* 'commission|expected|clawback|payout|fee_line|base_cents|fixed_cents|rate_bp', '... nor any key of them');
select is(public.link_portal_view(pg_temp.c('A'), sha256(convert_to('fees-Other', 'UTF8'))), null, 'B''s token read as A''s client finds no link');
reset role;
-- offers are the lender hub's (PL17): on a plan without it the portal shows none, so it gives no offer facts either
update client_plans set internal = false, plan_key = 'starter', addons = '{}' where client_id = pg_temp.c('A');
set local role service_role;
select is(pg_temp.view('Main') -> 'offer_fees', '[]'::jsonb, 'Main without the lender hub: no offer facts');
reset role;

select is((select p.prosecdef::text || ':' || coalesce(array_to_string(p.proconfig, ','), '') from pg_proc p
           where p.oid = 'public.link_portal_view(bigint, bytea)'::regprocedure),
  'true:search_path=""', 'link_portal_view stays a definer with search_path ''''');
select is((select array_agg(r order by r) from unnest(array['public', 'anon', 'authenticated', 'service_role']) r
           where r = 'public' and exists (select 1 from pg_proc p, aclexplode(p.proacl) x where p.oid = 'public.link_portal_view(bigint, bytea)'::regprocedure and x.grantee = 0)
              or r <> 'public' and has_function_privilege(r, 'public.link_portal_view(bigint, bytea)', 'execute')),
  array['service_role'], '... run by the service role only');

select * from finish();
rollback;
