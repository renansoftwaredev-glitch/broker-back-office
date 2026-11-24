begin;
create extension if not exists pgtap with schema extensions;
select plan(76);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F2-C1 (funding F-2 spec §6.2, §6.6): the online application's new questions through link_application_answers. Nina has no company
-- (step 2 makes it), Dee's company is on file with a ZIP and a website and nothing else (C1: kept, the blanks filled, a typed difference a
-- staff task), Sig's application is signed (nothing more is taken).
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone, pack_key) select id, 'Shop', 'America/New_York', 'funding' from agencies;
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'docs_needed', 'Docs needed', 3, 'open' from pipelines;
insert into companies (client_id, name, domain, custom) select id, 'Dee Bakery LLC', 'deebakery.com', '{"business_zip": "60601", "hq_state": "IL"}' from clients;
insert into contacts (client_id, first_name, email, company_id, custom)
  select c.id, v.n, lower(v.n) || '@example.test', case when v.n = 'Dee' then (select id from companies) end, '{"home_zip": "10001", "home_phone": "+12125550100"}'::jsonb
  from clients c, (values ('Nina'), ('Dee'), ('Sig')) v (n);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, custom)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name, '{"renewal_of_deal": 7}' from pipeline_stages s join contacts k on k.client_id = s.client_id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days', now() from opportunities o;
insert into document_requests (client_id, link_id, kind, position, title, status)
  select l.client_id, l.id, 'application', 1, 'Review and sign', case when k.first_name = 'Sig' then 'done' else 'needed' end
  from document_links l join contacts k on k.id = l.contact_id;

create function pg_temp.c() returns bigint language sql stable as $$ select id from public.clients $$;
create function pg_temp.k(p_name text) returns bigint language sql stable as $$ select id from public.contacts where first_name = p_name $$;
create function pg_temp.deal(p_name text) returns jsonb language sql stable as $$ select custom from public.opportunities where name = p_name or contact_id = pg_temp.k(p_name) $$;
create function pg_temp.firm(p_name text) returns public.companies language sql stable as $$
  select x.* from public.companies x join public.contacts k on k.company_id = x.id where k.first_name = p_name $$;
-- step 2 as the page's schema shapes it (intake.ts), with p_change laid over it
create function pg_temp.two(p_name text, p_change jsonb default '{}') returns void language sql as $$
  select public.link_application_answers(pg_temp.c(), sha256(convert_to('own-' || p_name, 'UTF8')), 2,
    jsonb_build_object('legal_name', case p_name when 'Dee' then 'Dee Bakery LLC' else p_name || ' Bakery LLC' end, 'dba', '', 'entity_type', 'LLC',
      'industry', 'Bakery', 'state', 'NY', 'started', '2021-04', 'monthly_sales_cents', 4200000, 'credit_range', '700-749', 'owners', '[]'::jsonb,
      'business_street', '40 Mott Street', 'business_city', 'New York', 'business_zip', '10013', 'location_phone', '+12125550110', 'website', 'ninabakery.com',
      'incorporation_state', 'DE', 'annual_sales_cents', 50400000, 'card_sales_cents', 1500000, 'property_type', 'Rent', 'property_current', true,
      'property_payment_cents', 450000, 'landlord_name', 'Mott Realty', 'landlord_contact', 'Ann Mott', 'landlord_phone', '+12125550199', 'seasonal', false,
      'has_advances', true, 'advances', '[{"lender": "Summit Ridge Capital", "balance_cents": 1420000, "payment_cents": 38900, "payment_every": "daily"}]'::jsonb,
      'existing_advances', 0) || p_change)
$$;
create function pg_temp.four(p_name text, p_change jsonb default '{}') returns void language sql as $$
  select public.link_application_answers(pg_temp.c(), sha256(convert_to('own-' || p_name, 'UTF8')), 4,
    '{"home_street": "8 Elm Place", "home_city": "Brooklyn", "home_state": "NY", "home_zip": "11201", "home_phone": "+17185550123"}'::jsonb || p_change)
$$;

-- ---------------------------------------------------------------- step 2 on a contact with no company: everything lands where §6.2 puts it

