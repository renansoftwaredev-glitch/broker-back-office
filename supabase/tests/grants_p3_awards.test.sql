begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_funders.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(123);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_awards;
  delete from public.grant_award_listings;
end $$;

-- Phase 3 Task 10 (spec §4.3, §7.4, §9.2; rulings T10-a, T10-b, T10-c): award records, award links and award search. Fixtures (superuser;
-- rolled back): agency A with AO (owner), agency B with BA (admin), and a session in no agency (NA). Two public NSF grants share
-- Assistance Listing 47.084; agency A has its own (staff-entered, private) grant carrying the number NSF 24-580.
insert into auth.users (id) values ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.f(p_key text) returns bigint language sql security definer as $$ select id from public.grant_funders where funder_key = p_key $$;
grant execute on function pg_temp.f(text) to authenticated, service_role;
create function pg_temp.g(p_source_id text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where source_id = p_source_id $$;
grant execute on function pg_temp.g(text) to authenticated, service_role;
create function pg_temp.w(p_source_id text) returns bigint language sql security definer as $$ select id from public.grant_awards where source_id = p_source_id $$;
grant execute on function pg_temp.w(text) to authenticated, service_role;
-- the award source ids a search finds, in its order
create function pg_temp.hits(p_query text, p_filters jsonb default '{}') returns text[] language sql as $$
  select coalesce(array_agg(a.source_id order by s.ordinality), '{}') from public.grant_award_search(p_query, p_filters) with ordinality as s
  join public.grant_awards a on a.id = s.award_id $$;
grant execute on function pg_temp.hits(text, jsonb) to authenticated;
create function pg_temp.d(p_funder_key text) returns bigint[] language sql as $$ select public.grant_funder_descendants(pg_temp.f(p_funder_key)) $$;

select public.grant_opportunity_upsert('{"source_key": "grants_gov", "source_id": "p3a-1", "data_origin": "live", "retrieved_from": "https://api.grants.gov",
  "title": "Ocean grant", "funder_code": "NSF", "opportunity_number": "NSF 24-580", "assistance_listings": ["47.084"],
  "official_url": "https://grants.gov/search-results-detail/1", "source_status": "posted"}'::jsonb);
select public.grant_opportunity_upsert('{"source_key": "grants_gov", "source_id": "p3a-2", "data_origin": "live", "retrieved_from": "https://api.grants.gov",
  "title": "Engineering grant", "funder_code": "NSF", "opportunity_number": "NSF 25-001", "assistance_listings": ["47.084", "47.041"],
  "official_url": "https://grants.gov/search-results-detail/2", "source_status": "posted"}'::jsonb);
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash,
                                 review_state, opportunity_number, assistance_listings)
  select 'staff', 'p3a-private', id, 'live', 'https://www.nsf.gov', 'A private grant', 'https://www.nsf.gov/p', 'open', 'x', 'pending', 'NSF 24-580', '{47.084}'
  from agencies where name = 'agency-a';
-- the agency name maps to HHS, so the NIH award below shows the sub-agency is tried first
select public.grant_funder_code_set('usaspending', 'Department of Health and Human Services', pg_temp.f('us:hhs'));
-- Gate 3A M-4: each award writer needs its source approved (refused while not: the end of this file)
update grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key in ('usaspending', 'nih_reporter', 'nsf_awards');

-- ---------------------------------------------------------------- T10-a: the opportunity number, normalized as Task 11's normalizeOpportunityNumber

select is(private.grant_normalize_opportunity_number('NSF 24-580'), '24-580', 'the agency prefix and its space are dropped');
select is(private.grant_normalize_opportunity_number(' 24-580 '), '24-580', 'outer spaces are trimmed');
select is(private.grant_normalize_opportunity_number('pa-24-245'), 'PA-24-245', 'lower case is raised; a prefix joined by a dash stays');
select is(private.grant_normalize_opportunity_number(null), null, 'null stays null');
select is(private.grant_normalize_opportunity_number(''), null, 'an empty number is null');

-- ---------------------------------------------------------------- the link rule (spec §9.2), the shared case table of Task 13's linkLevel
-- arguments: award number, award listings, award funder, grant number, grant listings, the grant's funder and its descendants

select is(private.grant_award_link_level('24-580', '{}', null, 'NSF 24-580', '{}', '{}'), 'exact', 'case 1: equal normalized numbers are exact');
select is(private.grant_award_link_level('24-580', '{47.084}', pg_temp.f('us:nsf'), '24-580', '{47.084}', pg_temp.d('us:nsf')), 'exact',
  'case 2: exact comes before program');
select is(private.grant_award_link_level('24-580', '{47.084}', pg_temp.f('us:nsf'), 'NSF 25-001', '{47.084}', pg_temp.d('us:nsf')), 'program',
  'case 3: other numbers, a shared listing and the same funder are program');
select is(private.grant_award_link_level(null, '{93.855}', pg_temp.f('us:hhs-nih'), null, '{93.855}', pg_temp.d('us:hhs')), 'program',
  'case 4: an award of a child of the grant''s funder is program');
select is(private.grant_award_link_level(null, '{93.855}', pg_temp.f('us:hhs'), null, '{93.855}', pg_temp.d('us:hhs-nih')), null,
  'case 5: a grant of a child funder does not link an award of its parent');
