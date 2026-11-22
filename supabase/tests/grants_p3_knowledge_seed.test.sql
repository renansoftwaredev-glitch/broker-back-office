begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_knowledge_search.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(21);

-- Phase 3 Task 9 (spec §5.8, §7.2; rulings P3-12, P3-13, T9-a, T9-c): the knowledge seed list that 20261115000900 writes. Its rows are the
-- shared items with no writer and no grant (grant_knowledge_item_add records its writer, grant_knowledge_item_auto its grant), 41 of them, as
-- KNOWLEDGE_SEED in src/lib/grants/knowledge/seed.ts (tests/unit/grants/knowledge-seed.test.ts compares the two). Fixtures (superuser; rolled
-- back): agency P is the platform's own (PO its owner), agency A has AS (staff). official_documents is approved, so the service role saves a
-- version.
create function pg_temp.seeded() returns setof public.grant_knowledge_items language sql as $$
  select * from public.grant_knowledge_items where owner_agency_id is null and created_by is null and opportunity_id is null;
$$;
create function pg_temp.cited(p_citation text) returns bigint language sql security definer as $$
  select id from public.grant_knowledge_items where owner_agency_id is null and created_by is null and version_label = p_citation;
$$;
grant execute on function pg_temp.cited(text) to authenticated, service_role;
-- an item without an identifier (fix round 1, M2: version_label holds only real identifiers), by its title
create function pg_temp.titled(p_title text) returns bigint language sql security definer as $$
  select id from public.grant_knowledge_items where owner_agency_id is null and created_by is null and title = p_title;
$$;
grant execute on function pg_temp.titled(text) to authenticated, service_role;

select is((select count(*)::int from pg_temp.seeded()), 41, 'the migration seeded the 41 items of KNOWLEDGE_SEED');
select is((select count(*)::int from pg_temp.seeded() where data_origin = 'live' and reviewed_by is null and reviewed_at is null and next_check_at is null
                                                         and licence_status = 'link_only' and max_quote_words = 0
                                                         and retrieved_from = 'https://' || private.grant_knowledge_host(source_url)), 41,
  'every row is live and waits for its licence check as link only, never checked, its origin the host of its official address');
select is((select count(*)::int from pg_temp.seeded() i
           where private.grant_knowledge_retrievable(i, 0) or exists (select 1 from public.agencies a where private.grant_knowledge_retrievable(i, a.id))), 0,
  'no seeded row is retrievable by Phase 4 for any agency');
select is((select count(*)::int from pg_temp.seeded() where scope = 'funder' and funder_id is null), 0, 'every funder item names its funder');
select is((select f.funder_key from public.grant_knowledge_items i join public.grant_funders f on f.id = i.funder_id where i.id = pg_temp.cited('NSF 24-1, Chapter III')),
  'us:nsf', '(the PAPPG chapters are NSF''s)');
select is((select n.version_label from public.grant_knowledge_items i join public.grant_knowledge_items n on n.id = i.superseded_by where i.id = pg_temp.cited('PA-24-245')),
  'PA-27-100', 'PA-24-245 is superseded by its reissue, PA-27-100 (ruling T9-c)');
select is((select count(*)::int from pg_temp.seeded() where superseded_by is not null), 1, '(no other item is superseded)');
select is((select count(*)::int from pg_temp.seeded() where version_label is null), 14, 'fix round 1 (M2): the 14 items without a real identifier have no version_label');

select is(private.grant_knowledge_seed(), 0, 'running the insert again adds no row');
select is((select count(*)::int from pg_temp.seeded()), 41, '(still 41)');

-- Task 28b fix round 1 (ruling T28b-a; review M-5): a guide is marked replaced only once its successor is in force, so a page never calls a
-- guide still in force replaced (the GFA, announced to replace PAPPG 24-1 in early 2027, is the case to come)
update public.grant_knowledge_items set superseded_by = null where id = pg_temp.cited('PA-24-245');
update public.grant_knowledge_items set effective_date = current_date + 30 where id = pg_temp.cited('PA-27-100');
select throws_ok($$select private.grant_knowledge_seed()$$, '23514', null, 'the seed refuses to mark PA-24-245 replaced while PA-27-100 is not yet in force');
select throws_ok($$update public.grant_knowledge_items set superseded_by = pg_temp.cited('PA-27-100') where id = pg_temp.cited('PA-24-245')$$, '23514', null,
  'and so does any other writer of the column');