select lives_ok($$select pg_temp.two('Nina')$$, 'step 2 with the new questions is taken');
select is((select jsonb_build_object('name', f.name, 'domain', f.domain, 'custom', f.custom) from pg_temp.firm('Nina') f),
  '{"name": "Nina Bakery LLC", "domain": "ninabakery.com", "custom": {"business_street": "40 Mott Street", "business_city": "New York", "business_state": "NY",
    "business_zip": "10013", "location_phone": "+12125550110", "incorporation_state": "DE"}}'::jsonb,
  'the new company holds the address (its state is the file''s), the business phone, the state formed and the website''s host');
select is(pg_temp.deal('Nina') - array['entity_type', 'industry', 'state', 'business_started_on', 'months_in_business', 'monthly_revenue_stated', 'credit_range_stated', 'renewal_of_deal',
                                     'application_company'],
  jsonb_build_object('annual_revenue_stated', 50400000, 'monthly_card_sales_stated', 1500000, 'property_type', 'Rent', 'property_current', true, 'property_payment', 450000,
    'landlord_name', 'Mott Realty', 'landlord_contact', 'Ann Mott', 'landlord_phone', '+12125550199', 'seasonal_business', false, 'existing_advances', 1),
  'the deal holds the sales, the place of business and seasonal; the count is the rows''');
-- F2-D (§7.2): the advances listed are the deal's rows, the client's, each with the client's today, made by no person
select is((select jsonb_agg(jsonb_build_object('lender', a.lender_name, 'balance', a.balance_cents, 'payment', a.payment_cents, 'every', a.payment_every, 'source', a.source,
                                               'as_of', a.as_of, 'status', a.status, 'by', a.created_by) order by a.id)
           from funding_advances a where a.opportunity_id = (select id from opportunities where contact_id = pg_temp.k('Nina'))),
  jsonb_build_array(jsonb_build_object('lender', 'Summit Ridge Capital', 'balance', 1420000, 'payment', 38900, 'every', 'daily', 'source', 'client',
                                       'as_of', private.client_today(pg_temp.c()), 'status', 'open', 'by', null)),
  'F2-D: the advances listed are the deal''s rows: the client''s, each with the client''s today');
select is((pg_temp.deal('Nina') ->> 'renewal_of_deal')::int, 7, 'a value step 2 does not ask (renewal_of_deal, v19) stays as it is');
select is(pg_temp.deal('Nina') ->> 'existing_advances', '1', 'the posted count is not taken: the rows make it');

-- the count follows the rows; a no keeps none
-- F2-D: a row a person added (from the statements here) is theirs: step 2 posted again changes only the rows step 2 made. EN918 (M1),
-- EN919: it changes the row of the same lender in place (so it keeps its id), adds a lender not listed before and removes the rest
create temp table nina_first as select id from funding_advances where lender_name = 'Summit Ridge Capital';
insert into funding_advances (client_id, opportunity_id, lender_name, payment_cents, payment_every, source, as_of, created_by)
  select o.client_id, o.id, 'CEDAR FUNDING', 21000, 'daily', 'statements', current_date, '00000000-0000-0000-0000-000000000001'
  from opportunities o where o.contact_id = pg_temp.k('Nina');
select lives_ok($$select pg_temp.two('Nina', '{"advances": [{"lender": "A", "balance_cents": 1}, {"lender": "B", "balance_cents": 2}, {"lender": "C", "balance_cents": 3}]}')$$, 'three rows');
select is(pg_temp.deal('Nina') ->> 'existing_advances', '2', 'three rows are 2 or more');
select is((select string_agg(a.lender_name || ':' || a.source || ':' || coalesce(a.payment_cents::text, '-'), ', ' order by a.id) from funding_advances a
           where a.opportunity_id = (select id from opportunities where contact_id = pg_temp.k('Nina'))),
  'CEDAR FUNDING:statements:21000, A:client:-, B:client:-, C:client:-', 'each row kept in its order, the one a person added kept too; a row without a payment keeps none');