select is(private.grant_award_link_level(null, '{93.855}', pg_temp.f('us:hhs-nih'), null, '{93.855}', pg_temp.d('us:hhs-nih')), 'program',
  'case 6: a grant of a child funder links an award of that child');
select is(private.grant_award_link_level(null, '{47.084,47.041}', pg_temp.f('us:nsf'), null, '{47.041}', pg_temp.d('us:nsf')), 'program',
  'case 7: an award with two listings links on its second');
select is(private.grant_award_link_level(null, '{47.084,47.041}', pg_temp.f('us:nsf'), null, '{47.084}', pg_temp.d('us:nsf')), 'program',
  'case 8: an award with two listings links on its first');
select is(private.grant_award_link_level(null, '{47.084}', pg_temp.f('us:hhs'), null, '{47.084}', pg_temp.d('us:nsf')), null,
  'case 9: a shared listing with another funder is not linked');
select is(private.grant_award_link_level(null, '{47.084}', null, null, '{47.084}', pg_temp.d('us:nsf')), null,
  'case 10: a shared listing with no award funder is not linked');
select is(private.grant_award_link_level(null, '{47.084}', pg_temp.f('us:nsf'), null, '{47.084}', '{}'), null,
  'case 11: a shared listing with no grant funder is not linked');
select is(private.grant_award_link_level(null, '{}', pg_temp.f('us:nsf'), null, '{}', pg_temp.d('us:nsf')), null,
  'case 12: no listing and no number is not linked');
select is(private.grant_award_link_level('24-580', '{47.084}', pg_temp.f('us:nsf'), '25-001', '{47.041}', pg_temp.d('us:nsf')), null,
  'case 13: other numbers and no shared listing is not linked');
select is(private.grant_award_link_level('pa-24-245', '{}', null, ' PA-24-245 ', '{}', '{}'), 'exact', 'case 14: case and spaces do not matter');
-- Task 42a (Gate 3C I-4, eval gap 2): equal numbers are exact only when the dropped prefixes agree (when both have one), the award's funder is
-- in the grant's chain, or a listing is shared (as linkLevel; tests/unit/grants/award-match.test.ts)
select is(private.grant_award_link_level('NIH 26-512', '{93.855}', pg_temp.f('us:hhs-nih'), 'NSF 26-512', '{47.084}', pg_temp.d('us:nsf')), null,
  'another agency''s notice number is not exact once its prefix drops');
select is(array[private.grant_award_link_level('NSF 26-512', '{}', null, 'NSF 26-512', '{47.084}', pg_temp.d('us:nsf')),
                private.grant_award_link_level('NIH 26-512', '{}', pg_temp.f('us:nsf'), 'NSF 26-512', '{47.084}', pg_temp.d('us:nsf')),
                private.grant_award_link_level('NIH 26-512', '{47.084}', pg_temp.f('us:hhs-nih'), 'NSF 26-512', '{47.084}', pg_temp.d('us:nsf'))],
  array['exact', 'exact', 'exact'], 'the same digits stay exact on agreeing prefixes, the funder chain or a shared listing');
select is(array[private.grant_opportunity_number_prefix('NSF 24-580'), private.grant_opportunity_number_prefix('HHS NIH 24-580'),
                private.grant_opportunity_number_prefix(' nsf  24 - 580'), private.grant_opportunity_number_prefix('24-580'),
                private.grant_opportunity_number_prefix('pa-24-245'), private.grant_opportunity_number_prefix('NSF'),
                private.grant_opportunity_number_prefix(null), private.grant_opportunity_number_prefix('NSF' || chr(160) || '1')],
  array['NSF', 'HHS', 'NSF', null, null, null, null, 'NSF'], 'the prefix the normalizer drops, as opportunityNumberPrefix gives it');

-- ---------------------------------------------------------------- table rules

select col_not_null('public', 'grant_awards', 'content_hash', 'content_hash is not null in the table');
select col_not_null('public', 'grant_awards', 'retrieved_from', 'retrieved_from is not null in the table');
select col_not_null('public', 'grant_awards', 'data_origin', 'data_origin is not null in the table');
select is((select array_agg(column_name::text order by column_name) from information_schema.columns
           where table_schema = 'public' and table_name = 'grant_awards'
             and column_name ~ '(description|abstract|email|phone|contact|person|first_name|last_name|pi_)'), null,
  'no description, abstract, person, email or phone column');
select throws_ok($$insert into grant_award_links (award_id, opportunity_id, match_level) values (-1, pg_temp.g('p3a-1'), 'exact')$$,
  '23503', null, 'a link to an award that does not exist fails');

-- ---------------------------------------------------------------- grant_award_upsert (service role)