update public.grant_knowledge_items set effective_date = current_date where id = pg_temp.cited('PA-27-100');
select is(private.grant_knowledge_seed(), 0, 'from its successor''s effective date the seed marks it again, adding no row');
select is((select superseded_by from public.grant_knowledge_items where id = pg_temp.cited('PA-24-245')), pg_temp.cited('PA-27-100'),
  'PA-24-245 is replaced by PA-27-100 once more');

-- ---------------------------------------------------------------- search (ruling T9-a)

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-p'), ('agency-a');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff')) v (n, u, r) on v.n = a.name;
update grant_sources set approved_at = now(), approved_by = '11111111-1111-1111-1111-111111111111' where key = 'official_documents';
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
insert into clients (agency_id, name, pack_key) select id, 'PF', 'funding' from agencies where name = 'agency-p';

-- who is told: a seed row missing (taken out inside this transaction) is added back, and the platform's owner hears of it once
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_knowledge_items where id = pg_temp.titled('NEH sample narrative: Summer Stipends (American history)');
end $$;
select is(private.grant_knowledge_seed(), 1, 'a missing seed row is added back');
select results_eq($$select array_agg(n.user_id::text), count(*)::int, min(n.link), min(n.text) from notifications n where n.engine_key like 'grant_knowledge_seed:%'$$,
  $$values (array['11111111-1111-1111-1111-111111111111'], 1, '/clients/' || (select id from clients where name = 'PF') || '/grants/knowledge',
            'New shared documents are waiting for licence review: 1.')$$,
  'the platform''s owner is told, once, with a link to the Knowledge page');

-- the platform owner records the licence check of the cost principles (a shared item), as the Knowledge page does
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
-- fix round 1 (ruling T9-e, spec §5.8 "No text is copied"): a sample application stays link only, though NIAID's page is on nih.gov
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.titled('NIAID sample applications and summary statements'),
  '{"licence_status": "public_domain_us_gov", "licence_basis": "17 U.S.C. 105; federal notice from www.niaid.nih.gov", "third_party_flags": [], "evidence_label": "verified"}')$$,
  'GR032', 'This item has no recorded licence, so its text cannot be stored or used.', 'a sample application cannot be recorded as public domain');
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.titled('NIAID sample applications and summary statements'),
  '{"licence_status": "open_licence", "licence_basis": "CC BY 4.0", "licence_reference": "https://creativecommons.org/licenses/by/4.0/", "attribution_text": "NIAID",
    "licence_scope": ["store", "quote", "summarize", "model_processing"], "evidence_label": "verified"}')$$,
  'GR032', null, '(nor under an open licence)');
select public.grant_knowledge_item_review(pg_temp.titled('NIAID sample applications and summary statements'), '{"licence_status": "link_only", "evidence_label": "verified"}');
select is((select licence_status || ' ' || (reviewed_by is not null)::text from public.grant_knowledge_items where id = pg_temp.titled('NIAID sample applications and summary statements')),
  'link_only true', 'its licence check is recorded as link only');
select public.grant_knowledge_item_review(pg_temp.cited('2 CFR 200.400–200.476'),
  '{"licence_status": "public_domain_us_gov", "licence_basis": "17 U.S.C. 105; federal regulation from www.ecfr.gov", "third_party_flags": []}');
reset role;
-- its fetch saves one section, through the service role's writer (as the fetch job would)
set local role service_role;
select public.grant_knowledge_version_save(jsonb_build_object('item_id', pg_temp.cited('2 CFR 200.400–200.476'),
  'url_fetched', 'https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&subpart=E', 'http_status', 200, 'mime', 'text/html',
  'bytes', 100, 'raw_sha256', repeat('a', 64), 'text_hash', repeat('b', 64), 'text_status', 'read', 'pages', 1, 'page_starts', jsonb_build_array(0),
  'retrieved_from', 'https://www.ecfr.gov', 'data_origin', 'live',
  'sections', jsonb_build_array(jsonb_build_object('section_no', 0, 'heading', '§ 200.403 Factors affecting allowability of costs.', 'section_kind', 'budget',
    'page_from', 1, 'page_to', 1, 'char_start', 0, 'char_end', 60, 'section_hash', repeat('c', 64),
    'text', 'Costs must meet the general criteria to be allowable under Federal awards.'))));
reset role;

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select results_eq($$select source_url from public.grant_knowledge_search('allowable costs', '{}') where item_id = pg_temp.cited('2 CFR 200.400–200.476')$$,
  $$values ('https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&subpart=E'::text)$$,
  'the search returns a CFR item''s official address on the eCFR');
select is((select count(*)::int from public.grant_knowledge_search('allowable costs', '{}') r where row_to_json(r)::text like '%law.cornell.edu%'), 0,
  'and never its unofficial mirror, in any column');
reset role;

select * from finish();
rollback;