select ok(not exists (select 1 from funding_advances where id = (select id from nina_first)), 'EN919: Summit, no longer listed, is removed; A, B and C are new');
-- an offer pays off A, and B was marked paid off by hand: posted again with two rows, both survive and C goes
insert into lenders (client_id, name, class, status) select id, 'Harbor Capital', 'term', 'active' from clients;
insert into submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, authorization_ids)
  select o.client_id, o.id, l.id, 'Term loan', 'offer', now(), '{}' from opportunities o join lenders l on l.client_id = o.client_id where o.contact_id = pg_temp.k('Nina');
insert into offers (client_id, submission_id, opportunity_id, amount_cents, payoff_advance_id)
  select s.client_id, s.id, s.opportunity_id, 1000000, (select id from funding_advances where lender_name = 'A') from submissions s;
update funding_advances set status = 'paid_off', as_of = date '2026-11-02' where lender_name = 'B';
create temp table nina_kept as select lender_name, id from funding_advances where lender_name in ('A', 'B');
select lives_ok($$select pg_temp.two('Nina', '{"advances": [{"lender": "A", "balance_cents": 5}, {"lender": "B", "balance_cents": 2}]}')$$, 'posted again with two rows');
select is((select string_agg(a.lender_name || ':' || a.balance_cents || ':' || a.status, ', ' order by a.id) from funding_advances a
           where a.opportunity_id = (select id from opportunities where contact_id = pg_temp.k('Nina')) and a.source = 'client'),
  'A:5:open, B:2:paid_off', 'EN918 (M1): A takes its new balance; B stays paid off by hand; C is gone');
select is((select array_agg(a.id order by a.id) from funding_advances a join nina_kept k on k.lender_name = a.lender_name), (select array_agg(id order by id) from nina_kept),
  'each keeps its id');
select is((select o.payoff_advance_id from offers o), (select id from nina_kept where lender_name = 'A'), 'so the offer still pays off A');
select is((select as_of from funding_advances where lender_name = 'B'), date '2026-11-02', 'and B keeps the day it was paid off');
-- EN919 (Important): rows pair by lender, never by place. The client takes out the first of two while an offer pays off the second: the
-- offer still pays off that lender's row
update offers set payoff_advance_id = (select id from nina_kept where lender_name = 'B');
select lives_ok($$select pg_temp.two('Nina', '{"advances": [{"lender": " b ", "balance_cents": 7}]}')$$, 'posted again without A');
select is((select jsonb_build_object('lender', a.lender_name, 'balance', a.balance_cents, 'same', a.id = (select id from nina_kept where lender_name = 'B'))
           from offers o join funding_advances a on a.id = o.payoff_advance_id),
  '{"lender": "b", "balance": 7, "same": true}'::jsonb, 'EN919: the offer still pays off B''s row (the name matched without case or spaces)');
select ok(not exists (select 1 from funding_advances where id = (select id from nina_kept where lender_name = 'A')), 'and A is removed');
select lives_ok($$select pg_temp.two('Nina', '{"has_advances": false, "advances": []}')$$, 'no loans or advances now');
select is(pg_temp.deal('Nina') ->> 'existing_advances', '0', 'a no is 0');
select is((select string_agg(a.lender_name, ', ') from funding_advances a where a.opportunity_id = (select id from opportunities where contact_id = pg_temp.k('Nina'))),
  'CEDAR FUNDING', 'and none of step 2''s rows are kept');
select ok(not exists (select 1 from opportunities where custom ? 'advances_stated'), 'F2-D: no deal keeps the rows in its fields');
select is((select count(*)::int from funding_advances a join opportunities o on o.id = a.opportunity_id where o.contact_id <> pg_temp.k('Nina')), 0,
  'the answers wrote to their own deal only');

-- Neither keeps no payment and no landlord; the optional answers not given are removed
select lives_ok($$select pg_temp.two('Nina', '{"property_type": "Neither", "property_current": null, "card_sales_cents": null}')$$, 'Neither');
select ok(not (pg_temp.deal('Nina') ?| array['property_current', 'property_payment', 'landlord_name', 'landlord_contact', 'landlord_phone', 'monthly_card_sales_stated']),
  'Neither drops the rent or mortgage answers; card sales not given are removed');