set local role service_role;
select is((select array[created::text] from public.grant_award_upsert('{"source_id": "ASST_NON_1", "award_number": "2400001",
  "awarding_agency": "National Science Foundation", "awarding_sub_agency": "Directorate for Geosciences", "assistance_listings": ["47.084"],
  "title": "Ocean sensor network", "recipient_name": "Coastal Labs Inc", "recipient_state": "CA", "amount_obligated_cents": 50000000,
  "fiscal_year": 2025, "award_date": "2025-03-01", "award_type": "04", "official_url": "https://www.usaspending.gov/award/ASST_NON_1",
  "raw": {"Award ID": "2400001"}, "data_origin": "live", "retrieved_from": "https://api.usaspending.gov",
  "opportunity_number": "IGNORED 1", "recipient_classes": ["nonprofit"]}'::jsonb)), array['true'], 'a new award is created');
select is((select array[created::text, (id = pg_temp.w('ASST_NON_1'))::text] from public.grant_award_upsert('{"source_id": "ASST_NON_1",
  "award_number": "2400001", "awarding_agency": "National Science Foundation", "awarding_sub_agency": "Directorate for Geosciences",
  "assistance_listings": ["47.084"], "title": "Ocean sensor network", "recipient_name": "Coastal Labs Inc", "recipient_state": "CA",
  "amount_obligated_cents": 50000000, "fiscal_year": 2025, "award_date": "2025-03-01", "award_type": "04",
  "official_url": "https://www.usaspending.gov/award/ASST_NON_1", "raw": {"Award ID": "2400001"}, "data_origin": "live",
  "retrieved_from": "https://api.usaspending.gov"}'::jsonb)), array['false', 'true'], 'the same source id again updates the same row');
reset role;
select is((select count(*)::int from grant_awards where source_id = 'ASST_NON_1'), 1, 'upserting the same source_id twice leaves one row');
select is((select funder_id from grant_awards where source_id = 'ASST_NON_1'), pg_temp.f('us:nsf'),
  'an unknown sub-agency falls back to the awarding agency''s funder');
select is((select array[opportunity_number, cardinality(recipient_classes)::text, coalesce(detail_retrieved_at::text, '-')] from grant_awards
           where source_id = 'ASST_NON_1'), array[null, '0', '-'], 'a list upsert stores no detail field and leaves the detail unread');
select ok((select content_hash ~ '^[0-9a-f]{64}$' from grant_awards where source_id = 'ASST_NON_1'), 'the database computes the content hash');
create temp table h as select content_hash from grant_awards where source_id = 'ASST_NON_1';
set local role service_role;
select public.grant_award_upsert('{"source_id": "ASST_NON_2", "award_number": "R01AI000001", "awarding_agency": "Department of Health and Human Services",
  "awarding_sub_agency": "National Institutes of Health", "assistance_listings": ["93.855"], "title": "Vaccine adjuvant study",
  "recipient_name": "Harbor University", "recipient_state": "MD", "amount_obligated_cents": 120000000, "fiscal_year": 2024,
  "official_url": "https://www.usaspending.gov/award/ASST_NON_2", "data_origin": "live", "retrieved_from": "https://api.usaspending.gov"}'::jsonb);
reset role;
select is((select funder_id from grant_awards where source_id = 'ASST_NON_2'), pg_temp.f('us:hhs-nih'),
  'the sub-agency''s funder comes before the awarding agency''s');

-- detail: true stores the detail fields and leaves the list fields
set local role service_role;
select public.grant_award_upsert('{"source_id": "ASST_NON_1", "detail": true, "opportunity_number": "NSF 24-580",
  "recipient_classes": ["small_business", "for_profit"], "place_state": "CA", "amount_total_cents": 90000000, "start_date": "2025-04-01",
  "end_date": "2028-03-31"}'::jsonb);
reset role;
select is((select array[opportunity_number, array_to_string(recipient_classes, ','), place_state, amount_total_cents::text, start_date::text,
                        end_date::text, (detail_retrieved_at is not null)::text] from grant_awards where source_id = 'ASST_NON_1'),
  array['24-580', 'small_business,for_profit', 'CA', '90000000', '2025-04-01', '2028-03-31', 'true'],
  'a detail upsert stores the normalized number, the classes, place, total and dates, and sets detail_retrieved_at');
select is((select array[title, recipient_name, amount_obligated_cents::text, award_number] from grant_awards where source_id = 'ASST_NON_1'),
  array['Ocean sensor network', 'Coastal Labs Inc', '50000000', '2400001'], 'a detail upsert leaves the list fields');
select isnt((select content_hash from grant_awards where source_id = 'ASST_NON_1'), (select content_hash from h), 'new detail gives a new content hash');
update h set content_hash = (select content_hash from grant_awards where source_id = 'ASST_NON_1');
-- the list read again (a second run): its empty detail keys never blank the detail, and a key left out keeps its value
set local role service_role;
select public.grant_award_upsert('{"source_id": "ASST_NON_1", "award_number": "2400001", "awarding_agency": "National Science Foundation",
  "awarding_sub_agency": "Directorate for Geosciences", "assistance_listings": ["47.084"], "recipient_name": "Coastal Labs Inc",
  "recipient_state": "CA", "amount_obligated_cents": 50000000, "fiscal_year": 2025, "award_date": "2025-03-01", "award_type": "04",
  "official_url": "https://www.usaspending.gov/award/ASST_NON_1", "raw": {"Award ID": "2400001"}, "data_origin": "live",
  "retrieved_from": "https://api.usaspending.gov", "opportunity_number": null, "recipient_classes": []}'::jsonb);
reset role;
select is((select array[title, opportunity_number, array_to_string(recipient_classes, ',')] from grant_awards where source_id = 'ASST_NON_1'),
  array['Ocean sensor network', '24-580', 'small_business,for_profit'], 'a list upsert keeps the detail and every key it leaves out');
select is((select content_hash from grant_awards where source_id = 'ASST_NON_1'), (select content_hash from h),
  'the same record read again keeps its content hash');

set local role service_role;
select throws_ok($$select public.grant_award_upsert('{"source_id": "ASST_NON_1", "detail": true, "title": "Changed"}'::jsonb)$$, '22023', null,
  'a detail upsert takes only the detail fields');
select throws_ok($$select public.grant_award_upsert('{"source_id": "ASST_NON_9", "detail": true, "place_state": "CA"}'::jsonb)$$, 'P0002', null,
  'a detail upsert never creates a row');
select throws_ok($$select public.grant_award_upsert('{"source_id": "ASST_NON_1", "data_origin": "live", "retrieved_from": "https://api.usaspending.gov",
  "description": "An abstract"}'::jsonb)$$, '22023', null, 'an unknown key (a description) is refused');
select throws_ok($$select public.grant_award_upsert('{"source_id": "ASST_NON_3", "official_url": "https://www.usaspending.gov/award/3"}'::jsonb)$$,
  '22023', null, 'a list upsert needs its data origin and where it was fetched from');
select throws_ok($$select public.grant_award_upsert(jsonb_build_object('source_id', 'ASST_NON_3', 'official_url', 'https://www.usaspending.gov/award/3',
  'data_origin', 'live', 'retrieved_from', 'https://api.usaspending.gov', 'raw', jsonb_build_object('x', repeat('a', 50001))))$$, '23514', null,
  'a raw record over 50,000 bytes is refused');
select throws_ok($$select public.grant_award_upsert('{"source_id": "ASST_NON_1", "detail": true, "recipient_classes": ["startup"]}'::jsonb)$$,
  '23514', null, 'a recipient class outside the closed list is refused');
select throws_ok($$select public.grant_award_upsert('{"source_id": "ASST_NON_3", "official_url": "https://www.usaspending.gov/award/3",
  "data_origin": "fixture", "retrieved_from": "tests"}'::jsonb)$$, 'GR008', null, 'a fixture award without the seed flag raises GR008');
reset role;

-- ---------------------------------------------------------------- grant_award_enrich (service role)

set local role service_role;
select is(public.grant_award_enrich('{"award_number": "NOPE", "source": "nih_reporter", "data_origin": "live", "keywords": ["x"],
  "activity_code": "R01"}'::jsonb), false, 'an addition for an unknown award number returns false');
reset role;
select is((select count(*)::int from grant_awards where activity_code is not null or keywords <> '{}' or enriched_from <> '{}'), 0,
  '... and writes nothing');
set local role service_role;
select is(public.grant_award_enrich('{"award_number": "R01AI000001", "source": "nih_reporter", "data_origin": "live",
  "keywords": ["immunology", "adjuvant"], "activity_code": "R01"}'::jsonb), true, 'an addition for a stored award returns true');
select public.grant_award_enrich('{"award_number": "R01AI000001", "source": "nih_reporter", "data_origin": "live", "activity_code": "R01"}'::jsonb);
reset role;
select is((select array[array_to_string(keywords, ','), activity_code, array_to_string(enriched_from, ',')] from grant_awards where source_id = 'ASST_NON_2'),
  array['immunology,adjuvant', 'R01', 'nih_reporter'], 'it adds keywords and the activity code, names its source once, and a key left out keeps its value');
select is((select count(*)::int from grant_awards), 2, 'an addition never creates a row');
-- T10-d (fix round 1, I-1): an addition writes only awards of its own origin, so a mock never touches a live row
create temp table h2 as select content_hash from grant_awards where source_id = 'ASST_NON_2';
set local role service_role;
select is(public.grant_award_enrich('{"award_number": "R01AI000001", "source": "nih_reporter", "data_origin": "simulated",
  "keywords": ["mock"], "activity_code": "R99"}'::jsonb), false, 'a simulated addition returns false when no simulated award has the number');
reset role;
select is((select content_hash from grant_awards where source_id = 'ASST_NON_2'), (select content_hash from h2),
  '... and leaves the live award with that number unchanged');
set local role service_role;
select throws_ok($$select public.grant_award_enrich('{"award_number": "R01AI000001", "source": "usaspending", "data_origin": "live"}'::jsonb)$$, '22023', null,
  'only NIH RePORTER and NSF Award Search add fields');
select throws_ok($$select public.grant_award_enrich('{"award_number": "R01AI000001", "source": "nih_reporter"}'::jsonb)$$, '22023', null,
  'an addition names its data origin');
-- T10-f (M-1): keywords are a list of at most 100 terms of at most 100 characters, refused (never cut) beyond that
select throws_ok($$select public.grant_award_enrich('{"award_number": "R01AI000001", "source": "nih_reporter", "data_origin": "live",
  "keywords": "immunology"}'::jsonb)$$, '22023', null, 'keywords that are not a list are refused');
select throws_ok($$select public.grant_award_enrich(jsonb_build_object('award_number', 'R01AI000001', 'source', 'nih_reporter', 'data_origin', 'live',
  'keywords', (select jsonb_agg('term ' || n) from generate_series(1, 101) n)))$$, '22023', null, '101 keywords are refused');
select throws_ok($$select public.grant_award_enrich(jsonb_build_object('award_number', 'R01AI000001', 'source', 'nih_reporter', 'data_origin', 'live',
  'keywords', jsonb_build_array(repeat('a', 101))))$$, '22023', null, 'a keyword over 100 characters is refused');
select is(public.grant_award_enrich(jsonb_build_object('award_number', 'R01AI000001', 'source', 'nih_reporter', 'data_origin', 'live',
  'keywords', (select jsonb_agg(case when n = 1 then repeat('a', 100) else 'term ' || n end) from generate_series(1, 100) n))), true,
  '100 keywords of up to 100 characters are taken');
select public.grant_award_enrich('{"award_number": "R01AI000001", "source": "nih_reporter", "data_origin": "live", "keywords": ["immunology", "adjuvant"]}'::jsonb);
reset role;

-- ---------------------------------------------------------------- grant_award_listing_done and grant_award_links_rebuild (service role)

-- T10-e: listed_at is the start of the list pass; the awards read in this transaction (retrieved_at = now()) are in it
create function pg_temp.done(p_listing text, p_capped boolean, p_listed_at timestamptz, p_origin text default 'live') returns void language sql as $$
  select public.grant_award_listing_done(jsonb_build_object('listing', p_listing, 'capped', p_capped, 'data_origin', p_origin,
                                                            'retrieved_from', 'https://api.usaspending.gov', 'listed_at', p_listed_at)) $$;
grant execute on function pg_temp.done(text, boolean, timestamptz, text) to service_role;
set local role service_role;
select pg_temp.done('47.084', true, now() - interval '1 hour');
reset role;
select is((select array[capped::text, (listed_at is not null)::text, (detail_done_at is not null)::text, data_origin] from grant_award_listings
           where listing = '47.084'), array['true', 'true', 'true', 'live'], 'the listing records capped, listed_at and detail_done_at');
select is((select array_agg(o.source_id || ' ' || l.match_level order by o.source_id) from grant_award_links l
           join grant_opportunities o on o.id = l.opportunity_id where l.award_id = pg_temp.w('ASST_NON_1')),
  array['p3a-1 exact', 'p3a-2 program', 'p3a-private exact'], 'both grants sharing the listing are linked, and agency A''s grant by its number');
select is((select basis from grant_award_links where award_id = pg_temp.w('ASST_NON_1') and opportunity_id = pg_temp.g('p3a-2')),
  jsonb_build_object('assistance_listings', '["47.084"]'::jsonb, 'funder_id', pg_temp.f('us:nsf')),
  'a program link records the shared listings and the funder');
select is((select basis from grant_award_links where award_id = pg_temp.w('ASST_NON_1') and opportunity_id = pg_temp.g('p3a-1')),
  '{"opportunity_number": "24-580"}'::jsonb, 'an exact link records the number');
select is((select array_agg(coalesce(owner_agency_id::text, '-') order by opportunity_id) from grant_award_links where award_id = pg_temp.w('ASST_NON_1')),
  array['-', '-', (select id::text from agencies where name = 'agency-a')], 'each link copies its grant''s owner agency');
create temp table ids as select array_agg(id order by id) as v from grant_award_links;
set local role service_role;
select pg_temp.done('47.084', false, now() - interval '1 hour');
reset role;
select is((select array_agg(id order by id) from grant_award_links), (select v from ids), 'a second run keeps the same links');
select is((select capped from grant_award_listings where listing = '47.084'), false, 'a second run records the new capped value');
insert into grant_award_links (award_id, opportunity_id, match_level) values (pg_temp.w('ASST_NON_2'), pg_temp.g('p3a-1'), 'program');
set local role service_role;
select is(public.grant_award_links_rebuild(pg_temp.g('p3a-1')), 1, 'a rebuild returns the grant''s link count');
reset role;
select is((select array_agg(award_id) from grant_award_links where opportunity_id = pg_temp.g('p3a-1')), array[pg_temp.w('ASST_NON_1')],
  'a rebuild removes a link that no longer matches');
set local role service_role;
select throws_ok($$select pg_temp.done('93.855', false, now(), 'fixture')$$, 'GR008', null, 'a fixture listing without the seed flag raises GR008');
select throws_ok($$select pg_temp.done('47.84', false, now())$$, '22023', null, 'a listing is two digits, a dot and three digits');
select throws_ok($$select public.grant_award_listing_done('{"listing": "47.084", "capped": false, "data_origin": "live",
  "retrieved_from": "https://api.usaspending.gov"}'::jsonb)$$, '22023', null, 'a finished listing needs listed_at, the start of its list pass');
reset role;

-- ---------------------------------------------------------------- who reads and writes

set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$insert into grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin)
  values ('x', 'https://www.usaspending.gov/award/x', 'h', 'https://api.usaspending.gov', 'live')$$, '42501', null, 'a member cannot insert an award');
select throws_ok($$update grant_awards set title = 'x'$$, '42501', null, 'a member cannot update an award');
select throws_ok($$insert into grant_award_links (award_id, opportunity_id, match_level) values (pg_temp.w('ASST_NON_2'), pg_temp.g('p3a-2'), 'program')$$,
  '42501', null, 'a member cannot insert a link');
select throws_ok($$delete from grant_award_links$$, '42501', null, 'a member cannot delete a link');
select throws_ok($$insert into grant_award_listings (listing, data_origin, retrieved_from) values ('10.001', 'live', 'x')$$, '42501', null,
  'a member cannot insert a listing');
select throws_ok($$select public.grant_award_upsert('{"source_id": "x"}'::jsonb)$$, '42501', null, 'a member cannot call grant_award_upsert');
select throws_ok($$select public.grant_award_links_rebuild(1)$$, '42501', null, 'a member cannot call grant_award_links_rebuild');
select throws_ok($$select public.grant_award_enrich('{"award_number": "R01AI000001"}'::jsonb)$$, '42501', null, 'a member cannot call grant_award_enrich');
select throws_ok($$select public.grant_award_listing_done('{"listing": "47.084"}'::jsonb)$$, '42501', null,
  'a member cannot call grant_award_listing_done');
select is((select count(*)::int from grant_award_links where award_id = pg_temp.w('ASST_NON_1')), 3, 'agency A reads the link to its own grant');
select is((select count(*)::int from grant_award_listings), 1, 'a member reads the listings');

-- search (A's owner): title A, recipient B, keywords C; each filter
select is(pg_temp.hits('ocean'), array['ASST_NON_1'], 'search finds an award by its title');
select is(pg_temp.hits('coastal'), array['ASST_NON_1'], 'search finds an award by its recipient');
select is(pg_temp.hits('immunology'), array['ASST_NON_2'], 'search finds an award by an added keyword');
select is(pg_temp.hits('vaccine', jsonb_build_object('funder_id', pg_temp.f('us:hhs'))), array['ASST_NON_2'], 'funder_id holds the funder''s children');
select is(pg_temp.hits('vaccine', jsonb_build_object('funder_id', pg_temp.f('us:nsf'))), '{}'::text[], 'funder_id leaves out other funders');
select is(pg_temp.hits('vaccine or ocean', '{"assistance_listing": "93.855"}'), array['ASST_NON_2'], 'the assistance_listing filter');
select is(pg_temp.hits('vaccine or ocean', '{"fiscal_year": 2025}'), array['ASST_NON_1'], 'the fiscal_year filter');
select is(pg_temp.hits('vaccine or ocean', '{"recipient_state": "MD"}'), array['ASST_NON_2'], 'the recipient_state filter');
select is(pg_temp.hits('vaccine or ocean', '{"recipient_class": "small_business"}'), array['ASST_NON_1'], 'the recipient_class filter');
select is(pg_temp.hits('   '), '{}'::text[], 'a blank query finds nothing');
select ok(cardinality(pg_temp.hits('ocean ' || repeat('or zzzq ', 30))) > 0, '(an either-word query finds a word in its first 200 characters)');
select is(pg_temp.hits(repeat('zzzq or ', 30) || 'ocean'), '{}'::text[], 'the query is cut at 200 characters');

-- agency B reads the award but not the link to agency A's private grant
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from grant_awards where id = pg_temp.w('ASST_NON_1')), 1, 'agency B reads the award');
select is((select array_agg(opportunity_id order by opportunity_id) from grant_award_links where award_id = pg_temp.w('ASST_NON_1')),
  array[pg_temp.g('p3a-1'), pg_temp.g('p3a-2')], 'agency B reads the public links, never the link to agency A''s private grant');
select is(pg_temp.hits('ocean'), array['ASST_NON_1'], 'agency B finds the award by search');

-- a session in no agency reads nothing; anonymous has no access
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select array[(select count(*) from grant_awards), (select count(*) from grant_award_links), (select count(*) from grant_award_listings)]::int[]),
  array[0, 0, 0], 'a session in no agency reads no award, link or listing');
select is(pg_temp.hits('ocean'), '{}'::text[], 'a session in no agency finds nothing');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_awards$$, '42501', null, 'anonymous cannot read the awards');
select throws_ok($$select * from grant_award_search('ocean')$$, '42501', null, 'anonymous cannot search the awards');
reset role;

-- ---------------------------------------------------------------- fix round 1

-- T10-f (M-3): an upsert whose origin changes replaces the row whole, so the detail is read again
set local role service_role;
select public.grant_award_upsert('{"source_id": "ASST_NON_5", "award_number": "5", "title": "Bridge repair", "official_url": "https://www.usaspending.gov/award/5",
  "data_origin": "live", "retrieved_from": "https://api.usaspending.gov"}'::jsonb);
select public.grant_award_upsert('{"source_id": "ASST_NON_5", "detail": true, "opportunity_number": "DOT 26-1", "recipient_classes": ["government"]}'::jsonb);
select public.grant_award_upsert('{"source_id": "ASST_NON_5", "award_number": "5", "official_url": "https://www.usaspending.gov/award/5",
  "data_origin": "simulated", "retrieved_from": "http://mock"}'::jsonb);
reset role;
select is((select array[data_origin, coalesce(detail_retrieved_at::text, '-'), coalesce(opportunity_number, '-'), cardinality(recipient_classes)::text,
                        coalesce(title, '-')] from grant_awards where source_id = 'ASST_NON_5'),
  array['simulated', '-', '-', '0', '-'], 'a simulated upsert over a live award replaces it whole: no detail, no field it left out');

-- T10-e (I-2): links come only from awards of a listing's latest list pass. A grant whose listing was never marked done gets none.
select public.grant_opportunity_upsert('{"source_key": "grants_gov", "source_id": "p3a-3", "data_origin": "live", "retrieved_from": "https://api.grants.gov",
  "title": "Vaccine grant", "funder_code": "HHS-NIH11", "assistance_listings": ["93.855"],
  "official_url": "https://grants.gov/search-results-detail/3", "source_status": "posted"}'::jsonb);
set local role service_role;
select is(public.grant_award_links_rebuild(pg_temp.g('p3a-3')), 0, 'a grant whose listing was never marked done gets no links');
select pg_temp.done('93.855', false, now() - interval '1 hour');
reset role;
select is((select array_agg(a.source_id || ' ' || l.match_level) from grant_award_links l join grant_awards a on a.id = l.award_id
           where l.opportunity_id = pg_temp.g('p3a-3')), array['ASST_NON_2 program'], '... and gets them once the listing is done');

-- a second pass that re-reads only part of the set: ASST_NON_1 was read before it started, ASST_NON_4 in it
update grant_awards set retrieved_at = now() - interval '40 days' where source_id = 'ASST_NON_1';
set local role service_role;
select public.grant_award_upsert('{"source_id": "ASST_NON_4", "award_number": "2400004", "awarding_agency": "National Science Foundation",
  "assistance_listings": ["47.084"], "title": "Reef survey", "official_url": "https://www.usaspending.gov/award/4", "data_origin": "live",
  "retrieved_from": "https://api.usaspending.gov"}'::jsonb);
select pg_temp.done('47.084', true, now() - interval '1 minute');
reset role;
select is((select array_agg(o.source_id || ' ' || a.source_id || ' ' || l.match_level order by o.source_id) from grant_award_links l
           join grant_awards a on a.id = l.award_id join grant_opportunities o on o.id = l.opportunity_id
           where o.source_id in ('p3a-1', 'p3a-2', 'p3a-private')),
  array['p3a-1 ASST_NON_4 program', 'p3a-2 ASST_NON_4 program'],
  'a second pass leaves links only to the awards it read again (the exact and program links to ASST_NON_1 are gone)');
set local role service_role;
select is(public.grant_award_links_rebuild(pg_temp.g('p3a-private')), 0, 'a rebuild applies the same rule: the private grant''s exact link stays gone');
-- Task 42a (I-4): a stored award number is normalized, so its prefix is unknown. NIH's ASST_NON_2 (read in 93.855's pass) now carries
-- NIH 24-580: by its number alone it is offered only to a grant whose number drops no prefix, or whose funder chain holds its funder.
select public.grant_award_upsert('{"source_id": "ASST_NON_2", "detail": true, "opportunity_number": "NIH 24-580"}'::jsonb);
select is(public.grant_award_links_rebuild(pg_temp.g('p3a-1')), 1, 'NSF 24-580 is rebuilt');
reset role;
select is((select count(*)::int from grant_award_links where award_id = pg_temp.w('ASST_NON_2') and opportunity_id in (pg_temp.g('p3a-1'), pg_temp.g('p3a-private'))), 0,
  'another agency''s award is never linked exact by the digits its prefix left');
update grant_opportunities set opportunity_number = '24-580' where source_id = 'p3a-private';
set local role service_role;
select public.grant_award_links_rebuild(pg_temp.g('p3a-private'));
reset role;
select is((select match_level from grant_award_links where award_id = pg_temp.w('ASST_NON_2') and opportunity_id = pg_temp.g('p3a-private')), 'exact',
  'a grant number with no prefix still links it exact by the number (the accepted limit: no prefix to compare)');
-- Task 42a fix round 1 (task-42a-review.md M-1): where the rebuild and linkLevel differ. ASST_NON_6, read in 93.855's pass, writes 24-580 and has
-- no funder (its agency maps to none) and no listing of NSF 24-580's. linkLevel, given the numbers as written, calls it exact: the award's
-- number has no prefix to disagree. The database cannot know which prefix the stored number lost, so the rebuild, holding a number-only
-- match on a prefixed grant number to the funder chain, links nothing: the stricter twin, a missed link and never a wrong one.
set local role service_role;
select public.grant_award_upsert('{"source_id": "ASST_NON_6", "award_number": "6", "awarding_agency": "An Agency No Code Maps", "assistance_listings": ["93.855"],
  "official_url": "https://www.usaspending.gov/award/6", "data_origin": "live", "retrieved_from": "https://api.usaspending.gov"}'::jsonb);
select public.grant_award_upsert('{"source_id": "ASST_NON_6", "detail": true, "opportunity_number": "24-580"}'::jsonb);
select public.grant_award_links_rebuild(pg_temp.g('p3a-1'));
reset role;
select is(private.grant_award_link_level('24-580', '{93.855}', null, 'NSF 24-580', '{47.084}', pg_temp.d('us:nsf')), 'exact',
  'linkLevel''s twin calls the pair exact on the numbers as written');
select is((select count(*)::int from grant_award_links where award_id = pg_temp.w('ASST_NON_6') and opportunity_id = pg_temp.g('p3a-1')), 0,
  'the rebuild offers it no link: by number alone on a prefixed grant number, only with its funder in the grant''s chain');

-- ---------------------------------------------------------------- Gate 3A M-4: each writer checks its own source's approval (GR029)

update grant_sources set approved_at = null, approved_by = null where key in ('usaspending', 'nih_reporter', 'nsf_awards');
set local role service_role;
select throws_ok($$select * from public.grant_award_upsert('{"source_id": "ASST_G3A_1", "award_number": "G3A1", "official_url": "https://www.usaspending.gov/award/G3A1",
  "data_origin": "live", "retrieved_from": "https://api.usaspending.gov"}'::jsonb)$$, 'GR029', null,
  'M-4: grant_award_upsert refuses a USAspending award while USAspending is not approved');
select throws_ok($$select * from public.grant_award_upsert('{"source_id": "ASST_NON_4", "detail": true, "opportunity_number": "NSF 24-580"}'::jsonb)$$, 'GR029', null,
  'M-4: and its detail call');
select throws_ok($$select pg_temp.done('47.084', false, now() - interval '1 minute')$$, 'GR029', null,
  'M-4: grant_award_listing_done refuses while USAspending is not approved');
reset role;
update grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key in ('usaspending', 'nsf_awards');
set local role service_role;
select throws_ok($$select public.grant_award_enrich('{"award_number": "R01AI000001", "source": "nih_reporter", "data_origin": "live", "activity_code": "R01"}'::jsonb)$$,
  'GR029', null, 'M-4: grant_award_enrich refuses an NIH RePORTER addition while NIH RePORTER is not approved, whatever else is');
select lives_ok($$select public.grant_award_enrich('{"award_number": "2400004", "source": "nsf_awards", "data_origin": "live", "program_element": "1610"}'::jsonb)$$,
  'M-4: and takes an NSF Award Search addition once NSF Award Search is approved (each addition checks its own source)');
reset role;
update grant_sources set approved_at = null, approved_by = null where key = 'nsf_awards';
set local role service_role;
select throws_ok($$select public.grant_award_enrich('{"award_number": "2400004", "source": "nsf_awards", "data_origin": "live", "program_element": "1610"}'::jsonb)$$,
  'GR029', null, 'M-4: an NSF Award Search addition is refused while NSF Award Search is not approved');
reset role;
-- a seed's fixture award comes from no source, so it is written while USAspending is not approved (the seed runs before any approval)
update grant_sources set approved_at = null, approved_by = null where key = 'usaspending';
select set_config('app.grants_seed', 'on', true);
select lives_ok($$select * from public.grant_award_upsert('{"source_id": "fixture-g3a-1", "award_number": "G3AF1", "official_url": "https://example.org/test-data/awards/g3a",
  "data_origin": "fixture", "retrieved_from": "scripts/seed-grants-fixtures.ts"}'::jsonb)$$,
  'M-4: a seed''s fixture award is written while USAspending is not approved (it comes from no source)');
-- Task 18a fix round 1 (review Minor 5): the seed's other fixture writes, each while its source is not approved
select lives_ok($$select * from public.grant_award_upsert('{"source_id": "fixture-g3a-1", "detail": true, "recipient_classes": ["nonprofit"]}'::jsonb)$$,
  'M-4: its detail call too (the stored row is a fixture)');
select lives_ok($$select public.grant_award_enrich('{"award_number": "G3AF1", "source": "nih_reporter", "data_origin": "fixture", "activity_code": "R01"}'::jsonb)$$,
  'M-4: a fixture addition while NIH RePORTER is not approved');
select lives_ok($$select pg_temp.done('47.999', false, now() - interval '1 minute', 'fixture')$$,
  'M-4: and a fixture listing row while USAspending is not approved');
select set_config('app.grants_seed', 'off', true);

-- ---------------------------------------------------------------- Task 18a fix round 1 (ruling T18a-a): test data links only to test data

-- On listing 47.555, a live grant and a fixture grant (the seed's), a live award and a fixture award, all of NSF: a fixture award links only
-- to a fixture grant, and any other award never to a fixture grant, so the seed's awards never feed a live grant's patterns
update grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key = 'usaspending';
select public.grant_opportunity_upsert('{"source_key": "grants_gov", "source_id": "p3a-g3a-live", "data_origin": "live", "retrieved_from": "https://api.grants.gov",
  "title": "A live grant on 47.555", "funder_code": "NSF", "assistance_listings": ["47.555"], "official_url": "https://grants.gov/search-results-detail/555",
  "source_status": "posted"}'::jsonb);
select public.grant_award_upsert('{"source_id": "ASST_G3A_555", "award_number": "G3A555", "awarding_agency": "National Science Foundation",
  "assistance_listings": ["47.555"], "official_url": "https://www.usaspending.gov/award/G3A555", "data_origin": "live", "retrieved_from": "https://api.usaspending.gov"}'::jsonb);
select set_config('app.grants_seed', 'on', true);
select public.grant_opportunity_upsert('{"source_key": "grants_gov", "source_id": "fixture-g3a-555", "data_origin": "fixture", "retrieved_from": "scripts/seed-grants-fixtures.ts",
  "title": "A fixture grant on 47.555", "funder_code": "NSF", "assistance_listings": ["47.555"], "official_url": "https://grants.gov/search-results-detail/fixture-555",
  "source_status": "posted"}'::jsonb);
select public.grant_award_upsert('{"source_id": "fixture-g3a-award-555", "award_number": "G3AF555", "awarding_agency": "National Science Foundation",
  "assistance_listings": ["47.555"], "official_url": "https://example.org/test-data/awards/g3a-555", "data_origin": "fixture",
  "retrieved_from": "scripts/seed-grants-fixtures.ts"}'::jsonb);
select set_config('app.grants_seed', 'off', true);
select pg_temp.done('47.555', false, now() - interval '1 minute');
select is((select array_agg(a.source_id order by a.source_id) from grant_award_links l join grant_awards a on a.id = l.award_id
           where l.opportunity_id = pg_temp.g('p3a-g3a-live')), array['ASST_G3A_555'],
  'fix round 1: a live grant links the live award on its listing and never the fixture one');
select is((select array_agg(a.source_id order by a.source_id) from grant_award_links l join grant_awards a on a.id = l.award_id
           where l.opportunity_id = pg_temp.g('fixture-g3a-555')), array['fixture-g3a-award-555'],
  'fix round 1: a fixture grant links only the fixture award on its listing');

select * from finish();
rollback;