select is(pg_temp.deal('Nina') ->> 'property_type', 'Neither', 'and the place of business is Neither');
select lives_ok($$select pg_temp.two('Nina', '{"property_type": "Mortgage", "property_current": false, "property_payment_cents": null, "landlord_name": "", "landlord_contact": "", "landlord_phone": null}')$$,
  'a mortgage, behind, nothing else');
select is(pg_temp.deal('Nina') -> 'property_current', 'false'::jsonb, 'payments not up to date is kept as false');
select ok(not (pg_temp.deal('Nina') ?| array['property_payment', 'landlord_name', 'landlord_contact', 'landlord_phone']), 'blank optional answers are not kept');

-- ---------------------------------------------------------------- C1: an existing company keeps what it holds

select lives_ok($$select pg_temp.two('Dee', '{"website": "deebakery.com"}')$$, 'step 2 on a contact with a company, the same website');
select is((select jsonb_build_object('name', f.name, 'domain', f.domain, 'zip', f.custom ->> 'business_zip', 'street', f.custom ->> 'business_street', 'hq', f.custom ->> 'hq_state',
                                     'formed', f.custom ->> 'incorporation_state') from pg_temp.firm('Dee') f),
  '{"name": "Dee Bakery LLC", "domain": "deebakery.com", "zip": "60601", "street": "40 Mott Street", "hq": "IL", "formed": "DE"}'::jsonb,
  'C1: the ZIP on file is kept; the blank street and state formed are filled; nothing else changes');
select is((select title from tasks where engine_key = 'business_details:' || (select id from opportunities where name = 'Dee Bakery LLC')),
  'Check the business details: ZIP code typed 10013, on file 60601', 'the ZIP that differs is a staff task, naming both');
select lives_ok($$select pg_temp.two('Dee', '{"website": "dee.example.com", "business_zip": "10014"}')$$, 'posted again with another website and ZIP');
select is((select domain from pg_temp.firm('Dee')), 'deebakery.com', 'the website on file is kept');
select is((select string_agg(title, ' | ') from tasks where engine_key = 'business_details:' || (select id from opportunities where name = 'Dee Bakery LLC')),
  'Check the business details: ZIP code typed 10014, on file 60601; website typed dee.example.com, on file deebakery.com',
  'one task per deal, naming the newest typed values, each beside the one on file');
select is((select count(*)::int from tasks where engine_key like 'business_name:%'), 0, 'the same business name makes no name task');

-- EN897 M6: long values are cut each on its own, so every "on file" stays inside the title's 200 characters
update companies set custom = custom || jsonb_build_object('business_city', repeat('C', 100)) where id = (select company_id from contacts where first_name = 'Dee');
select lives_ok(format('select pg_temp.two(%L, %L)', 'Dee', jsonb_build_object('website', 'dee.example.com', 'business_zip', '10014', 'business_city', repeat('D', 100))),
  'posted with a long city that differs from a long one on file');
select ok((select char_length(title) <= 200 and title like 'Check the business details: city typed DDD%, on file CCC%; ZIP code typed 10014, on file 60601; website typed %'
           from tasks where engine_key = 'business_details:' || (select id from opportunities where name = 'Dee Bakery LLC')),
  'M6: each value shortened, each typed one beside the one on file');

-- ---------------------------------------------------------------- EN897 I1: a correction reaches what this file wrote to the company

select lives_ok($$select pg_temp.two('Nina', '{"business_zip": "10014", "state": "NJ", "location_phone": null}')$$,
  'Nina corrects her ZIP and her state, and takes back the business phone');
select is((select jsonb_build_object('zip', f.custom ->> 'business_zip', 'state', f.custom ->> 'business_state', 'phone', f.custom ->> 'location_phone') from pg_temp.firm('Nina') f),
  '{"zip": "10014", "state": "NJ", "phone": null}'::jsonb, 'I1: what this file wrote is corrected: the ZIP, the state (the file''s), the phone taken back');
select is((select count(*)::int from tasks where engine_key = 'business_details:' || (select id from opportunities where contact_id = pg_temp.k('Nina'))), 0, 'and no task opens');
select is(pg_temp.deal('Nina') -> 'application_company' ->> 'business_zip', '10014', 'the deal keeps what step 2 last wrote to the company');
-- staff change the ZIP after the application: theirs is kept, and a later typed one is a task
update companies set custom = custom || '{"business_zip": "10099"}' where id = (select company_id from contacts where first_name = 'Nina');
select lives_ok($$select pg_temp.two('Nina', '{"business_zip": "10015", "state": "NJ"}')$$, 'posted again after staff changed the ZIP');
select is((select f.custom ->> 'business_zip' from pg_temp.firm('Nina') f), '10099', 'the ZIP staff set is kept');
select is((select title from tasks where engine_key = 'business_details:' || (select id from opportunities where contact_id = pg_temp.k('Nina'))),
  'Check the business details: ZIP code typed 10015, on file 10099', 'and the typed one is a task');
-- EN898: what the file wrote belongs to the company it wrote it to. Staff relink Nina to another company that happens to hold the same
-- business phone; a blank phone posted then takes nothing from it
insert into companies (client_id, name, custom) select id, 'Other Holdings LLC', '{"location_phone": "+12125550110", "business_zip": "99999"}' from clients;
update contacts set company_id = (select id from companies where name = 'Other Holdings LLC') where first_name = 'Nina';
select lives_ok($$select pg_temp.two('Nina', '{"business_zip": "10015", "state": "NJ", "location_phone": null}')$$, 'posted with a blank phone after the relink');
select is((select jsonb_build_object('phone', f.custom ->> 'location_phone', 'zip', f.custom ->> 'business_zip') from pg_temp.firm('Nina') f),
  '{"phone": "+12125550110", "zip": "99999"}'::jsonb, 'EN898: the other company keeps its phone and its ZIP; nothing is removed');
select is((pg_temp.deal('Nina') #>> '{application_company,company_id}')::bigint, (select id from companies where name = 'Other Holdings LLC'),
  'what the file writes from now on is remembered for that company');

-- ---------------------------------------------------------------- the bounds, checked again in the database

select throws_ok($$select pg_temp.two('Nina', '{"business_street": ""}')$$, '22023', 'an answer out of bounds: business_street', 'the street is required');
select throws_ok($$select pg_temp.two('Nina', '{"business_city": null}')$$, '22023', 'an answer out of bounds: business_city', 'the city is required');
select throws_ok($$select pg_temp.two('Nina', '{"business_zip": "1001"}')$$, '22023', 'an answer out of bounds: business_zip', 'a ZIP is five digits');
select throws_ok($$select pg_temp.two('Nina', '{"incorporation_state": "PR"}')$$, '22023', 'an answer out of bounds: step 2', 'the state formed is one of the pack''s');
select throws_ok($$select pg_temp.two('Nina', '{"annual_sales_cents": null}')$$, '22023', 'an answer out of bounds: annual_sales_cents', 'the sales in 12 months are required');
select throws_ok($$select pg_temp.two('Nina', '{"property_type": "Owned"}')$$, '22023', 'an answer out of bounds: step 2', 'the place of business is one of three');
select throws_ok($$select pg_temp.two('Nina', '{"property_current": null}')$$, '22023', 'an answer out of bounds: property_current', 'rent asks whether the payments are up to date');
select throws_ok($$select pg_temp.two('Nina', '{"seasonal": "no"}')$$, '22023', 'an answer out of bounds: seasonal', 'seasonal is a yes or no');
select throws_ok($$select pg_temp.two('Nina', '{"has_advances": null}')$$, '22023', 'an answer out of bounds: has_advances', 'loans or advances now is a yes or no');
select throws_ok($$select pg_temp.two('Nina', '{"advances": []}')$$, '22023', 'an answer out of bounds: advances', 'a yes needs a row');
select throws_ok($$select pg_temp.two('Nina', '{"advances": [{"lender": "", "balance_cents": 1}]}')$$, '22023', 'an answer out of bounds: lender', 'a row needs its lender');
select throws_ok($$select pg_temp.two('Nina', '{"advances": [{"lender": "A", "balance_cents": -1}]}')$$, '22023', 'an answer out of bounds: balance_cents', 'and a balance');
select throws_ok($$select pg_temp.two('Nina', '{"advances": [{"lender": "A", "balance_cents": 1, "payment_every": "yearly"}]}')$$, '22023', 'an answer out of bounds: advances', 'how often is one of four');
select throws_ok(format('select pg_temp.two(%L, %L)', 'Nina', jsonb_build_object('advances', (select jsonb_agg(jsonb_build_object('lender', 'A', 'balance_cents', 1)) from generate_series(1, 5)))),
  '22023', 'an answer out of bounds: step 2', 'at most 4 rows');
select throws_ok($$select pg_temp.two('Nina', '{"location_phone": "212 555 0110"}')$$, '22023', 'an answer out of bounds: location_phone', 'a phone is E.164, as the page sends it');
select throws_ok($$select pg_temp.two('Nina', '{"website": "https://ninabakery.com/"}')$$, '22023', 'an answer out of bounds: website', 'the website is the host only');
select throws_ok($$select pg_temp.two('Nina', '{"website": "123-45-6789.com"}')$$, '22023', 'an answer out of bounds: website', 'EN897 M1: no identity number as a host');
select throws_ok($$select pg_temp.two('Nina', '{"landlord_name": "Realty 123-45-6789"}')$$, '22023', 'an answer out of bounds: landlord_name', 'CR020: no identity number in the landlord');
select throws_ok($$select pg_temp.two('Nina', '{"advances": [{"lender": "4111 1111 1111 1111", "balance_cents": 1}]}')$$, '22023', 'an answer out of bounds: lender', 'nor a card number in a lender''s name');

-- ---------------------------------------------------------------- step 4: the home address on the link's own contact

select lives_ok($$select pg_temp.four('Nina')$$, 'step 4: the home address');
select is((select custom - 'ownership_percent' from contacts where first_name = 'Nina'),
  '{"home_street": "8 Elm Place", "home_city": "Brooklyn", "home_state": "NY", "home_zip": "11201", "home_phone": "+17185550123"}'::jsonb,
  'saved on the link''s own contact, replacing what it held');
select lives_ok($$select pg_temp.four('Nina', '{"home_phone": null}')$$, 'posted again with no home phone');
select ok(not ((select custom from contacts where first_name = 'Nina') ? 'home_phone'), 'a home phone not given is removed');
select throws_ok($$select pg_temp.four('Nina', '{"home_zip": "ABCDE"}')$$, '22023', 'an answer out of bounds: home_zip', 'a ZIP is five digits');
select throws_ok($$select pg_temp.four('Nina', '{"home_state": "PR"}')$$, '22023', 'an answer out of bounds: home_state', 'the state is one of the pack''s');
select throws_ok($$select pg_temp.four('Sig')$$, '22023', 'no application to answer', 'nothing is taken once the application is signed');

-- ---------------------------------------------------------------- grants: the definer stays the service role's; the new checks are no API role's

select ok(has_function_privilege('service_role', 'public.link_application_answers(bigint, bytea, integer, jsonb)', 'execute')
          and not has_function_privilege('anon', 'public.link_application_answers(bigint, bytea, integer, jsonb)', 'execute')
          and not has_function_privilege('authenticated', 'public.link_application_answers(bigint, bytea, integer, jsonb)', 'execute')
          and (select p.proconfig from pg_proc p where p.oid = 'public.link_application_answers(bigint, bytea, integer, jsonb)'::regprocedure) = array['search_path=""'],
  'link_application_answers: the service role only, an empty search path');
select ok(not exists (
  select 1 from unnest(array['private.intake_opt_int(jsonb, text, bigint, bigint)', 'private.intake_phone(jsonb, text)', 'private.intake_bool(jsonb, text, boolean)',
                             'private.intake_zip(jsonb, text)']) f, unnest(array['anon', 'authenticated', 'service_role']) r
  where has_function_privilege(r, f, 'execute')
     or (select p.proconfig from pg_proc p where p.oid = f::regprocedure) is distinct from array['search_path=""']),
  'the four new checks: no API role''s, each with an empty search path');

select * from finish();
rollback;
